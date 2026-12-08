import crypto from 'node:crypto';
import type { Express, Response } from 'express';
import { forbidWithAudit, getWorkspaceIdForUser, requireAuth, type AuthenticatedRequest } from './auth.ts';
import {
  db,
  mapDecisionHistoryRow,
  mapDecisionRow,
  recordActivityEvent,
  writeAuditLog,
} from './db.ts';
import type {
  ActivityCategory,
  ActivityEvent,
  DecisionCategory,
  DecisionPriority,
  DecisionStatus,
  DecisionSummaryCounts,
  DecisionVisibility,
  ExecutiveDecision,
  UserRole,
} from '../src/types/brief.ts';

const VALID_PRIORITIES: Set<DecisionPriority> = new Set(['Low', 'Medium', 'High', 'Critical']);
const VALID_STATUSES: Set<DecisionStatus> = new Set([
  'Proposed',
  'Under Review',
  'Approved',
  'Rejected',
  'On Hold',
  'Completed',
]);
const VALID_CATEGORIES: Set<DecisionCategory> = new Set([
  'Strategic',
  'Financial',
  'Operational',
  'Personnel',
  'Product',
  'Legal',
]);
const VALID_VISIBILITIES: Set<DecisionVisibility> = new Set(['operational', 'executive']);
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const CEO_ONLY_TARGET_STATUSES: Set<DecisionStatus> = new Set([
  'Approved',
  'Rejected',
  'On Hold',
  'Completed',
]);

function isAllowedTransition(from: DecisionStatus, to: DecisionStatus): boolean {
  if (from === to) return true;
  const map: Record<DecisionStatus, DecisionStatus[]> = {
    Proposed: ['Under Review', 'Approved', 'Rejected', 'On Hold'],
    'Under Review': ['Proposed', 'Approved', 'Rejected', 'On Hold'],
    'On Hold': ['Under Review', 'Approved', 'Rejected'],
    Approved: ['Completed', 'On Hold', 'Under Review'],
    Rejected: ['Under Review'],
    Completed: ['Under Review'],
  };
  return map[from].includes(to);
}

function getActionForTransition(
  from: DecisionStatus,
  to: DecisionStatus,
  notesOnly: boolean,
): { historyAction: string; activityType: string; verb: string } {
  if (from !== to) {
    if (to === 'Approved') {
      return { historyAction: 'approved', activityType: 'decision.approved', verb: 'Approved decision' };
    }
    if (to === 'Rejected') {
      return { historyAction: 'rejected', activityType: 'decision.rejected', verb: 'Rejected decision' };
    }
    if (to === 'On Hold') {
      return { historyAction: 'put_on_hold', activityType: 'decision.held', verb: 'Placed decision on hold:' };
    }
    if (to === 'Completed') {
      return { historyAction: 'completed', activityType: 'decision.completed', verb: 'Completed decision' };
    }
    if (from === 'On Hold' && to === 'Under Review') {
      return { historyAction: 'resumed', activityType: 'decision.resumed', verb: 'Resumed decision' };
    }
    if (to === 'Under Review') {
      return {
        historyAction: 'submitted_for_review',
        activityType: 'decision.under_review',
        verb: 'Moved decision to review:',
      };
    }
    return {
      historyAction: 'status_changed',
      activityType: 'decision.updated',
      verb: `Moved decision to ${to}:`,
    };
  }
  if (notesOnly) {
    return {
      historyAction: 'notes_updated',
      activityType: 'decision.updated',
      verb: 'Updated supporting notes on',
    };
  }
  return { historyAction: 'updated', activityType: 'decision.updated', verb: 'Updated decision proposal' };
}

function resolveTeamOwner(
  workspaceId: string,
  ownerMemberId: unknown,
  ownerName: unknown,
): { id: string; name: string } | null {
  const members = db
    .prepare('SELECT id, name FROM team_members WHERE workspace_id = ?')
    .all(workspaceId) as Array<{ id: string; name: string }>;

  if (typeof ownerMemberId === 'string' && ownerMemberId.trim()) {
    const byId = members.find((m) => m.id === ownerMemberId.trim());
    if (byId) return byId;
  }
  if (typeof ownerName === 'string' && ownerName.trim()) {
    const target = ownerName.trim().toLowerCase();
    const byName = members.find((m) => m.name.trim().toLowerCase() === target);
    if (byName) return byName;
  }
  return null;
}

