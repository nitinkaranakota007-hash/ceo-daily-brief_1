import crypto from 'node:crypto';
import type { Express, Response } from 'express';
import { forbidWithAudit, getWorkspaceIdForUser, requireAuth, type AuthenticatedRequest } from './auth.ts';
import {
  db,
  DEMO_WORKSPACE_ID,
  getWorkspaceSnapshot,
  recordActivityEvent,
  writeAuditLog,
} from './db.ts';
import type {
  DependencyType,
  SimulationParameters,
  SimulationResultSnapshot,
  SimulationScenario,
  SimulationScenarioStatus,
  SimulationScenarioType,
  TaskDependency,
  TaskItem,
  UserRole,
} from '../src/types/brief.ts';
import {
  analyzeDependencyGraph,
  detectDependencyCycle,
  runWhatIfSimulation,
} from '../src/utils/phase2Logic.ts';
import { normalizeOwnerName } from '../src/utils/briefLogic.ts';

const VALID_SCENARIO_TYPES: Set<SimulationScenarioType> = new Set([
  'employee_unavailability',
  'task_reassignment',
  'deadline_change',
  'new_task',
  'priority_change',
]);

function mapDependencyRow(row: {
  id: string;
  predecessor_task_id: string;
  successor_task_id: string;
  dependency_type: DependencyType;
  notes: string;
  created_by: string;
  created_by_role: UserRole | 'system';
  created_at: string;
  updated_at: string;
}): TaskDependency {
  return {
    id: row.id,
    predecessorTaskId: row.predecessor_task_id,
    successorTaskId: row.successor_task_id,
    dependencyType: row.dependency_type,
    notes: row.notes,
    createdBy: row.created_by,
    createdByRole: row.created_by_role,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function listWorkspaceDependencies(workspaceId: string): TaskDependency[] {
  const rows = db
    .prepare(
      `SELECT id, predecessor_task_id, successor_task_id, dependency_type, notes,
              created_by, created_by_role, created_at, updated_at
       FROM task_dependencies
       WHERE workspace_id = ?
       ORDER BY created_at ASC, id ASC`,
    )
    .all(workspaceId) as Array<Parameters<typeof mapDependencyRow>[0]>;
  return rows.map(mapDependencyRow);
}

function sanitizeAndValidateParameters(
  workspaceId: string,
  scenarioType: SimulationScenarioType,
  rawParams: unknown,
): { params?: SimulationParameters; error?: string; touchesApprovalTask?: boolean } {
  if (!rawParams || typeof rawParams !== 'object' || Array.isArray(rawParams)) {
    return { error: 'Simulation parameters must be an object.' };
  }
  const p = rawParams as Record<string, unknown>;
  const snapshot = getWorkspaceSnapshot(workspaceId);
  const taskMap = new Map(snapshot.tasks.map((t) => [t.id, t]));
  const memberById = new Map(snapshot.team.map((m) => [m.id, m]));
  const memberByName = new Map(snapshot.team.map((m) => [normalizeOwnerName(m.name), m]));

  if (scenarioType === 'employee_unavailability') {
    const rawMemberId = typeof p.memberId === 'string' ? p.memberId.trim() : '';
    const rawMemberName = typeof p.memberName === 'string' ? p.memberName.trim() : '';
    const member =
      (rawMemberId ? memberById.get(rawMemberId) : undefined) ??
      (rawMemberName ? memberByName.get(normalizeOwnerName(rawMemberName)) : undefined);
    if (!member) {
      return { error: 'Selected team member does not exist in the workspace.' };
    }
    const absenceDays = Number(p.absenceDays);
    if (!Number.isFinite(absenceDays) || absenceDays < 1 || absenceDays > 60) {
      return { error: 'Absence duration must be between 1 and 60 days.' };
    }
    const absenceStartDate =
      typeof p.absenceStartDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.absenceStartDate.trim())
        ? p.absenceStartDate.trim()
        : new Date().toISOString().slice(0, 10);

    const proposedReassignments: Record<string, string> = {};
    let touchesApprovalTask = false;
    if (p.proposedReassignments && typeof p.proposedReassignments === 'object' && !Array.isArray(p.proposedReassignments)) {
      for (const [taskId, targetNameRaw] of Object.entries(p.proposedReassignments as Record<string, unknown>)) {
        const task = taskMap.get(taskId);
        if (!task) {
          return { error: `Reassignment target task "${taskId}" does not exist.` };
        }
        if (typeof targetNameRaw !== 'string' || !targetNameRaw.trim()) continue;
        const targetMember = memberByName.get(normalizeOwnerName(targetNameRaw));
        if (!targetMember) {
          return { error: `Proposed replacement "${targetNameRaw}" is not an active team member.` };
        }
        if (targetMember.id === member.id) {
          return { error: `Cannot reassign ${taskId} back to the absent team member.` };
        }
        if (task.approval) touchesApprovalTask = true;
        proposedReassignments[taskId] = targetMember.name;
      }
    }

    return {
      params: {
        memberId: member.id,
        memberName: member.name,
        absenceDays: Math.round(absenceDays),
        absenceStartDate,
        proposedReassignments,
      },
      touchesApprovalTask,
    };
  }

  if (scenarioType === 'task_reassignment') {
    const taskId = typeof p.taskId === 'string' ? p.taskId.trim() : '';
    const task = taskMap.get(taskId);
    if (!task) {
      return { error: 'Selected task does not exist in the workspace.' };
    }
    const rawOwner = typeof p.proposedOwner === 'string' ? p.proposedOwner.trim() : '';
    let finalOwner = 'Unassigned';
    if (rawOwner && rawOwner.toLowerCase() !== 'unassigned') {
      const target = memberByName.get(normalizeOwnerName(rawOwner));
      if (!target) {
        return { error: `Proposed owner "${rawOwner}" does not match an existing team member.` };
      }
      finalOwner = target.name;
    }
    if (normalizeOwnerName(finalOwner) === normalizeOwnerName(task.owner)) {
      return { error: `Task ${task.id} is already assigned to ${finalOwner}.` };
    }
    return {
      params: {
        taskId: task.id,
        proposedOwner: finalOwner,
      },
      touchesApprovalTask: Boolean(task.approval),
    };
  }

  if (scenarioType === 'deadline_change') {
    const taskId = typeof p.taskId === 'string' ? p.taskId.trim() : '';
    const task = taskMap.get(taskId);
    if (!task) {
      return { error: 'Selected task does not exist in the workspace.' };
    }
    const proposedDue = typeof p.proposedDue === 'string' ? p.proposedDue.trim().slice(0, 40) : '';
    if (!proposedDue) {
      return { error: 'Proposed deadline is required.' };
    }
    return {
      params: {
        taskId: task.id,
        proposedDue,
      },
      touchesApprovalTask: Boolean(task.approval),
    };
  }

  if (scenarioType === 'new_task') {
    const newTaskTitle = typeof p.newTaskTitle === 'string' ? p.newTaskTitle.trim().slice(0, 200) : '';
    if (newTaskTitle.length < 2) {
      return { error: 'Hypothetical task title must be at least 2 characters.' };
    }
    const estimatedHours = Number(p.estimatedHours);
    if (!Number.isFinite(estimatedHours) || estimatedHours < 0.5 || estimatedHours > 200) {
      return { error: 'Estimated hours must be between 0.5 and 200.' };
    }
    const priority = Math.max(1, Math.min(999, Math.round(Number(p.priority) || 3)));
    const deadline = typeof p.deadline === 'string' ? p.deadline.trim().slice(0, 40) : '';
    if (!deadline) {
      return { error: 'Hypothetical deadline is required.' };
    }
    const rawOwner = typeof p.proposedOwner === 'string' ? p.proposedOwner.trim() : '';
    let proposedOwner = 'Unassigned';
    if (rawOwner && rawOwner.toLowerCase() !== 'unassigned') {
      const target = memberByName.get(normalizeOwnerName(rawOwner));
      if (!target) {
        return { error: `Proposed owner "${rawOwner}" does not match an existing team member.` };
      }
      proposedOwner = target.name;
    }
    const dependsOnTaskId = typeof p.dependsOnTaskId === 'string' ? p.dependsOnTaskId.trim() : '';
    let touchesApprovalTask = false;
    if (dependsOnTaskId) {
      const prereq = taskMap.get(dependsOnTaskId);
      if (!prereq) {
        return { error: `Prerequisite task "${dependsOnTaskId}" does not exist.` };
      }
      if (prereq.approval) touchesApprovalTask = true;
    }

    return {
      params: {
        newTaskTitle,
        estimatedHours: Number(estimatedHours.toFixed(1)),
        priority,
        deadline,
        proposedOwner,
        ...(dependsOnTaskId ? { dependsOnTaskId } : {}),
      },
      touchesApprovalTask,
    };
  }

  if (scenarioType === 'priority_change') {
    const taskId = typeof p.taskId === 'string' ? p.taskId.trim() : '';
    const task = taskMap.get(taskId);
    if (!task) {
      return { error: 'Selected task does not exist in the workspace.' };
    }
    const proposedPriority = Number(p.proposedPriority);
    if (!Number.isFinite(proposedPriority) || proposedPriority < 1 || proposedPriority > 999) {
      return { error: 'Proposed priority rank must be between 1 and 999.' };
    }
    return {
      params: {
        taskId: task.id,
        proposedPriority: Math.round(proposedPriority),
      },
      touchesApprovalTask: Boolean(task.approval),
    };
  }

  return { error: 'Unsupported simulation scenario type.' };
}

function doesScenarioTouchExecutiveTask(
  workspaceId: string,
  scenarioType: SimulationScenarioType,
  params: SimulationParameters,
): boolean {
  const snapshot = getWorkspaceSnapshot(workspaceId);
  const taskMap = new Map(snapshot.tasks.map((t) => [t.id, t]));
  if (params.taskId && taskMap.get(params.taskId)?.approval) {
    return true;
  }
  if (params.dependsOnTaskId && taskMap.get(params.dependsOnTaskId)?.approval) {
    return true;
  }
  if (scenarioType === 'employee_unavailability' && params.proposedReassignments) {
    for (const tid of Object.keys(params.proposedReassignments)) {
      if (taskMap.get(tid)?.approval) return true;
    }
  }
  return false;
}

function mapSavedScenario(row: {
  id: string;
  name: string;
  description: string;
  scenario_type: SimulationScenarioType;
  status: SimulationScenarioStatus;
  created_by_name: string;
  created_by_email: string;
  created_by_role: UserRole;
  applied_at: string | null;
  applied_by_email: string | null;
  created_at: string;
  updated_at: string;
  params_json: string;
  simulated_result_json: string;
}): SimulationScenario {
  let parameters: SimulationParameters = {};
  let result = {} as SimulationResultSnapshot;
  try {
    parameters = JSON.parse(row.params_json) as SimulationParameters;
  } catch {
    parameters = {};
  }
  try {
    result = JSON.parse(row.simulated_result_json) as SimulationResultSnapshot;
  } catch {
    result = {} as SimulationResultSnapshot;
  }
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    scenarioType: row.scenario_type,
    status: row.status,
    parameters,
    result,
    createdByName: row.created_by_name,
    createdByEmail: row.created_by_email,
    createdByRole: row.created_by_role,
    appliedAt: row.applied_at,
    appliedByEmail: row.applied_by_email,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function registerPhase2Routes(app: Express): void {
  // =========================================================================
  // MODULE 1: PROJECT DEPENDENCY TRACKER ENDPOINTS
  // =========================================================================

  app.get('/api/dependencies', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const role = req.user!.role;
    const snapshot = getWorkspaceSnapshot(workspaceId);
    const allDeps = listWorkspaceDependencies(workspaceId);
    const taskMap = new Map(snapshot.tasks.map((t) => [t.id, t]));

    // Role scoping: CEO views all dependencies & organisation-wide risks;
    // Admin manages operational dependencies (!approval) and relevant operational risks.
    const visibleDeps =
      role === 'ceo'
        ? allDeps
        : allDeps.filter((d) => {
            const pred = taskMap.get(d.predecessorTaskId);
            const succ = taskMap.get(d.successorTaskId);
            return pred && succ && !pred.approval && !succ.approval;
          });

    const visibleTasks =
      role === 'ceo' ? snapshot.tasks : snapshot.tasks.filter((t) => !t.approval);

    const analysis = analyzeDependencyGraph(visibleTasks, visibleDeps, snapshot.decisions);

    res.json({
      dependencies: visibleDeps,
      tasks: visibleTasks,
      taskStates: analysis.taskStates,
      risks: analysis.risks,
      clusters: analysis.clusters,
      summary: analysis.summary,
    });
  });

  app.post('/api/dependencies', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const role = req.user!.role;
    const body = (req.body ?? {}) as Record<string, unknown>;

    const predecessorTaskId =
      typeof body.predecessorTaskId === 'string' ? body.predecessorTaskId.trim() : '';
    const successorTaskId =
      typeof body.successorTaskId === 'string' ? body.successorTaskId.trim() : '';
    const dependencyType =
      typeof body.dependencyType === 'string' && body.dependencyType.trim()
        ? body.dependencyType.trim()
        : 'finish_to_start';
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';

    if (!predecessorTaskId || !successorTaskId) {
      res.status(400).json({ error: 'Both predecessorTaskId and successorTaskId are required.' });
      return;
    }
    if (dependencyType !== 'finish_to_start') {
      res.status(400).json({ error: 'Only finish_to_start dependencies are currently supported.' });
      return;
    }
    if (predecessorTaskId === successorTaskId) {
      res.status(400).json({ error: 'A task cannot depend on itself.' });
      return;
    }

    const snapshot = getWorkspaceSnapshot(workspaceId);
    const predTask = snapshot.tasks.find((t) => t.id === predecessorTaskId);
    const succTask = snapshot.tasks.find((t) => t.id === successorTaskId);

    if (!predTask || !succTask) {
      res.status(400).json({ error: 'Both prerequisite and dependent tasks must exist in the workspace.' });
      return;
    }

    if (role !== 'ceo' && (predTask.approval || succTask.approval)) {
      forbidWithAudit(
        req,
        res,
        'dependency.create',
        'task_dependency',
        `${predecessorTaskId}->${successorTaskId}`,
        'Dependencies involving executive-approval tasks are restricted to the CEO.',
      );
      return;
    }

    const existingDeps = listWorkspaceDependencies(workspaceId);
    const duplicate = existingDeps.find(
      (d) => d.predecessorTaskId === predecessorTaskId && d.successorTaskId === successorTaskId,
    );
    if (duplicate) {
      res.status(409).json({
        error: `Dependency ${predecessorTaskId} → ${successorTaskId} already exists.`,
      });
      return;
    }

    const cyclePath = detectDependencyCycle(existingDeps, predecessorTaskId, successorTaskId);
    if (cyclePath) {
      res.status(400).json({
        error: `Circular dependency rejected: ${cyclePath.join(' → ')}.`,
      });
      return;
    }

    const idPrefix = workspaceId === DEMO_WORKSPACE_ID ? 'DEMO-' : '';
    const depId = `${idPrefix}DEP-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const now = new Date().toISOString();
    const visibility = predTask.approval || succTask.approval ? 'executive' : 'operational';

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(
        `INSERT INTO task_dependencies (
          id, workspace_id, predecessor_task_id, successor_task_id, dependency_type,
          notes, created_by, created_by_role, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'finish_to_start', ?, ?, ?, ?, ?)`,
      ).run(
        depId,
        workspaceId,
        predecessorTaskId,
        successorTaskId,
        notes,
        req.user!.email,
        req.user!.role,
        now,
        now,
      );

      recordActivityEvent({
        workspaceId,
        activityType: 'dependency.created',
        category: 'Task',
        description: `Linked dependency: "${predTask.title}" (${predTask.id}) must finish before "${succTask.title}" (${succTask.id})`,
        actorUserId: req.user!.id,
        actorName: req.user!.name,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        relatedMemberName: succTask.owner !== 'Unassigned' ? succTask.owner : null,
        relatedTaskId: succTask.id,
        metadata: { dependencyId: depId, predecessorTaskId, successorTaskId },
        visibility,
        createdAt: now,
      });

      writeAuditLog({
        workspaceId,
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action: 'dependency.create',
        resourceType: 'task_dependency',
        resourceId: depId,
        statusCode: 201,
        detail: { predecessorTaskId, successorTaskId },
      });

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      console.error('Failed to create dependency:', err);
      res.status(500).json({ error: 'Unable to save task dependency.' });
      return;
    }

    res.status(201).json({
      dependency: {
        id: depId,
        predecessorTaskId,
        successorTaskId,
        dependencyType: 'finish_to_start',
        notes,
        createdBy: req.user!.email,
        createdByRole: req.user!.role,
        createdAt: now,
        updatedAt: now,
      } satisfies TaskDependency,
    });
  });

  app.patch('/api/dependencies/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const role = req.user!.role;
    const depId = String(req.params.id);

    const existingRow = db
      .prepare(
        `SELECT id, predecessor_task_id, successor_task_id, dependency_type, notes,
                created_by, created_by_role, created_at, updated_at
         FROM task_dependencies
         WHERE id = ? AND workspace_id = ?`,
      )
      .get(depId, workspaceId) as Parameters<typeof mapDependencyRow>[0] | undefined;

    if (!existingRow) {
      res.status(404).json({ error: 'Dependency not found.' });
      return;
    }
    const existing = mapDependencyRow(existingRow);

    const snapshot = getWorkspaceSnapshot(workspaceId);
    const taskMap = new Map(snapshot.tasks.map((t) => [t.id, t]));
    const oldPred = taskMap.get(existing.predecessorTaskId);
    const oldSucc = taskMap.get(existing.successorTaskId);

    if (role !== 'ceo' && (oldPred?.approval || oldSucc?.approval)) {
      forbidWithAudit(
        req,
        res,
        'dependency.update',
        'task_dependency',
        depId,
        'Dependencies involving executive-approval tasks are restricted to the CEO.',
      );
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const nextPredId =
      typeof body.predecessorTaskId === 'string' && body.predecessorTaskId.trim()
        ? body.predecessorTaskId.trim()
        : existing.predecessorTaskId;
    const nextSuccId =
      typeof body.successorTaskId === 'string' && body.successorTaskId.trim()
        ? body.successorTaskId.trim()
        : existing.successorTaskId;
    const nextType =
      typeof body.dependencyType === 'string' && body.dependencyType.trim()
        ? body.dependencyType.trim()
        : existing.dependencyType;
    const nextNotes =
      typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : existing.notes;

    if (nextType !== 'finish_to_start') {
      res.status(400).json({ error: 'Only finish_to_start dependencies are supported.' });
      return;
    }
    if (nextPredId === nextSuccId) {
      res.status(400).json({ error: 'A task cannot depend on itself.' });
      return;
    }

    const nextPred = taskMap.get(nextPredId);
    const nextSucc = taskMap.get(nextSuccId);
    if (!nextPred || !nextSucc) {
      res.status(400).json({ error: 'Both prerequisite and dependent tasks must exist in the workspace.' });
      return;
    }
    if (role !== 'ceo' && (nextPred.approval || nextSucc.approval)) {
      forbidWithAudit(
        req,
        res,
        'dependency.update',
        'task_dependency',
        depId,
        'Dependencies involving executive-approval tasks are restricted to the CEO.',
      );
      return;
    }

    const allDeps = listWorkspaceDependencies(workspaceId);
    const dup = allDeps.find(
      (d) =>
        d.id !== depId &&
        d.predecessorTaskId === nextPredId &&
        d.successorTaskId === nextSuccId,
    );
    if (dup) {
      res.status(409).json({
        error: `Dependency ${nextPredId} → ${nextSuccId} already exists.`,
      });
      return;
    }

    const cyclePath = detectDependencyCycle(allDeps, nextPredId, nextSuccId, depId);
    if (cyclePath) {
      res.status(400).json({
        error: `Circular dependency rejected: ${cyclePath.join(' → ')}.`,
      });
      return;
    }

    const now = new Date().toISOString();
    const visibility = nextPred.approval || nextSucc.approval ? 'executive' : 'operational';

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(
        `UPDATE task_dependencies
         SET predecessor_task_id = ?, successor_task_id = ?, notes = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?`,
      ).run(nextPredId, nextSuccId, nextNotes, now, depId, workspaceId);

      recordActivityEvent({
        workspaceId,
        activityType: 'dependency.updated',
        category: 'Task',
        description: `Updated dependency ${depId}: ${nextPredId} → ${nextSuccId}`,
        actorUserId: req.user!.id,
        actorName: req.user!.name,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        relatedTaskId: nextSuccId,
        metadata: { dependencyId: depId, predecessorTaskId: nextPredId, successorTaskId: nextSuccId },
        visibility,
        createdAt: now,
      });

      writeAuditLog({
        workspaceId,
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action: 'dependency.update',
        resourceType: 'task_dependency',
        resourceId: depId,
        statusCode: 200,
        detail: { predecessorTaskId: nextPredId, successorTaskId: nextSuccId },
      });

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      console.error('Failed to update dependency:', err);
      res.status(500).json({ error: 'Unable to update dependency.' });
      return;
    }

    res.json({
      dependency: {
        ...existing,
        predecessorTaskId: nextPredId,
        successorTaskId: nextSuccId,
        notes: nextNotes,
        updatedAt: now,
      } satisfies TaskDependency,
    });
  });

  app.delete('/api/dependencies/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const role = req.user!.role;
    const depId = String(req.params.id);

    const existingRow = db
      .prepare(
        `SELECT id, predecessor_task_id, successor_task_id, dependency_type, notes,
                created_by, created_by_role, created_at, updated_at
         FROM task_dependencies
         WHERE id = ? AND workspace_id = ?`,
      )
      .get(depId, workspaceId) as Parameters<typeof mapDependencyRow>[0] | undefined;

    if (!existingRow) {
      res.status(404).json({ error: 'Dependency not found.' });
      return;
    }

    const snapshot = getWorkspaceSnapshot(workspaceId);
    const taskMap = new Map(snapshot.tasks.map((t) => [t.id, t]));
    const pred = taskMap.get(existingRow.predecessor_task_id);
    const succ = taskMap.get(existingRow.successor_task_id);

    if (role !== 'ceo' && (pred?.approval || succ?.approval)) {
      forbidWithAudit(
        req,
        res,
        'dependency.delete',
        'task_dependency',
        depId,
        'Dependencies involving executive-approval tasks are restricted to the CEO.',
      );
      return;
    }

    const visibility = pred?.approval || succ?.approval ? 'executive' : 'operational';
    const now = new Date().toISOString();

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare('DELETE FROM task_dependencies WHERE id = ? AND workspace_id = ?').run(
        depId,
        workspaceId,
      );

      recordActivityEvent({
        workspaceId,
        activityType: 'dependency.removed',
        category: 'Task',
        description: `Removed dependency link ${existingRow.predecessor_task_id} → ${existingRow.successor_task_id}`,
        actorUserId: req.user!.id,
        actorName: req.user!.name,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        relatedTaskId: existingRow.successor_task_id,
        metadata: {
          dependencyId: depId,
          predecessorTaskId: existingRow.predecessor_task_id,
          successorTaskId: existingRow.successor_task_id,
        },
        visibility,
        createdAt: now,
      });

      writeAuditLog({
        workspaceId,
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action: 'dependency.delete',
        resourceType: 'task_dependency',
        resourceId: depId,
        statusCode: 200,
        detail: {
          predecessorTaskId: existingRow.predecessor_task_id,
          successorTaskId: existingRow.successor_task_id,
        },
      });

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      console.error('Failed to remove dependency:', err);
      res.status(500).json({ error: 'Unable to remove dependency.' });
      return;
    }

    res.json({ deletedId: depId });
  });

  // =========================================================================
  // MODULE 2: WHAT-IF BUSINESS SIMULATOR ENDPOINTS
  // =========================================================================

  app.get('/api/simulations', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const role = req.user!.role;

    const rows = db
      .prepare(
        `SELECT s.id, s.name, s.description, s.scenario_type, s.status,
                s.created_by_name, s.created_by_email, s.created_by_role,
                s.applied_at, s.applied_by_email, s.created_at, s.updated_at,
                p.params_json,
                COALESCE(
                  (SELECT sn.simulated_result_json
                   FROM simulation_snapshots sn
                   WHERE sn.scenario_id = s.id
                   ORDER BY sn.created_at DESC
                   LIMIT 1),
                  '{}'
                ) AS simulated_result_json
         FROM simulation_scenarios s
         INNER JOIN simulation_parameters p ON p.scenario_id = s.id
         WHERE s.workspace_id = ?
         ORDER BY s.updated_at DESC`,
      )
      .all(workspaceId) as Array<Parameters<typeof mapSavedScenario>[0]>;

    const scenarios = rows
      .map(mapSavedScenario)
      .filter((sc) => {
        if (role === 'ceo') return true;
        return !doesScenarioTouchExecutiveTask(workspaceId, sc.scenarioType, sc.parameters);
      });

    res.json({ scenarios });
  });

  app.post('/api/simulations/preview', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawType = typeof body.scenarioType === 'string' ? body.scenarioType.trim() : '';

    if (!VALID_SCENARIO_TYPES.has(rawType as SimulationScenarioType)) {
      res.status(400).json({ error: 'Invalid simulation scenario type.' });
      return;
    }
    const scenarioType = rawType as SimulationScenarioType;
    const validation = sanitizeAndValidateParameters(workspaceId, scenarioType, body.parameters);
    if (validation.error || !validation.params) {
      res.status(400).json({ error: validation.error || 'Invalid scenario parameters.' });
      return;
    }

    const snapshot = getWorkspaceSnapshot(workspaceId);
    const deps = listWorkspaceDependencies(workspaceId);
    const result = runWhatIfSimulation({
      scenarioType,
      parameters: validation.params,
      team: snapshot.team,
      tasks: snapshot.tasks,
      decisions: snapshot.decisions,
      dependencies: deps,
    });

    res.json({
      simulatedOnly: true,
      liveWorkspaceModified: false,
      touchesExecutiveTask: Boolean(validation.touchesApprovalTask),
      parameters: validation.params,
      result,
    });
  });

  app.post('/api/simulations', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 140) : '';
    const description =
      typeof body.description === 'string' ? body.description.trim().slice(0, 500) : '';
    const rawType = typeof body.scenarioType === 'string' ? body.scenarioType.trim() : '';

    if (name.length < 2) {
      res.status(400).json({ error: 'Scenario name must be at least 2 characters.' });
      return;
    }
    if (!VALID_SCENARIO_TYPES.has(rawType as SimulationScenarioType)) {
      res.status(400).json({ error: 'Invalid simulation scenario type.' });
      return;
    }

    const scenarioType = rawType as SimulationScenarioType;
    const validation = sanitizeAndValidateParameters(workspaceId, scenarioType, body.parameters);
    if (validation.error || !validation.params) {
      res.status(400).json({ error: validation.error || 'Invalid scenario parameters.' });
      return;
    }

    const snapshot = getWorkspaceSnapshot(workspaceId);
    const deps = listWorkspaceDependencies(workspaceId);
    const result = runWhatIfSimulation({
      scenarioType,
      parameters: validation.params,
      team: snapshot.team,
      tasks: snapshot.tasks,
      decisions: snapshot.decisions,
      dependencies: deps,
    });

    const idPrefix = workspaceId === DEMO_WORKSPACE_ID ? 'DEMO-' : '';
    const scenarioId = `${idPrefix}SIM-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const snapshotId = crypto.randomUUID();
    const now = new Date().toISOString();

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(
        `INSERT INTO simulation_scenarios (
          id, workspace_id, name, description, scenario_type, status,
          created_by_user_id, created_by_name, created_by_email, created_by_role,
          applied_at, applied_by_email, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, NULL, NULL, ?, ?)`,
      ).run(
        scenarioId,
        workspaceId,
        name,
        description,
        scenarioType,
        req.user!.id,
        req.user!.name,
        req.user!.email,
        req.user!.role,
        now,
        now,
      );

      db.prepare(
        `INSERT INTO simulation_parameters (scenario_id, workspace_id, params_json, updated_at)
         VALUES (?, ?, ?, ?)`,
      ).run(scenarioId, workspaceId, JSON.stringify(validation.params), now);

      db.prepare(
        `INSERT INTO simulation_snapshots (id, scenario_id, workspace_id, baseline_summary_json, simulated_result_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(
        snapshotId,
        scenarioId,
        workspaceId,
        JSON.stringify(result.baselineSummary),
        JSON.stringify(result),
        now,
      );

      writeAuditLog({
        workspaceId,
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action: 'simulation.save',
        resourceType: 'simulation_scenario',
        resourceId: scenarioId,
        statusCode: 201,
        detail: { name, scenarioType },
      });

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      console.error('Failed to save simulation scenario:', err);
      res.status(500).json({ error: 'Unable to save simulation scenario.' });
      return;
    }

    const saved: SimulationScenario = {
      id: scenarioId,
      name,
      description,
      scenarioType,
      status: 'draft',
      parameters: validation.params,
      result,
      createdByName: req.user!.name,
      createdByEmail: req.user!.email,
      createdByRole: req.user!.role,
      appliedAt: null,
      appliedByEmail: null,
      createdAt: now,
      updatedAt: now,
    };

    res.status(201).json({ scenario: saved });
  });

  app.post('/api/simulations/compare', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const role = req.user!.role;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawIds = Array.isArray(body.scenarioIds) ? body.scenarioIds : [];
    const scenarioIds = Array.from(
      new Set(rawIds.map((v) => (typeof v === 'string' ? v.trim() : '')).filter(Boolean)),
    );

    if (scenarioIds.length < 2 || scenarioIds.length > 5) {
      res.status(400).json({ error: 'Select between 2 and 5 saved scenarios to compare.' });
      return;
    }

    const snapshot = getWorkspaceSnapshot(workspaceId);
    const deps = listWorkspaceDependencies(workspaceId);

    const compared = [];
    for (const sid of scenarioIds) {
      const row = db
        .prepare(
          `SELECT s.id, s.name, s.description, s.scenario_type, s.status,
                  s.created_by_name, s.created_by_email, s.created_by_role,
                  s.applied_at, s.applied_by_email, s.created_at, s.updated_at,
                  p.params_json, '{}' AS simulated_result_json
           FROM simulation_scenarios s
           INNER JOIN simulation_parameters p ON p.scenario_id = s.id
           WHERE s.id = ? AND s.workspace_id = ?`,
        )
        .get(sid, workspaceId) as Parameters<typeof mapSavedScenario>[0] | undefined;

      if (!row) {
        res.status(404).json({ error: `Scenario ${sid} not found in workspace.` });
        return;
      }

      const mapped = mapSavedScenario(row);
      if (
        role !== 'ceo' &&
        doesScenarioTouchExecutiveTask(workspaceId, mapped.scenarioType, mapped.parameters)
      ) {
        forbidWithAudit(
          req,
          res,
          'simulation.compare',
          'simulation_scenario',
          sid,
          'Scenarios involving executive-approval tasks are restricted to the CEO.',
        );
        return;
      }

      // Re-evaluate against current live workspace snapshot so comparisons stay accurate
      const liveSim = runWhatIfSimulation({
        scenarioType: mapped.scenarioType,
        parameters: mapped.parameters,
        team: snapshot.team,
        tasks: snapshot.tasks,
        decisions: snapshot.decisions,
        dependencies: deps,
      });

      const peakUtilization = liveSim.memberDeltas
        .filter((d) => d.statusAfter !== 'unavailable')
        .reduce((max, d) => Math.max(max, d.afterUtilization), 0);

      compared.push({
        scenarioId: mapped.id,
        name: mapped.name,
        scenarioType: mapped.scenarioType,
        status: mapped.status,
        averageUtilizationAfter: liveSim.proposedSummary.averageUtilization,
        peakUtilizationAfter: peakUtilization,
        overloadedMembersCount: liveSim.proposedSummary.overloadedCount,
        affectedTasksCount: liveSim.affectedTasks.length,
        dependencyImpactCount: liveSim.dependencyImpacts.length,
        deadlineConflictsCount: liveSim.deadlineConflicts.length,
        blockedCountAfter: liveSim.proposedSummary.blockedCount,
        feasibilityWarning: liveSim.feasibilityWarning,
        result: liveSim,
      });
    }

    res.json({ comparisons: compared });
  });

  app.post('/api/simulations/:id/apply', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const role = req.user!.role;
    const scenarioId = String(req.params.id);
    const body = (req.body ?? {}) as Record<string, unknown>;

    if (body.confirmed !== true) {
      res.status(400).json({
        error: 'Explicit confirmation (confirmed: true) is required before applying simulated changes.',
      });
      return;
    }

    const row = db
      .prepare(
        `SELECT s.id, s.name, s.description, s.scenario_type, s.status,
                s.created_by_name, s.created_by_email, s.created_by_role,
                s.applied_at, s.applied_by_email, s.created_at, s.updated_at,
                p.params_json, '{}' AS simulated_result_json
         FROM simulation_scenarios s
         INNER JOIN simulation_parameters p ON p.scenario_id = s.id
         WHERE s.id = ? AND s.workspace_id = ?`,
      )
      .get(scenarioId, workspaceId) as Parameters<typeof mapSavedScenario>[0] | undefined;

    if (!row) {
      res.status(404).json({ error: 'Simulation scenario not found.' });
      return;
    }

    const scenario = mapSavedScenario(row);
    if (scenario.status === 'applied') {
      res.status(400).json({ error: 'This scenario has already been applied to the workspace.' });
      return;
    }

    // Re-validate against live DB state before applying
    const validation = sanitizeAndValidateParameters(
      workspaceId,
      scenario.scenarioType,
      scenario.parameters,
    );
    if (validation.error || !validation.params) {
      res.status(400).json({ error: validation.error || 'Scenario is no longer valid against live records.' });
      return;
    }

    if (role !== 'ceo' && validation.touchesApprovalTask) {
      forbidWithAudit(
        req,
        res,
        'simulation.apply',
        'simulation_scenario',
        scenarioId,
        'Applying simulation changes that modify executive-approval tasks is restricted to the CEO.',
      );
      return;
    }

    const params = validation.params;
    const snapshot = getWorkspaceSnapshot(workspaceId);
    const deps = listWorkspaceDependencies(workspaceId);
    const finalResult = runWhatIfSimulation({
      scenarioType: scenario.scenarioType,
      parameters: params,
      team: snapshot.team,
      tasks: snapshot.tasks,
      decisions: snapshot.decisions,
      dependencies: deps,
    });

    const now = new Date().toISOString();
    const idPrefix = workspaceId === DEMO_WORKSPACE_ID ? 'DEMO-' : '';
    const appliedDetails: string[] = [];

    db.exec('BEGIN IMMEDIATE;');
    try {
      if (scenario.scenarioType === 'employee_unavailability') {
        if (params.memberName) {
          db.prepare('UPDATE workspaces SET absent_member_name = ?, updated_at = ? WHERE id = ?').run(
            params.memberName,
            now,
            workspaceId,
          );
          appliedDetails.push(`Set absent team member to ${params.memberName}`);
        }
        const reassignments = params.proposedReassignments ?? {};
        for (const [taskId, targetOwner] of Object.entries(reassignments)) {
          const t = snapshot.tasks.find((item) => item.id === taskId);
          if (!t) continue;
          db.prepare(
            'UPDATE tasks SET owner = ?, updated_at = ? WHERE id = ? AND workspace_id = ?',
          ).run(targetOwner, now, taskId, workspaceId);
          appliedDetails.push(`Reassigned ${taskId} to ${targetOwner}`);

          recordActivityEvent({
            workspaceId,
            activityType: 'task.assigned',
            category: 'Task',
            description: `Reassigned "${t.title}" from ${t.owner || 'Unassigned'} to ${targetOwner} via simulation "${scenario.name}"`,
            actorUserId: req.user!.id,
            actorName: req.user!.name,
            actorEmail: req.user!.email,
            actorRole: req.user!.role,
            relatedMemberName: targetOwner,
            relatedTaskId: taskId,
            metadata: { previousOwner: t.owner, nextOwner: targetOwner, simulationId: scenarioId },
            visibility: t.approval ? 'executive' : 'operational',
            createdAt: now,
          });
        }
      } else if (scenario.scenarioType === 'task_reassignment' && params.taskId && params.proposedOwner) {
        const t = snapshot.tasks.find((item) => item.id === params.taskId)!;
        db.prepare(
          'UPDATE tasks SET owner = ?, updated_at = ? WHERE id = ? AND workspace_id = ?',
        ).run(params.proposedOwner, now, t.id, workspaceId);
        appliedDetails.push(`Reassigned ${t.id} to ${params.proposedOwner}`);

        recordActivityEvent({
          workspaceId,
          activityType: 'task.assigned',
          category: 'Task',
          description: `Reassigned "${t.title}" from ${t.owner || 'Unassigned'} to ${params.proposedOwner} via simulation "${scenario.name}"`,
          actorUserId: req.user!.id,
          actorName: req.user!.name,
          actorEmail: req.user!.email,
          actorRole: req.user!.role,
          relatedMemberName: params.proposedOwner !== 'Unassigned' ? params.proposedOwner : t.owner,
          relatedTaskId: t.id,
          metadata: { previousOwner: t.owner, nextOwner: params.proposedOwner, simulationId: scenarioId },
          visibility: t.approval ? 'executive' : 'operational',
          createdAt: now,
        });
      } else if (scenario.scenarioType === 'deadline_change' && params.taskId && params.proposedDue) {
        const t = snapshot.tasks.find((item) => item.id === params.taskId)!;
        db.prepare(
          'UPDATE tasks SET due = ?, updated_at = ? WHERE id = ? AND workspace_id = ?',
        ).run(params.proposedDue, now, t.id, workspaceId);
        appliedDetails.push(`Updated ${t.id} deadline from ${t.due} to ${params.proposedDue}`);

        recordActivityEvent({
          workspaceId,
          activityType: 'task.updated',
          category: 'Task',
          description: `Updated deadline on "${t.title}" from ${t.due} to ${params.proposedDue} via simulation "${scenario.name}"`,
          actorUserId: req.user!.id,
          actorName: req.user!.name,
          actorEmail: req.user!.email,
          actorRole: req.user!.role,
          relatedMemberName: t.owner !== 'Unassigned' ? t.owner : null,
          relatedTaskId: t.id,
          metadata: { previousDue: t.due, nextDue: params.proposedDue, simulationId: scenarioId },
          visibility: t.approval ? 'executive' : 'operational',
          createdAt: now,
        });
      } else if (scenario.scenarioType === 'new_task' && params.newTaskTitle) {
        const newTaskId = `${idPrefix}TSK-${Date.now().toString(36).toUpperCase().slice(-5)}`;
        const owner = params.proposedOwner || 'Unassigned';
        const hours = Number(params.estimatedHours) || 8;
        const priority = Number(params.priority) || snapshot.tasks.length + 1;
        const deadline = params.deadline || 'Dec 15';

        db.prepare(
          `INSERT INTO tasks (id, workspace_id, title, owner, due, hours, status, risk, approval, approval_impact, priority, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'pending', '', 0, '', ?, ?, ?)`,
        ).run(
          newTaskId,
          workspaceId,
          params.newTaskTitle,
          owner,
          deadline,
          hours,
          priority,
          now,
          now,
        );
        appliedDetails.push(`Created task ${newTaskId} ("${params.newTaskTitle}")`);

        if (params.dependsOnTaskId) {
          const depId = `${idPrefix}DEP-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
          db.prepare(
            `INSERT INTO task_dependencies (
              id, workspace_id, predecessor_task_id, successor_task_id, dependency_type,
              notes, created_by, created_by_role, created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'finish_to_start', ?, ?, ?, ?, ?)`,
          ).run(
            depId,
            workspaceId,
            params.dependsOnTaskId,
            newTaskId,
            `Linked when applying simulation "${scenario.name}"`,
            req.user!.email,
            req.user!.role,
            now,
            now,
          );
          appliedDetails.push(`Linked prerequisite ${params.dependsOnTaskId} → ${newTaskId}`);
        }

        recordActivityEvent({
          workspaceId,
          activityType: 'task.created',
          category: 'Task',
          description: `Created task "${params.newTaskTitle}" (${owner}, ${hours}h) via simulation "${scenario.name}"`,
          actorUserId: req.user!.id,
          actorName: req.user!.name,
          actorEmail: req.user!.email,
          actorRole: req.user!.role,
          relatedMemberName: owner !== 'Unassigned' ? owner : null,
          relatedTaskId: newTaskId,
          metadata: { hours, priority, due: deadline, simulationId: scenarioId },
          visibility: 'operational',
          createdAt: now,
        });
      } else if (scenario.scenarioType === 'priority_change' && params.taskId && params.proposedPriority) {
        const t = snapshot.tasks.find((item) => item.id === params.taskId)!;
        db.prepare(
          'UPDATE tasks SET priority = ?, updated_at = ? WHERE id = ? AND workspace_id = ?',
        ).run(params.proposedPriority, now, t.id, workspaceId);
        appliedDetails.push(`Updated ${t.id} priority from #${t.priority} to #${params.proposedPriority}`);

        recordActivityEvent({
          workspaceId,
          activityType: 'task.updated',
          category: 'Task',
          description: `Changed priority on "${t.title}" from #${t.priority} to #${params.proposedPriority} via simulation "${scenario.name}"`,
          actorUserId: req.user!.id,
          actorName: req.user!.name,
          actorEmail: req.user!.email,
          actorRole: req.user!.role,
          relatedMemberName: t.owner !== 'Unassigned' ? t.owner : null,
          relatedTaskId: t.id,
          metadata: { previousPriority: t.priority, nextPriority: params.proposedPriority, simulationId: scenarioId },
          visibility: t.approval ? 'executive' : 'operational',
          createdAt: now,
        });
      }

      db.prepare('UPDATE workspaces SET updated_at = ? WHERE id = ?').run(now, workspaceId);
      db.prepare(
        `UPDATE simulation_scenarios
         SET status = 'applied', applied_at = ?, applied_by_email = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?`,
      ).run(now, req.user!.email, now, scenarioId, workspaceId);

      db.prepare(
        `INSERT INTO simulation_snapshots (id, scenario_id, workspace_id, baseline_summary_json, simulated_result_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(
        crypto.randomUUID(),
        scenarioId,
        workspaceId,
        JSON.stringify(finalResult.baselineSummary),
        JSON.stringify(finalResult),
        now,
      );

      recordActivityEvent({
        workspaceId,
        activityType: 'simulation.applied',
        category: 'Task',
        description: `Applied simulation "${scenario.name}": ${appliedDetails.join('; ') || 'Updated operational records'}`,
        actorUserId: req.user!.id,
        actorName: req.user!.name,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        relatedTaskId: params.taskId ?? null,
        relatedMemberName: params.proposedOwner || params.memberName || null,
        metadata: { scenarioId, scenarioType: scenario.scenarioType, changes: appliedDetails },
        visibility: validation.touchesApprovalTask ? 'executive' : 'operational',
        createdAt: now,
      });

      writeAuditLog({
        workspaceId,
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action: 'simulation.apply',
        resourceType: 'simulation_scenario',
        resourceId: scenarioId,
        statusCode: 200,
        detail: { scenarioType: scenario.scenarioType, changes: appliedDetails },
      });

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      console.error('Failed to apply simulation:', err);
      res.status(500).json({ error: 'Unable to apply simulation changes.' });
      return;
    }

    res.json({
      applied: true,
      changes: appliedDetails,
      scenario: {
        ...scenario,
        status: 'applied',
        appliedAt: now,
        appliedByEmail: req.user!.email,
        updatedAt: now,
        result: finalResult,
      } satisfies SimulationScenario,
    });
  });

  app.delete('/api/simulations/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const role = req.user!.role;
    const scenarioId = String(req.params.id);

    const row = db
      .prepare(
        `SELECT s.id, s.scenario_type, s.created_by_role, p.params_json
         FROM simulation_scenarios s
         INNER JOIN simulation_parameters p ON p.scenario_id = s.id
         WHERE s.id = ? AND s.workspace_id = ?`,
      )
      .get(scenarioId, workspaceId) as
      | {
          id: string;
          scenario_type: SimulationScenarioType;
          created_by_role: UserRole;
          params_json: string;
        }
      | undefined;

    if (!row) {
      res.status(404).json({ error: 'Simulation scenario not found.' });
      return;
    }

    let params: SimulationParameters = {};
    try {
      params = JSON.parse(row.params_json) as SimulationParameters;
    } catch {
      params = {};
    }

    if (
      role !== 'ceo' &&
      (row.created_by_role === 'ceo' ||
        doesScenarioTouchExecutiveTask(workspaceId, row.scenario_type, params))
    ) {
      forbidWithAudit(
        req,
        res,
        'simulation.delete',
        'simulation_scenario',
        scenarioId,
        'Only the CEO can delete executive simulation scenarios.',
      );
      return;
    }

    db.prepare('DELETE FROM simulation_scenarios WHERE id = ? AND workspace_id = ?').run(
      scenarioId,
      workspaceId,
    );
    writeAuditLog({
      workspaceId,
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'simulation.delete',
      resourceType: 'simulation_scenario',
      resourceId: scenarioId,
      statusCode: 200,
    });

    res.json({ deletedId: scenarioId });
  });
}