function defaultVisibilityForCategory(role: UserRole, category: DecisionCategory): DecisionVisibility {
  if (role === 'admin') return 'operational';
  if (category === 'Strategic' || category === 'Financial' || category === 'Legal') {
    return 'executive';
  }
  return 'operational';
}

function computeSummaryCounts(workspaceId: string, role: UserRole): DecisionSummaryCounts {
  const whereVis = role === 'ceo' ? '' : "AND visibility = 'operational'";
  const rows = db
    .prepare(`SELECT status, COUNT(*) as count FROM executive_decisions WHERE workspace_id = ? ${whereVis} GROUP BY status`)
    .all(workspaceId) as Array<{ status: DecisionStatus; count: number }>;

  const counts: DecisionSummaryCounts = {
    total: 0,
    proposed: 0,
    underReview: 0,
    approved: 0,
    rejected: 0,
    onHold: 0,
    completed: 0,
  };

  for (const r of rows) {
    const c = Number(r.count ?? 0);
    counts.total += c;
    if (r.status === 'Proposed') counts.proposed = c;
    else if (r.status === 'Under Review') counts.underReview = c;
    else if (r.status === 'Approved') counts.approved = c;
    else if (r.status === 'Rejected') counts.rejected = c;
    else if (r.status === 'On Hold') counts.onHold = c;
    else if (r.status === 'Completed') counts.completed = c;
  }
  return counts;
}

function generateDecisionId(workspaceId: string): string {
  const prefix = workspaceId === 'demo' ? 'DEMO-DEC-' : 'DEC-';
  const num = crypto.randomInt(300, 99999);
  return `${prefix}${num}`;
}

export function registerPhase1Routes(app: Express): void {
  // List Decisions (RBAC: CEO sees all, Admin sees operational decisions only)
  app.get('/api/decisions', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const role = req.user!.role;

    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const priority = typeof req.query.priority === 'string' ? req.query.priority.trim() : '';
    const owner = typeof req.query.owner === 'string' ? req.query.owner.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const reqVisibility = typeof req.query.visibility === 'string' ? req.query.visibility.trim() : '';

    if (role !== 'ceo' && reqVisibility === 'executive') {
      forbidWithAudit(
        req,
        res,
        'decision.list',
        'executive_decision',
        null,
        'Executive-only decisions are restricted to the CEO.',
      );
      return;
    }

    const conditions: string[] = ['workspace_id = ?'];
    const args: Array<string | number> = [workspaceId];

    if (role !== 'ceo') {
      conditions.push("visibility = 'operational'");
    } else if (reqVisibility && VALID_VISIBILITIES.has(reqVisibility as DecisionVisibility)) {
      conditions.push('visibility = ?');
      args.push(reqVisibility);
    }

    if (status && VALID_STATUSES.has(status as DecisionStatus)) {
      conditions.push('status = ?');
      args.push(status);
    }
    if (priority && VALID_PRIORITIES.has(priority as DecisionPriority)) {
      conditions.push('priority = ?');
      args.push(priority);
    }
    if (category && VALID_CATEGORIES.has(category as DecisionCategory)) {
      conditions.push('category = ?');
      args.push(category);
    }
    if (owner) {
      conditions.push('(owner_member_id = ? OR LOWER(owner_name) = LOWER(?))');
      args.push(owner, owner);
    }
    if (search) {
      conditions.push(
        '(LOWER(title) LIKE LOWER(?) OR LOWER(description) LIKE LOWER(?) OR LOWER(id) LIKE LOWER(?) OR LOWER(owner_name) LIKE LOWER(?))',
      );
      const q = `%${search}%`;
      args.push(q, q, q, q);
    }

    const rows = db
      .prepare(
        `SELECT id, title, description, category, proposed_by, owner_member_id, owner_name,
                priority, deadline, status, supporting_notes, visibility, created_at, updated_at
         FROM executive_decisions
         WHERE ${conditions.join(' AND ')}
         ORDER BY updated_at DESC`,
      )
      .all(...args) as Array<Parameters<typeof mapDecisionRow>[0]>;

    res.json({
      decisions: rows.map(mapDecisionRow),
      summary: computeSummaryCounts(workspaceId, role),
    });
  });

  // Decision Detail + Full Immutable History
  app.get('/api/decisions/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const id = String(req.params.id);

    const row = db
      .prepare(
        `SELECT id, title, description, category, proposed_by, owner_member_id, owner_name,
                priority, deadline, status, supporting_notes, visibility, created_at, updated_at
         FROM executive_decisions
         WHERE id = ? AND workspace_id = ?`,
      )
      .get(id, workspaceId) as Parameters<typeof mapDecisionRow>[0] | undefined;

    if (!row) {
      res.status(404).json({ error: 'Decision not found.' });
      return;
    }

    if (req.user!.role !== 'ceo' && row.visibility !== 'operational') {
      forbidWithAudit(
        req,
        res,
        'decision.read',
        'executive_decision',
        id,
        'Executive-only decision details are restricted to the CEO.',
      );
      return;
    }

    const historyRows = db
      .prepare(
        `SELECT id, decision_id, actor_email, actor_name, actor_role, action, previous_status, new_status, note, created_at
         FROM decision_history
         WHERE decision_id = ? AND workspace_id = ?
         ORDER BY created_at DESC`,
      )
      .all(id, workspaceId) as Array<Parameters<typeof mapDecisionHistoryRow>[0]>;

    res.json({
      decision: mapDecisionRow(row),
      history: historyRows.map(mapDecisionHistoryRow),
    });
  });

  // Create Decision (CEO can create any; Admin can propose operational decisions only)
  app.post('/api/decisions', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const body = (req.body ?? {}) as Record<string, unknown>;

    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const description = typeof body.description === 'string' ? body.description.trim().slice(0, 2000) : '';
    const category = typeof body.category === 'string' ? body.category.trim() : '';
    const priority = typeof body.priority === 'string' ? body.priority.trim() : '';
    const deadline = typeof body.deadline === 'string' ? body.deadline.trim() : '';
    const supportingNotes =
      typeof body.supportingNotes === 'string' ? body.supportingNotes.trim().slice(0, 4000) : '';
    const requestedStatus =
      typeof body.status === 'string' && body.status.trim() ? body.status.trim() : 'Proposed';
    const requestedVisibility =
      typeof body.visibility === 'string' && body.visibility.trim() ? body.visibility.trim() : '';

    if (title.length < 3 || title.length > 200) {
      res.status(400).json({ error: 'Decision title must be between 3 and 200 characters.' });
      return;
    }
    if (!VALID_CATEGORIES.has(category as DecisionCategory)) {
      res.status(400).json({ error: 'Invalid decision category.' });
      return;
    }
    if (!VALID_PRIORITIES.has(priority as DecisionPriority)) {
      res.status(400).json({ error: 'Invalid decision priority. Use Low, Medium, High, or Critical.' });
      return;
    }
    if (!DATE_REGEX.test(deadline) || Number.isNaN(Date.parse(deadline))) {
      res.status(400).json({ error: 'Deadline must be a valid YYYY-MM-DD date.' });
      return;
    }
    if (!VALID_STATUSES.has(requestedStatus as DecisionStatus)) {
      res.status(400).json({ error: 'Invalid decision status.' });
      return;
    }

    const owner = resolveTeamOwner(workspaceId, body.ownerMemberId, body.ownerName);
    if (!owner) {
      res.status(400).json({ error: 'Assigned owner must link to an existing team member.' });
      return;
    }

    // Strict two-role RBAC checks on server
    if (req.user!.role !== 'ceo') {
      if (requestedVisibility === 'executive') {
        forbidWithAudit(
          req,
          res,
          'decision.create',
          'executive_decision',
          null,
          'Only the CEO can create executive-restricted decisions.',
        );
        return;
      }
      if (requestedStatus !== 'Proposed') {
        forbidWithAudit(
          req,
          res,
          'decision.create',
          'executive_decision',
          null,
          'Admin users can only submit new decisions with status "Proposed".',
        );
        return;
      }
    } else {
      if (requestedStatus === 'Rejected' || requestedStatus === 'Completed') {
        res.status(400).json({ error: 'New decisions cannot start as Rejected or Completed.' });
        return;
      }
      if (requestedVisibility && !VALID_VISIBILITIES.has(requestedVisibility as DecisionVisibility)) {
        res.status(400).json({ error: 'Invalid visibility option.' });
        return;
      }
    }

    const visibility: DecisionVisibility =
      req.user!.role === 'ceo' && requestedVisibility
        ? (requestedVisibility as DecisionVisibility)
        : defaultVisibilityForCategory(req.user!.role, category as DecisionCategory);

    const id = generateDecisionId(workspaceId);
    const now = new Date().toISOString();
    const initialStatus = requestedStatus as DecisionStatus;

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(
        `INSERT INTO executive_decisions (
          id, workspace_id, title, description, category, proposed_by,
          owner_member_id, owner_name, priority, deadline, status,
          supporting_notes, visibility, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        workspaceId,
        title,
        description,
        category,
        req.user!.name,
        owner.id,
        owner.name,
        priority,
        deadline,
        initialStatus,
        supportingNotes,
        visibility,
        now,
        now,
      );

      db.prepare(
        `INSERT INTO decision_history (
          id, workspace_id, decision_id, actor_user_id, actor_email, actor_name,
          actor_role, action, previous_status, new_status, note, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        crypto.randomUUID(),
        workspaceId,
        id,
        req.user!.id,
        req.user!.email,
        req.user!.name,
        req.user!.role,
        'created',
        null,
        initialStatus,
        supportingNotes || 'Decision proposed.',
        now,
      );

      recordActivityEvent({
        workspaceId,
        activityType: 'decision.proposed',
        category: 'Decision',
        description: `Proposed decision "${title}" assigned to ${owner.name}`,
        actorUserId: req.user!.id,
        actorName: req.user!.name,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        relatedMemberName: owner.name,
        relatedDecisionId: id,
        metadata: {
          title,
          category,
          priority,
          previousStatus: null,
          newStatus: initialStatus,
        },
        visibility,
        createdAt: now,
      });

      writeAuditLog({
        workspaceId,
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action: 'decision.create',
        resourceType: 'executive_decision',
        resourceId: id,
        statusCode: 201,
        detail: { title, category, priority, initialStatus, visibility, ownerName: owner.name },
      });

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      console.error('Failed to create decision:', err);
      res.status(500).json({ error: 'Failed to create executive decision.' });
      return;
    }

    const created: ExecutiveDecision = {
      id,
      title,
      description,
      category: category as DecisionCategory,
      proposedBy: req.user!.name,
      ownerMemberId: owner.id,
      ownerName: owner.name,
      priority: priority as DecisionPriority,
      deadline,
      status: initialStatus,
      supportingNotes,
      visibility,
      createdAt: now,
      updatedAt: now,
    };

    res.status(201).json({ decision: created });
  });

  function handleDecisionUpdateOrTransition(
    req: AuthenticatedRequest,
    res: Response,
    isTransitionEndpoint: boolean,
  ): void {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const id = String(req.params.id);
    const body = (req.body ?? {}) as Record<string, unknown>;

    const existingRow = db
      .prepare(
        `SELECT id, title, description, category, proposed_by, owner_member_id, owner_name,
                priority, deadline, status, supporting_notes, visibility, created_at, updated_at
         FROM executive_decisions
         WHERE id = ? AND workspace_id = ?`,
      )
      .get(id, workspaceId) as Parameters<typeof mapDecisionRow>[0] | undefined;

    if (!existingRow) {
      res.status(404).json({ error: 'Decision not found.' });
      return;
    }

    const existing = mapDecisionRow(existingRow);
    const role = req.user!.role;

    if (role !== 'ceo' && existing.visibility !== 'operational') {
      forbidWithAudit(
        req,
        res,
        'decision.update',
        'executive_decision',
        id,
        'Executive-only decisions cannot be modified by Admin.',
      );
      return;
    }

    const hasStatusField = body.status !== undefined;
    const requestedStatus = hasStatusField
      ? typeof body.status === 'string'
        ? body.status.trim()
        : ''
      : existing.status;

    if (!VALID_STATUSES.has(requestedStatus as DecisionStatus)) {
      res.status(400).json({ error: 'Invalid decision status.' });
      return;
    }

    const nextStatus = requestedStatus as DecisionStatus;

    if (role !== 'ceo') {
      if (body.visibility === 'executive') {
        forbidWithAudit(
          req,
          res,
          'decision.update',
          'executive_decision',
          id,
          'Only the CEO can restrict a decision to executive visibility.',
        );
        return;
      }

      if (nextStatus !== existing.status) {
        if (
          CEO_ONLY_TARGET_STATUSES.has(nextStatus) ||
          existing.status !== 'Proposed' ||
          nextStatus !== 'Under Review'
        ) {
          forbidWithAudit(
            req,
            res,
            `decision.transition.${nextStatus.toLowerCase().replace(/\s+/g, '_')}`,
            'executive_decision',
            id,
            'Approving, rejecting, holding, resuming, or completing decisions is restricted to the CEO.',
          );
          return;
        }
      }

      const isClosedForAdmin =
        existing.status === 'Approved' ||
        existing.status === 'Rejected' ||
        existing.status === 'Completed';
      const touchesCoreProposal =
        body.title !== undefined ||
        body.description !== undefined ||
        body.category !== undefined ||
        body.priority !== undefined ||
        body.deadline !== undefined ||
        body.ownerMemberId !== undefined ||
        body.ownerName !== undefined;

      if (isClosedForAdmin || (existing.status === 'On Hold' && touchesCoreProposal)) {
        forbidWithAudit(
          req,
          res,
          'decision.update',
          'executive_decision',
          id,
          `Admin cannot edit a decision in "${existing.status}" status.`,
        );
        return;
      }
    }

    if (isTransitionEndpoint && nextStatus === existing.status) {
      res.status(400).json({ error: `Decision is already in "${existing.status}" status.` });
      return;
    }

    if (nextStatus !== existing.status && !isAllowedTransition(existing.status, nextStatus)) {
      res.status(400).json({
        error: `Cannot transition decision directly from "${existing.status}" to "${nextStatus}".`,
      });
      return;
    }

    const nextTitle =
      body.title !== undefined ? String(body.title).trim() : existing.title;
    const nextDescription =
      body.description !== undefined ? String(body.description).trim().slice(0, 2000) : existing.description;
    const nextCategory =
      body.category !== undefined ? String(body.category).trim() : existing.category;
    const nextPriority =
      body.priority !== undefined ? String(body.priority).trim() : existing.priority;
    const nextDeadline =
      body.deadline !== undefined ? String(body.deadline).trim() : existing.deadline;
    const nextSupportingNotes =
      body.supportingNotes !== undefined
        ? String(body.supportingNotes).trim().slice(0, 4000)
        : existing.supportingNotes;
    const nextVisibility =
      role === 'ceo' && body.visibility !== undefined
        ? String(body.visibility).trim()
        : existing.visibility;

    if (nextTitle.length < 3 || nextTitle.length > 200) {
      res.status(400).json({ error: 'Decision title must be between 3 and 200 characters.' });
      return;
    }
    if (!VALID_CATEGORIES.has(nextCategory as DecisionCategory)) {
      res.status(400).json({ error: 'Invalid decision category.' });
      return;
    }
    if (!VALID_PRIORITIES.has(nextPriority as DecisionPriority)) {
      res.status(400).json({ error: 'Invalid decision priority.' });
      return;
    }
    if (!DATE_REGEX.test(nextDeadline) || Number.isNaN(Date.parse(nextDeadline))) {
      res.status(400).json({ error: 'Deadline must be a valid YYYY-MM-DD date.' });
      return;
    }
    if (!VALID_VISIBILITIES.has(nextVisibility as DecisionVisibility)) {
      res.status(400).json({ error: 'Invalid decision visibility.' });
      return;
    }

    let nextOwnerId = existing.ownerMemberId;
    let nextOwnerName = existing.ownerName;
    if (body.ownerMemberId !== undefined || body.ownerName !== undefined) {
      const resolved = resolveTeamOwner(workspaceId, body.ownerMemberId, body.ownerName);
      if (!resolved) {
        res.status(400).json({ error: 'Assigned owner must link to an existing team member.' });
        return;
      }
      nextOwnerId = resolved.id;
      nextOwnerName = resolved.name;
    }

    const noteInput = typeof body.note === 'string' ? body.note.trim().slice(0, 600) : '';
    const contentChanged =
      nextTitle !== existing.title ||
      nextDescription !== existing.description ||
      nextCategory !== existing.category ||
      nextPriority !== existing.priority ||
      nextDeadline !== existing.deadline ||
      nextOwnerName !== existing.ownerName ||
      nextVisibility !== existing.visibility;
    const notesChanged = nextSupportingNotes !== existing.supportingNotes;
    const statusChanged = nextStatus !== existing.status;

    if (!contentChanged && !notesChanged && !statusChanged) {
      res.status(400).json({ error: 'No changes detected to save.' });
      return;
    }

    const { historyAction, activityType, verb } = getActionForTransition(
      existing.status,
      nextStatus,
      notesChanged && !contentChanged && !statusChanged,
    );

    const now = new Date().toISOString();
    const historyNote =
      noteInput ||
      (statusChanged
        ? `Status changed from ${existing.status} to ${nextStatus}.`
        : notesChanged && !contentChanged
        ? 'Updated supporting justification notes.'
        : 'Updated decision proposal details.');

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(
        `UPDATE executive_decisions
         SET title = ?, description = ?, category = ?, owner_member_id = ?, owner_name = ?,
             priority = ?, deadline = ?, status = ?, supporting_notes = ?, visibility = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?`,
      ).run(
        nextTitle,
        nextDescription,
        nextCategory,
        nextOwnerId,
        nextOwnerName,
        nextPriority,
        nextDeadline,
        nextStatus,
        nextSupportingNotes,
        nextVisibility,
        now,
        id,
        workspaceId,
      );

      db.prepare(
        `INSERT INTO decision_history (
          id, workspace_id, decision_id, actor_user_id, actor_email, actor_name,
          actor_role, action, previous_status, new_status, note, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        crypto.randomUUID(),
        workspaceId,
        id,
        req.user!.id,
        req.user!.email,
        req.user!.name,
        req.user!.role,
        historyAction,
        existing.status,
        nextStatus,
        historyNote,
        now,
      );

      recordActivityEvent({
        workspaceId,
        activityType,
        category: 'Decision',
        description: `${verb} "${nextTitle}"`,
        actorUserId: req.user!.id,
        actorName: req.user!.name,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        relatedMemberName: nextOwnerName,
        relatedDecisionId: id,
        metadata: {
          title: nextTitle,
          previousStatus: existing.status,
          newStatus: nextStatus,
          note: noteInput || undefined,
        },
        visibility: nextVisibility as DecisionVisibility,
        createdAt: now,
      });

      writeAuditLog({
        workspaceId,
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action: `decision.${historyAction}`,
        resourceType: 'executive_decision',
        resourceId: id,
        statusCode: 200,
        detail: {
          previousStatus: existing.status,
          newStatus: nextStatus,
          ownerName: nextOwnerName,
        },
      });

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      console.error('Failed to update decision:', err);
      res.status(500).json({ error: 'Failed to update executive decision.' });
      return;
    }

    const updated: ExecutiveDecision = {
      ...existing,
      title: nextTitle,
      description: nextDescription,
      category: nextCategory as DecisionCategory,
      ownerMemberId: nextOwnerId,
      ownerName: nextOwnerName,
      priority: nextPriority as DecisionPriority,
      deadline: nextDeadline,
      status: nextStatus,
      supportingNotes: nextSupportingNotes,
      visibility: nextVisibility as DecisionVisibility,
      updatedAt: now,
    };

    const historyRows = db
      .prepare(
        `SELECT id, decision_id, actor_email, actor_name, actor_role, action, previous_status, new_status, note, created_at
         FROM decision_history
         WHERE decision_id = ? AND workspace_id = ?
         ORDER BY created_at DESC`,
      )
      .all(id, workspaceId) as Array<Parameters<typeof mapDecisionHistoryRow>[0]>;

    res.json({
      decision: updated,
      history: historyRows.map(mapDecisionHistoryRow),
    });
  }

  app.patch('/api/decisions/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    handleDecisionUpdateOrTransition(req, res, false);
  });

  app.post('/api/decisions/:id/transition', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    handleDecisionUpdateOrTransition(req, res, true);
  });

  // Organisation Activity Timeline Endpoint (server-side RBAC + filters + pagination)
  app.get('/api/activity', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const role = req.user!.role;

    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const type = typeof req.query.type === 'string' ? req.query.type.trim() : '';
    const member = typeof req.query.member === 'string' ? req.query.member.trim() : '';
    const fromDate = typeof req.query.from === 'string' ? req.query.from.trim() : '';
    const toDate = typeof req.query.to === 'string' ? req.query.to.trim() : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 30));
    const offset = Math.max(0, Number(req.query.offset) || 0);

    if (fromDate && !DATE_REGEX.test(fromDate)) {
      res.status(400).json({ error: 'Invalid "from" date filter. Use YYYY-MM-DD.' });
      return;
    }
    if (toDate && !DATE_REGEX.test(toDate)) {
      res.status(400).json({ error: 'Invalid "to" date filter. Use YYYY-MM-DD.' });
      return;
    }
    if (fromDate && toDate && fromDate > toDate) {
      res.status(400).json({ error: '"From" date must be earlier than or equal to "To" date.' });
      return;
    }

    const conditions: string[] = ['workspace_id = ?'];
    const args: Array<string | number> = [workspaceId];

    // Strict RBAC scope: Admin receives operational events only
    if (role !== 'ceo') {
      conditions.push("visibility = 'operational'");
    }

    if (category) {
      conditions.push('category = ?');
      args.push(category);
    }
    if (type) {
      conditions.push('activity_type = ?');
      args.push(type);
    }
    if (member) {
      conditions.push('(LOWER(related_member_name) = LOWER(?) OR LOWER(actor_name) = LOWER(?))');
      args.push(member, member);
    }
    if (fromDate) {
      conditions.push('created_at >= ?');
      args.push(`${fromDate}T00:00:00.000Z`);
    }
    if (toDate) {
      conditions.push('created_at <= ?');
      args.push(`${toDate}T23:59:59.999Z`);
    }
    if (search) {
      conditions.push(
        '(LOWER(description) LIKE LOWER(?) OR LOWER(actor_name) LIKE LOWER(?) OR LOWER(COALESCE(related_member_name, \'\')) LIKE LOWER(?) OR LOWER(COALESCE(related_task_id, \'\')) LIKE LOWER(?) OR LOWER(COALESCE(related_decision_id, \'\')) LIKE LOWER(?))',
      );
      const q = `%${search}%`;
      args.push(q, q, q, q, q);
    }

    const whereClause = `WHERE ${conditions.join(' AND ')}`;
    const countRow = db
      .prepare(`SELECT COUNT(*) as total FROM activity_events ${whereClause}`)
      .get(...args) as { total: number };
    const total = Number(countRow?.total ?? 0);

    const rows = db
      .prepare(
        `SELECT id, activity_type, category, description, actor_name, actor_email, actor_role,
                related_member_name, related_task_id, related_decision_id, metadata_json, visibility, created_at
         FROM activity_events
         ${whereClause}
         ORDER BY created_at DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...args, limit, offset) as Array<{
      id: string;
      activity_type: string;
      category: ActivityCategory;
      description: string;
      actor_name: string;
      actor_email: string;
      actor_role: UserRole | 'system';
      related_member_name: string | null;
      related_task_id: string | null;
      related_decision_id: string | null;
      metadata_json: string;
      visibility: DecisionVisibility;
      created_at: string;
    }>;

    const events: ActivityEvent[] = rows.map((r) => {
      let metadata: Record<string, unknown> = {};
      try {
        metadata = JSON.parse(r.metadata_json) as Record<string, unknown>;
      } catch {
        metadata = {};
      }
      return {
        id: r.id,
        activityType: r.activity_type,
        category: r.category,
        description: r.description,
        actorName: r.actor_name,
        actorEmail: r.actor_email,
        actorRole: r.actor_role,
        relatedMemberName: r.related_member_name,
        relatedTaskId: r.related_task_id,
        relatedDecisionId: r.related_decision_id,
        metadata,
        visibility: r.visibility,
        createdAt: r.created_at,
      };
    });

    const visFilter = role === 'ceo' ? '' : "AND visibility = 'operational'";
    const typeRows = db
      .prepare(
        `SELECT DISTINCT activity_type FROM activity_events WHERE workspace_id = ? ${visFilter} ORDER BY activity_type ASC`,
      )
      .all(workspaceId) as Array<{ activity_type: string }>;

    const memberRows = db
      .prepare(`SELECT name FROM team_members WHERE workspace_id = ? ORDER BY sort_order ASC`)
      .all(workspaceId) as Array<{ name: string }>;

    res.json({
      events,
      total,
      hasMore: offset + events.length < total,
      filterOptions: {
        types: typeRows.map((r) => r.activity_type),
        members: memberRows.map((r) => r.name),
      },
    });
  });
}
