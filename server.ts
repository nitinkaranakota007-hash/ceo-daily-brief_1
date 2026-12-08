import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import {
  canAccessClassification,
  canDecideApproval,
  canDeleteDocument,
  canGenerateBriefing,
  canManageUsersAndAudit,
  canResetWorkspaceAndCsv,
  canUploadDocuments,
  canWriteAnyTask,
  countPermanentUsers,
  createSessionForUser,
  DEMO_PROFILES,
  ensureDemoUsersSeeded,
  forbidWithAudit,
  getUserFromBearerHeader,
  getWorkspaceIdForUser,
  hashPassword,
  isValidRole,
  maxClassificationForRole,
  requireAuth,
  verifyPassword,
  type AuthenticatedRequest,
} from './server/auth.ts';
import {
  db,
  DEFAULT_WORKSPACE_ID,
  DEMO_WORKSPACE_ID,
  getWorkspaceSnapshot,
  initSchema,
  listDocuments,
  recordActivityEvent,
  resetWorkspaceToSample,
  seedDemoWorkspaceIfMissing,
  seedOrMigrateWorkspace,
  seedPhase1IfMissing,
  seedPhase2IfMissing,
  toPublicDocument,
  UPLOADS_DIR,
  upsertWorkspaceContent,
  writeAuditLog,
} from './server/db.ts';
import { registerPhase1Routes } from './server/phase1.ts';
import { registerPhase2Routes } from './server/phase2.ts';
import { registerPhase3Routes } from './server/phase3.ts';
import {
  MAX_DOC_BYTES,
  MAX_DOCS_COUNT,
  sanitizeCategory,
  sanitizeClassification,
  sanitizeTextForPrompt,
  validateDocumentFile,
} from './server/documents.ts';
import type {
  ApprovalDecision,
  ApprovalDecisionState,
  AuditLogEntry,
  AuthUser,
  DocumentClassification,
  ExecutiveBriefing,
  TaskItem,
  TeamMember,
  UserRole,
  WorkspaceState,
} from './src/types/brief.ts';
import {
  computeWorkloadReport,
  computeWorkspaceSnapshotHash,
  isTaskDecisionCleared,
} from './src/utils/briefLogic.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODELS_URL = 'https://api.groq.com/openai/v1/models';
const PREFERRED_GROQ_MODELS = [
  'llama-3.3-70b-versatile',
  'openai/gpt-oss-120b',
  'qwen/qwen3-32b',
  'llama-3.1-8b-instant',
];
const MODEL_CACHE_TTL_MS = 5 * 60 * 1000;
let cachedGroqModel: { id: string; expiresAt: number } | null = null;

const CLASSIFICATION_RANK: Record<DocumentClassification, number> = {
  public: 0,
  internal: 1,
  confidential: 2,
  restricted: 3,
};

class GroqRequestError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function resolveGroqModel(apiKey: string): Promise<string> {
  const now = Date.now();
  if (cachedGroqModel && cachedGroqModel.expiresAt > now) {
    return cachedGroqModel.id;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const res = await fetch(GROQ_MODELS_URL, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
    });

    if (res.status === 401 || res.status === 403) {
      throw new GroqRequestError(
        401,
        'Groq authentication failed. Verify GROQ_API_KEY in Settings > Secrets.',
      );
    }

    if (!res.ok) {
      return PREFERRED_GROQ_MODELS[0];
    }

    const payload = (await res.json()) as {
      data?: Array<{ id?: string; active?: boolean }>;
    };
    const availableIds = (payload.data ?? [])
      .filter((m) => m && typeof m.id === 'string' && m.active !== false)
      .map((m) => m.id as string)
      .filter((id) => {
        const lower = id.toLowerCase();
        return (
          !lower.includes('whisper') &&
          !lower.includes('guard') &&
          !lower.includes('tts') &&
          !lower.includes('orpheus')
        );
      });

    const preferred = PREFERRED_GROQ_MODELS.find((id) => availableIds.includes(id));
    const chosen = preferred || availableIds[0] || PREFERRED_GROQ_MODELS[0];
    cachedGroqModel = { id: chosen, expiresAt: now + MODEL_CACHE_TTL_MS };
    return chosen;
  } catch (err) {
    if (err instanceof GroqRequestError) {
      throw err;
    }
    return PREFERRED_GROQ_MODELS[0];
  } finally {
    clearTimeout(timeout);
  }
}

function buildRoleWorkspaceResponse(workspaceId: string, userRole: UserRole): WorkspaceState {
  const snapshot = getWorkspaceSnapshot(workspaceId);
  const allDocs = listDocuments(workspaceId);
  const visibleDocs = allDocs
    .filter((doc) => canAccessClassification(userRole, doc.classification))
    .map(toPublicDocument);

  const visibleBriefing: ExecutiveBriefing | null =
    userRole === 'ceo' ? snapshot.lastBriefing : null;

  let visibleDecisions: Record<string, ApprovalDecision> = snapshot.decisions;
  if (userRole !== 'ceo') {
    visibleDecisions = {};
    for (const [taskId, dec] of Object.entries(snapshot.decisions)) {
      visibleDecisions[taskId] = {
        state: dec.state,
        updatedAt: dec.updatedAt,
      };
    }
  }

  return {
    companyName: snapshot.companyName,
    team: snapshot.team,
    tasks: snapshot.tasks,
    absentMemberName: snapshot.absentMemberName,
    decisions: visibleDecisions,
    documents: visibleDocs,
    lastBriefing: visibleBriefing,
    updatedAt: snapshot.updatedAt,
  };
}

function sanitizeTeamPayload(rawTeam: unknown): TeamMember[] | null {
  if (!Array.isArray(rawTeam) || rawTeam.length > 500) return null;
  const result: TeamMember[] = [];
  for (let i = 0; i < rawTeam.length; i += 1) {
    const item = rawTeam[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object' || typeof item.name !== 'string' || !item.name.trim()) {
      continue;
    }
    result.push({
      id: typeof item.id === 'string' && item.id.trim() ? item.id.slice(0, 80) : `member-${i + 1}`,
      name: item.name.trim().slice(0, 120),
      role: typeof item.role === 'string' && item.role.trim() ? item.role.trim().slice(0, 120) : 'Team Member',
      department:
        typeof item.department === 'string' && item.department.trim()
          ? item.department.trim().slice(0, 120)
          : 'General',
      capacity: Math.max(1, Math.min(168, Number(item.capacity) || 40)),
      email: typeof item.email === 'string' && item.email.trim() ? item.email.trim().slice(0, 160) : undefined,
    });
  }
  return result;
}

function sanitizeTasksPayload(rawTasks: unknown): TaskItem[] | null {
  if (!Array.isArray(rawTasks) || rawTasks.length > 1000) return null;
  const validStatuses = new Set(['overdue', 'at-risk', 'pending', 'on-track', 'on-hold', 'completed']);
  const result: TaskItem[] = [];
  for (let i = 0; i < rawTasks.length; i += 1) {
    const item = rawTasks[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object' || typeof item.title !== 'string' || !item.title.trim()) {
      continue;
    }
    const rawStatus = typeof item.status === 'string' ? item.status.trim().toLowerCase() : 'on-track';
    const status = (validStatuses.has(rawStatus) ? rawStatus : 'on-track') as TaskItem['status'];
    result.push({
      id: typeof item.id === 'string' && item.id.trim() ? item.id.slice(0, 80) : `TSK-${i + 1}`,
      title: item.title.trim().slice(0, 240),
      owner: typeof item.owner === 'string' && item.owner.trim() ? item.owner.trim().slice(0, 120) : 'Unassigned',
      due: typeof item.due === 'string' && item.due.trim() ? item.due.trim().slice(0, 40) : 'Dec 10',
      hours: Math.max(0, Math.min(500, Number(item.hours) || 0)),
      status,
      risk: typeof item.risk === 'string' ? item.risk.trim().slice(0, 240) : '',
      approval: Boolean(item.approval),
      approvalImpact: typeof item.approvalImpact === 'string' ? item.approvalImpact.trim().slice(0, 240) : '',
      priority: Math.max(1, Math.min(9999, Number(item.priority) || i + 1)),
    });
  }
  return result;
}

function sanitizeDecisionsPayload(rawDecisions: unknown): Record<string, ApprovalDecision> {
  if (!rawDecisions || typeof rawDecisions !== 'object' || Array.isArray(rawDecisions)) {
    return {};
  }
  const validStates = new Set(['pending', 'approved', 'held', 'rejected']);
  const out: Record<string, ApprovalDecision> = {};
  for (const [taskId, value] of Object.entries(rawDecisions as Record<string, unknown>)) {
    if (!taskId || taskId.length > 80 || !value || typeof value !== 'object') continue;
    const rec = value as Record<string, unknown>;
    const rawState = typeof rec.state === 'string' ? rec.state : 'pending';
    if (!validStates.has(rawState)) continue;
    out[taskId] = {
      state: rawState as ApprovalDecision['state'],
      note: typeof rec.note === 'string' && rec.note.trim() ? rec.note.trim().slice(0, 300) : undefined,
      decidedBy: typeof rec.decidedBy === 'string' ? rec.decidedBy : undefined,
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : new Date().toISOString(),
    };
  }
  return out;
}

function parseTagsInput(raw: unknown): string[] {
  let items: string[] = [];
  if (Array.isArray(raw)) {
    items = raw.map((v) => String(v));
  } else if (typeof raw === 'string' && raw.trim()) {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (Array.isArray(parsed)) {
          items = parsed.map((v) => String(v));
        }
      } catch {
        items = trimmed.split(',');
      }
    } else {
      items = trimmed.split(',');
    }
  }
  return Array.from(
    new Set(
      items
        .map((s) => s.trim().slice(0, 32))
        .filter(Boolean),
    ),
  ).slice(0, 8);
}

function getActivePermanentCeoCount(): number {
  const row = db
    .prepare("SELECT COUNT(*) as total FROM users WHERE role = 'ceo' AND active = 1 AND is_demo = 0")
    .get() as { total: number };
  return Number(row?.total ?? 0);
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_DOC_BYTES,
    files: 1,
  },
});

async function startServer(): Promise<void> {
  initSchema();
  seedOrMigrateWorkspace();
  seedDemoWorkspaceIfMissing();
  seedPhase1IfMissing(DEFAULT_WORKSPACE_ID);
  seedPhase1IfMissing(DEMO_WORKSPACE_ID);
  seedPhase2IfMissing(DEFAULT_WORKSPACE_ID);
  seedPhase2IfMissing(DEMO_WORKSPACE_ID);
  ensureDemoUsersSeeded();

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Authentication Endpoints
  app.get('/api/auth/status', (req: Request, res: Response) => {
    const needsBootstrap = countPermanentUsers() === 0;
    const session = getUserFromBearerHeader(req.headers.authorization);
    if (!session) {
      res.json({ needsBootstrap, authenticated: false, user: null });
      return;
    }
    res.json({ needsBootstrap, authenticated: true, user: session.user });
  });

  app.post('/api/auth/bootstrap', (req: Request, res: Response) => {
    if (countPermanentUsers() > 0) {
      res.status(409).json({
        error: 'Workspace already initialized. Sign in with an existing account.',
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!EMAIL_REGEX.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (!name) {
      res.status(400).json({ error: 'Display name is required.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: string } | undefined;
    if (existing) {
      res.status(409).json({ error: 'This email is reserved or already exists.' });
      return;
    }

    const { hash, salt } = hashPassword(password);
    const userId = crypto.randomUUID();
    const createdAt = new Date().toISOString();

    db.prepare(
      `INSERT INTO users (id, email, name, role, password_hash, salt, active, is_demo, created_at)
       VALUES (?, ?, ?, 'ceo', ?, ?, 1, 0, ?)`,
    ).run(userId, email, name, hash, salt, createdAt);

    const session = createSessionForUser(userId);
    const user: AuthUser = {
      id: userId,
      email,
      name,
      role: 'ceo',
      active: true,
      isDemo: false,
      createdAt,
    };

    writeAuditLog({
      workspaceId: DEFAULT_WORKSPACE_ID,
      actorUserId: userId,
      actorEmail: email,
      actorRole: 'ceo',
      action: 'auth.bootstrap',
      resourceType: 'user',
      resourceId: userId,
      statusCode: 201,
      detail: { role: 'ceo' },
    });

    res.status(201).json({
      token: session.token,
      expiresAt: session.expiresAt,
      user,
    });
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const row = db
      .prepare(
        `SELECT id, email, name, role, password_hash, salt, active, is_demo, created_at
         FROM users
         WHERE email = ? AND is_demo = 0 AND role IN ('ceo', 'admin')`,
      )
      .get(email) as
      | {
          id: string;
          email: string;
          name: string;
          role: UserRole;
          password_hash: string;
          salt: string;
          active: number;
          is_demo: number;
          created_at: string;
        }
      | undefined;

    if (!row || !row.active || !verifyPassword(password, row.password_hash, row.salt)) {
      writeAuditLog({
        workspaceId: DEFAULT_WORKSPACE_ID,
        actorUserId: row?.id ?? null,
        actorEmail: email || null,
        actorRole: row?.role ?? null,
        action: 'auth.login_failed',
        resourceType: 'auth',
        resourceId: row?.id ?? null,
        statusCode: 401,
        detail: { reason: !row ? 'unknown_email' : !row.active ? 'inactive_user' : 'invalid_password' },
      });
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const session = createSessionForUser(row.id);
    const user: AuthUser = {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      active: Boolean(row.active),
      isDemo: false,
      createdAt: row.created_at,
    };

    writeAuditLog({
      workspaceId: DEFAULT_WORKSPACE_ID,
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'auth.login',
      resourceType: 'user',
      resourceId: user.id,
      statusCode: 200,
    });

    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user,
    });
  });

  app.post('/api/auth/demo-login', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawProfile = typeof body.profile === 'string' ? body.profile.trim().toLowerCase() : '';

    if (!isValidRole(rawProfile)) {
      res.status(400).json({ error: 'Invalid demo profile. Choose ceo or admin.' });
      return;
    }

    seedDemoWorkspaceIfMissing();
    ensureDemoUsersSeeded();

    const spec = DEMO_PROFILES[rawProfile];
    const row = db
      .prepare(
        `SELECT id, email, name, role, active, is_demo, created_at
         FROM users
         WHERE id = ? AND is_demo = 1 AND active = 1`,
      )
      .get(spec.id) as
      | {
          id: string;
          email: string;
          name: string;
          role: UserRole;
          active: number;
          is_demo: number;
          created_at: string;
        }
      | undefined;

    if (!row) {
      res.status(500).json({ error: 'Unable to initialize demo account.' });
      return;
    }

    const session = createSessionForUser(row.id);
    const user: AuthUser = {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      active: true,
      isDemo: true,
      createdAt: row.created_at,
    };

    writeAuditLog({
      workspaceId: DEMO_WORKSPACE_ID,
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'auth.demo_login',
      resourceType: 'demo_session',
      resourceId: user.id,
      statusCode: 200,
      detail: { profile: rawProfile },
    });

    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user,
    });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    if (req.tokenHash) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.tokenHash);
    }
    writeAuditLog({
      workspaceId,
      actorUserId: req.user?.id,
      actorEmail: req.user?.email,
      actorRole: req.user?.role,
      action: req.user?.isDemo ? 'auth.demo_logout' : 'auth.logout',
      resourceType: 'user',
      resourceId: req.user?.id ?? null,
      statusCode: 200,
    });
    res.json({ ok: true });
  });

  // User Management & Audit Endpoints (CEO & Admin; Demo accounts are strictly read-only on demo accounts only)
  app.get('/api/users', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canManageUsersAndAudit(req.user!.role)) {
      forbidWithAudit(req, res, 'user.list', 'user', null, 'User account management is restricted to the CEO.');
      return;
    }

    const isDemoScope = req.user!.isDemo ? 1 : 0;
    const rows = db
      .prepare(
        `SELECT id, email, name, role, active, is_demo, created_at
         FROM users
         WHERE is_demo = ? AND role IN ('ceo', 'admin')
         ORDER BY created_at ASC`,
      )
      .all(isDemoScope) as Array<{
      id: string;
      email: string;
      name: string;
      role: UserRole;
      active: number;
      is_demo: number;
      created_at: string;
    }>;

    res.json({
      users: rows.map((r) => ({
        id: r.id,
        email: r.email,
        name: r.name,
        role: r.role,
        active: Boolean(r.active),
        isDemo: Boolean(r.is_demo),
        createdAt: r.created_at,
      })),
    });
  });

  app.post('/api/users', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (req.user!.isDemo) {
      forbidWithAudit(
        req,
        res,
        'user.create',
        'user',
        null,
        'Demo accounts cannot create or modify permanent user accounts.',
      );
      return;
    }

    if (!canManageUsersAndAudit(req.user!.role)) {
      forbidWithAudit(req, res, 'user.create', 'user', null, 'Only the CEO role can create user accounts.');
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const role = body.role;

    if (!EMAIL_REGEX.test(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (!name) {
      res.status(400).json({ error: 'User name is required.' });
      return;
    }
    if (!isValidRole(role)) {
      res.status(400).json({ error: 'Invalid role. Must be ceo or admin.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }

    if (role === 'ceo' && req.user!.role !== 'ceo') {
      forbidWithAudit(req, res, 'user.create', 'user', null, 'Only an existing CEO can create another CEO account.');
      return;
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: string } | undefined;
    if (existing) {
      res.status(409).json({ error: 'An account with that email already exists.' });
      return;
    }

    const { hash, salt } = hashPassword(password);
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();

    db.prepare(
      `INSERT INTO users (id, email, name, role, password_hash, salt, active, is_demo, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?)`,
    ).run(id, email, name, role, hash, salt, createdAt);

    const created: AuthUser = {
      id,
      email,
      name,
      role,
      active: true,
      isDemo: false,
      createdAt,
    };

    writeAuditLog({
      workspaceId: DEFAULT_WORKSPACE_ID,
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'user.create',
      resourceType: 'user',
      resourceId: id,
      statusCode: 201,
      detail: { createdEmail: email, assignedRole: role },
    });

    recordActivityEvent({
      workspaceId: DEFAULT_WORKSPACE_ID,
      activityType: 'admin.user_created',
      category: 'Administration',
      description: `Created ${role.toUpperCase()} account for ${name} (${email})`,
      actorUserId: req.user!.id,
      actorName: req.user!.name,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      relatedMemberName: name,
      metadata: { createdEmail: email, assignedRole: role },
      visibility: 'executive',
    });

    res.status(201).json({ user: created });
  });

  app.patch('/api/users/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const targetId = String(req.params.id);

    if (req.user!.isDemo) {
      forbidWithAudit(
        req,
        res,
        'user.update',
        'user',
        targetId,
        'Demo accounts cannot modify user roles or permanent account settings.',
      );
      return;
    }

    if (!canManageUsersAndAudit(req.user!.role)) {
      forbidWithAudit(req, res, 'user.update', 'user', targetId, 'Only the CEO role can update user accounts.');
      return;
    }

    const target = db
      .prepare('SELECT id, email, name, role, active, is_demo, created_at FROM users WHERE id = ? AND is_demo = 0')
      .get(targetId) as
      | {
          id: string;
          email: string;
          name: string;
          role: UserRole;
          active: number;
          is_demo: number;
          created_at: string;
        }
      | undefined;

    if (!target) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const nextRole = body.role !== undefined ? body.role : target.role;
    const nextActive = body.active !== undefined ? Boolean(body.active) : Boolean(target.active);
    const nextName =
      typeof body.name === 'string' && body.name.trim()
        ? body.name.trim().slice(0, 120)
        : target.name;

    if (!isValidRole(nextRole)) {
      res.status(400).json({ error: 'Invalid role specified. Must be ceo or admin.' });
      return;
    }

    if (target.id === req.user!.id && !nextActive) {
      res.status(400).json({ error: 'You cannot deactivate your own active session.' });
      return;
    }

    if (target.role === 'ceo' && target.active === 1 && (nextRole !== 'ceo' || !nextActive)) {
      if (getActivePermanentCeoCount() <= 1) {
        res.status(400).json({ error: 'Cannot demote or deactivate the sole active CEO.' });
        return;
      }
    }

    db.prepare('UPDATE users SET name = ?, role = ?, active = ? WHERE id = ? AND is_demo = 0').run(
      nextName,
      nextRole,
      nextActive ? 1 : 0,
      targetId,
    );

    if (!nextActive) {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
    }

    const updatedUser: AuthUser = {
      id: target.id,
      email: target.email,
      name: nextName,
      role: nextRole,
      active: nextActive,
      isDemo: false,
      createdAt: target.created_at,
    };

    writeAuditLog({
      workspaceId: DEFAULT_WORKSPACE_ID,
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'user.update',
      resourceType: 'user',
      resourceId: targetId,
      statusCode: 200,
      detail: {
        previousRole: target.role,
        nextRole,
        previousActive: Boolean(target.active),
        nextActive,
      },
    });

    recordActivityEvent({
      workspaceId: DEFAULT_WORKSPACE_ID,
      activityType: 'admin.user_updated',
      category: 'Administration',
      description: `Updated user account ${target.email} (${nextRole.toUpperCase()}, ${nextActive ? 'Active' : 'Suspended'})`,
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      relatedMemberName: nextName,
      metadata: { previousRole: target.role, nextRole, nextActive },
      visibility: 'executive',
    });

    res.json({ user: updatedUser });
  });

  app.get('/api/audit', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canManageUsersAndAudit(req.user!.role)) {
      forbidWithAudit(req, res, 'audit.read', 'audit_log', null, 'Full audit log access is restricted to the CEO.');
      return;
    }

    const workspaceId = getWorkspaceIdForUser(req.user!);
    const actionFilter = typeof req.query.action === 'string' ? req.query.action.trim() : '';
    const roleFilter = typeof req.query.role === 'string' ? req.query.role.trim() : '';
    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 50));
    const offset = Math.max(0, Number(req.query.offset) || 0);

    const conditions: string[] = ['workspace_id = ?'];
    const args: Array<string | number> = [workspaceId];

    if (actionFilter) {
      conditions.push('action LIKE ?');
      args.push(`%${actionFilter}%`);
    }
    if (roleFilter && isValidRole(roleFilter)) {
      conditions.push('actor_role = ?');
      args.push(roleFilter);
    }

    const whereClause = `WHERE ${conditions.join(' AND ')}`;
    const countRow = db
      .prepare(`SELECT COUNT(*) as total FROM audit_logs ${whereClause}`)
      .get(...args) as { total: number };

    const rows = db
      .prepare(
        `SELECT id, actor_user_id, actor_email, actor_role, action, resource_type, resource_id, status_code, detail_json, created_at
         FROM audit_logs
         ${whereClause}
         ORDER BY created_at DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...args, limit, offset) as Array<{
      id: string;
      actor_user_id: string | null;
      actor_email: string | null;
      actor_role: UserRole | null;
      action: string;
      resource_type: string;
      resource_id: string | null;
      status_code: number;
      detail_json: string;
      created_at: string;
    }>;

    const entries: AuditLogEntry[] = rows.map((r) => {
      let detail: Record<string, unknown> = {};
      try {
        detail = JSON.parse(r.detail_json) as Record<string, unknown>;
      } catch {
        detail = {};
      }
      return {
        id: r.id,
        actorUserId: r.actor_user_id,
        actorEmail: r.actor_email,
        actorRole: r.actor_role,
        action: r.action,
        resourceType: r.resource_type,
        resourceId: r.resource_id,
        statusCode: r.status_code,
        detail,
        createdAt: r.created_at,
      };
    });

    res.json({ entries, total: Number(countRow?.total ?? 0) });
  });

  // Workspace & Task Endpoints (strictly partitioned by 'default' vs 'demo')
  app.get('/api/workspace', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const workspaceId = getWorkspaceIdForUser(req.user!);
      res.json(buildRoleWorkspaceResponse(workspaceId, req.user!.role));
    } catch (error) {
      console.error('Failed to read workspace:', error);
      res.status(500).json({ error: 'Unable to load workspace state.' });
    }
  });

  app.put('/api/workspace', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);

    if (!canWriteAnyTask(req.user!.role)) {
      forbidWithAudit(
        req,
        res,
        'workspace.update',
        'workspace',
        workspaceId,
        'Employees cannot overwrite the workspace state directly.',
      );
      return;
    }

    try {
      const body = req.body as Record<string, unknown> | undefined;
      if (!body || typeof body !== 'object') {
        res.status(400).json({ error: 'Invalid workspace payload.' });
        return;
      }

      const team = sanitizeTeamPayload(body.team);
      const tasks = sanitizeTasksPayload(body.tasks);
      if (!team || !tasks) {
        res.status(400).json({ error: 'Invalid team or tasks list.' });
        return;
      }

      const current = getWorkspaceSnapshot(workspaceId);
      const nextCompanyName =
        typeof body.companyName === 'string' && body.companyName.trim()
          ? body.companyName.trim().slice(0, 120)
          : current.companyName;
      const nextAbsentMemberName =
        typeof body.absentMemberName === 'string'
          ? body.absentMemberName.trim().slice(0, 120)
          : '';

      const rosterChanged =
        nextCompanyName !== current.companyName ||
        JSON.stringify(team) !== JSON.stringify(current.team);

      if (rosterChanged && !canResetWorkspaceAndCsv(req.user!.role)) {
        forbidWithAudit(
          req,
          res,
          'workspace.update_roster',
          'workspace',
          workspaceId,
          'Only CEO and Admin roles can import or alter the team roster.',
        );
        return;
      }

      const incomingDecisions = sanitizeDecisionsPayload(body.decisions);
      const mergedDecisions: Record<string, ApprovalDecision> = {};
      let allowDecisionOverride = false;

      if (canDecideApproval(req.user!.role)) {
        allowDecisionOverride = true;
        const allDecisionIds = new Set([
          ...Object.keys(current.decisions),
          ...Object.keys(incomingDecisions),
        ]);
        for (const taskId of allDecisionIds) {
          const curDec = current.decisions[taskId];
          const incDec = incomingDecisions[taskId];
          const curState: ApprovalDecisionState = curDec?.state ?? 'pending';
          const incState: ApprovalDecisionState = incDec?.state ?? 'pending';
          const curNote = curDec?.note ?? '';
          const incNote = incDec?.note ?? '';
          const changed = curState !== incState || curNote !== incNote;
          if (changed) {
            if (incState !== 'pending') {
              mergedDecisions[taskId] = {
                state: incState,
                note: incDec?.note,
                decidedBy: req.user!.email,
                updatedAt: new Date().toISOString(),
              };
            }
          } else if (curDec && curDec.state !== 'pending') {
            mergedDecisions[taskId] = curDec;
          }
        }
      } else {
        // Admin may not alter executive approval states or confidential notes; keep existing decisions intact
        const allDecisionIds = new Set([
          ...Object.keys(current.decisions),
          ...Object.keys(incomingDecisions),
        ]);
        for (const taskId of allDecisionIds) {
          const curState: ApprovalDecisionState = current.decisions[taskId]?.state ?? 'pending';
          const incState: ApprovalDecisionState = incomingDecisions[taskId]?.state ?? 'pending';
          if (curState !== incState || Boolean(incomingDecisions[taskId]?.note)) {
            forbidWithAudit(
              req,
              res,
              `approval.${incState}`,
              'approval',
              taskId,
              'Executive approval decisions are restricted to the CEO.',
            );
            return;
          }
        }
      }

      upsertWorkspaceContent({
        workspaceId,
        companyName: nextCompanyName,
        absentMemberName: nextAbsentMemberName,
        team,
        tasks,
        decisions: mergedDecisions,
        actorEmail: req.user!.email,
        allowDecisionOverride,
      });

      const prevTeamNames = new Set(current.team.map((m) => m.name));
      const nextTeamNames = new Set(team.map((m) => m.name));
      for (const m of team) {
        if (!prevTeamNames.has(m.name)) {
          recordActivityEvent({
            workspaceId,
            activityType: 'admin.team_updated',
            category: 'Team',
            description: `Added team member ${m.name} (${m.role}, ${m.department})`,
            actorUserId: req.user!.id,
            actorName: req.user!.name,
            actorEmail: req.user!.email,
            actorRole: req.user!.role,
            relatedMemberName: m.name,
            visibility: 'operational',
          });
        }
      }
      for (const m of current.team) {
        if (!nextTeamNames.has(m.name)) {
          recordActivityEvent({
            workspaceId,
            activityType: 'admin.team_updated',
            category: 'Team',
            description: `Removed team member ${m.name} from active roster`,
            actorUserId: req.user!.id,
            actorName: req.user!.name,
            actorEmail: req.user!.email,
            actorRole: req.user!.role,
            relatedMemberName: m.name,
            visibility: 'operational',
          });
        }
      }

      const prevTaskMap = new Map(current.tasks.map((t) => [t.id, t]));
      for (const t of tasks) {
        const taskId = workspaceId === DEMO_WORKSPACE_ID && !t.id.startsWith('DEMO-') ? `DEMO-${t.id}` : t.id;
        const prev = prevTaskMap.get(taskId) ?? prevTaskMap.get(t.id);
        if (!prev) {
          recordActivityEvent({
            workspaceId,
            activityType: 'task.created',
            category: 'Task',
            description: `Created task "${t.title}" (${t.owner || 'Unassigned'})`,
            actorUserId: req.user!.id,
            actorName: req.user!.name,
            actorEmail: req.user!.email,
            actorRole: req.user!.role,
            relatedMemberName: t.owner !== 'Unassigned' ? t.owner : null,
            relatedTaskId: taskId,
            metadata: { status: t.status, hours: t.hours, owner: t.owner },
            visibility: 'operational',
          });
        } else {
          if (prev.owner !== t.owner) {
            recordActivityEvent({
              workspaceId,
              activityType: 'task.assigned',
              category: 'Task',
              description: `Reassigned "${t.title}" from ${prev.owner || 'Unassigned'} to ${t.owner || 'Unassigned'}`,
              actorUserId: req.user!.id,
              actorName: req.user!.name,
              actorEmail: req.user!.email,
              actorRole: req.user!.role,
              relatedMemberName: t.owner !== 'Unassigned' ? t.owner : prev.owner,
              relatedTaskId: taskId,
              metadata: { previousOwner: prev.owner, nextOwner: t.owner },
              visibility: 'operational',
            });
          }
          if (prev.status !== t.status) {
            const actType =
              t.status === 'completed'
                ? 'task.completed'
                : t.status === 'on-hold'
                ? 'task.held'
                : prev.status === 'on-hold'
                ? 'task.resumed'
                : 'task.status_changed';
            recordActivityEvent({
              workspaceId,
              activityType: actType,
              category: 'Task',
              description: `Updated "${t.title}" status from ${prev.status} to ${t.status}`,
              actorUserId: req.user!.id,
              actorName: req.user!.name,
              actorEmail: req.user!.email,
              actorRole: req.user!.role,
              relatedMemberName: t.owner !== 'Unassigned' ? t.owner : null,
              relatedTaskId: taskId,
              metadata: { previousStatus: prev.status, newStatus: t.status },
              visibility: 'operational',
            });
          }
        }
      }

      writeAuditLog({
        workspaceId,
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action: 'workspace.update',
        resourceType: 'workspace',
        resourceId: workspaceId,
        statusCode: 200,
        detail: {
          taskCount: tasks.length,
          teamCount: team.length,
          rosterChanged,
        },
      });

      res.json(buildRoleWorkspaceResponse(workspaceId, req.user!.role));
    } catch (error) {
      console.error('Failed to save workspace:', error);
      res.status(500).json({ error: 'Unable to save workspace state.' });
    }
  });

  app.patch('/api/tasks/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    if (!canWriteAnyTask(req.user!.role)) {
      forbidWithAudit(req, res, 'task.update', 'task', String(req.params.id), 'Insufficient role permissions.');
      return;
    }

    const taskId = String(req.params.id);
    const snapshot = getWorkspaceSnapshot(workspaceId);
    const existing = snapshot.tasks.find((t) => t.id === taskId);

    if (!existing) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const validStatuses = new Set(['overdue', 'at-risk', 'pending', 'on-track', 'on-hold', 'completed']);

    const nextStatus =
      typeof body.status === 'string' && validStatuses.has(body.status.trim().toLowerCase())
        ? (body.status.trim().toLowerCase() as TaskItem['status'])
        : existing.status;

    const nextOwner =
      typeof body.owner === 'string'
        ? body.owner.trim().slice(0, 120) || 'Unassigned'
        : existing.owner;

    const nextDue =
      typeof body.due === 'string' && body.due.trim()
        ? body.due.trim().slice(0, 40)
        : existing.due;

    const nextPriority =
      typeof body.priority === 'number' && Number.isFinite(body.priority)
        ? Math.max(1, Math.min(9999, Math.round(body.priority)))
        : existing.priority;

    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(
        `UPDATE tasks SET status = ?, owner = ?, due = ?, priority = ?, updated_at = ? WHERE id = ? AND workspace_id = ?`,
      ).run(nextStatus, nextOwner, nextDue, nextPriority, now, taskId, workspaceId);
      db.prepare('UPDATE workspaces SET updated_at = ? WHERE id = ?').run(now, workspaceId);

      if (nextOwner !== existing.owner) {
        recordActivityEvent({
          workspaceId,
          activityType: 'task.assigned',
          category: 'Task',
          description: `Reassigned "${existing.title}" from ${existing.owner || 'Unassigned'} to ${nextOwner}`,
          actorUserId: req.user!.id,
          actorName: req.user!.name,
          actorEmail: req.user!.email,
          actorRole: req.user!.role,
          relatedMemberName: nextOwner !== 'Unassigned' ? nextOwner : existing.owner,
          relatedTaskId: taskId,
          metadata: { previousOwner: existing.owner, nextOwner },
          visibility: 'operational',
          createdAt: now,
        });
      }

      if (nextStatus !== existing.status) {
        const actType =
          nextStatus === 'completed'
            ? 'task.completed'
            : nextStatus === 'on-hold'
            ? 'task.held'
            : existing.status === 'on-hold'
            ? 'task.resumed'
            : 'task.status_changed';
        const verb =
          nextStatus === 'completed'
            ? 'Completed task'
            : nextStatus === 'on-hold'
            ? 'Placed task on hold:'
            : existing.status === 'on-hold'
            ? 'Resumed task'
            : 'Changed status on';
        recordActivityEvent({
          workspaceId,
          activityType: actType,
          category: 'Task',
          description: `${verb} "${existing.title}" (${existing.status} → ${nextStatus})`,
          actorUserId: req.user!.id,
          actorName: req.user!.name,
          actorEmail: req.user!.email,
          actorRole: req.user!.role,
          relatedMemberName: nextOwner !== 'Unassigned' ? nextOwner : null,
          relatedTaskId: taskId,
          metadata: { previousStatus: existing.status, newStatus: nextStatus },
          visibility: 'operational',
          createdAt: now,
        });
      }

      writeAuditLog({
        workspaceId,
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action: 'task.update',
        resourceType: 'task',
        resourceId: taskId,
        statusCode: 200,
        detail: {
          previousStatus: existing.status,
          nextStatus,
          previousOwner: existing.owner,
          nextOwner,
          previousDue: existing.due,
          nextDue,
          previousPriority: existing.priority,
          nextPriority,
        },
      });

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      console.error('Failed to update task:', err);
      res.status(500).json({ error: 'Unable to update task.' });
      return;
    }

    const updatedTask: TaskItem = {
      ...existing,
      status: nextStatus,
      owner: nextOwner,
      due: nextDue,
      priority: nextPriority,
    };

    res.json({ task: updatedTask });
  });

  app.post('/api/approvals/:taskId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const taskId = String(req.params.taskId);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawState = typeof body.state === 'string' ? body.state.trim().toLowerCase() : '';
    const validStates = new Set<ApprovalDecisionState>(['pending', 'approved', 'held', 'rejected']);

    if (!validStates.has(rawState as ApprovalDecisionState)) {
      res.status(400).json({ error: 'Invalid approval state.' });
      return;
    }

    const nextState = rawState as ApprovalDecisionState;

    if (!canDecideApproval(req.user!.role)) {
      forbidWithAudit(
        req,
        res,
        `approval.${nextState}`,
        'approval',
        taskId,
        'Executive approvals and confidential sign-off decisions are restricted to the CEO.',
      );
      return;
    }

    const taskRow = db
      .prepare('SELECT id, title, owner, approval FROM tasks WHERE id = ? AND workspace_id = ?')
      .get(taskId, workspaceId) as { id: string; title: string; owner: string; approval: number } | undefined;

    if (!taskRow) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    if (!taskRow.approval) {
      res.status(400).json({ error: 'This task does not require executive approval.' });
      return;
    }

    const prevDec = db
      .prepare('SELECT state FROM approval_decisions WHERE task_id = ?')
      .get(taskId) as { state: ApprovalDecisionState } | undefined;
    const prevState: ApprovalDecisionState = prevDec?.state ?? 'pending';

    const note =
      typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 300) : undefined;
    const now = new Date().toISOString();

    db.exec('BEGIN IMMEDIATE;');
    try {
      if (nextState === 'pending') {
        db.prepare('DELETE FROM approval_decisions WHERE task_id = ?').run(taskId);
      } else {
        db.prepare(
          `INSERT INTO approval_decisions (task_id, state, note, decided_by, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(task_id) DO UPDATE SET
             state = excluded.state,
             note = excluded.note,
             decided_by = excluded.decided_by,
             updated_at = excluded.updated_at`,
        ).run(taskId, nextState, note ?? null, req.user!.email, now);
      }
      db.prepare('UPDATE workspaces SET updated_at = ? WHERE id = ?').run(now, workspaceId);

      if (nextState !== prevState) {
        const actType =
          nextState === 'approved'
            ? 'task.completed'
            : nextState === 'held'
            ? 'task.held'
            : prevState === 'held' && nextState === 'pending'
            ? 'task.resumed'
            : 'task.status_changed';
        const desc =
          nextState === 'approved'
            ? `Approved and cleared executive task "${taskRow.title}"`
            : nextState === 'held'
            ? `Placed executive task "${taskRow.title}" on hold`
            : nextState === 'rejected'
            ? `Rejected executive task "${taskRow.title}"`
            : `Reopened executive sign-off on "${taskRow.title}"`;
        recordActivityEvent({
          workspaceId,
          activityType: actType,
          category: 'Task',
          description: desc,
          actorUserId: req.user!.id,
          actorName: req.user!.name,
          actorEmail: req.user!.email,
          actorRole: req.user!.role,
          relatedMemberName: taskRow.owner !== 'Unassigned' ? taskRow.owner : null,
          relatedTaskId: taskId,
          metadata: { previousState: prevState, newState: nextState },
          visibility: 'executive',
          createdAt: now,
        });
      }

      writeAuditLog({
        workspaceId,
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action: `approval.${nextState}`,
        resourceType: 'approval',
        resourceId: taskId,
        statusCode: 200,
        detail: { note: note ?? null },
      });

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      console.error('Failed to save approval decision:', err);
      res.status(500).json({ error: 'Unable to save approval decision.' });
      return;
    }

    const decision: ApprovalDecision = {
      state: nextState,
      note,
      decidedBy: req.user!.email,
      updatedAt: now,
    };

    res.json({ taskId, decision });
  });

  app.post('/api/workspace/reset', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);

    if (!canResetWorkspaceAndCsv(req.user!.role)) {
      forbidWithAudit(
        req,
        res,
        'workspace.reset',
        'workspace',
        workspaceId,
        'Only CEO and Admin roles can reset the workspace to sample data.',
      );
      return;
    }

    try {
      resetWorkspaceToSample(workspaceId);
      recordActivityEvent({
        workspaceId,
        activityType: 'admin.workspace_reset',
        category: 'Administration',
        description: 'Reset workspace to Vektor Systems sample baseline',
        actorUserId: req.user!.id,
        actorName: req.user!.name,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        visibility: 'operational',
      });
      writeAuditLog({
        workspaceId,
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action: 'workspace.reset',
        resourceType: 'workspace',
        resourceId: workspaceId,
        statusCode: 200,
      });
      res.json(buildRoleWorkspaceResponse(workspaceId, req.user!.role));
    } catch (error) {
      console.error('Failed to reset workspace:', error);
      res.status(500).json({ error: 'Unable to reset workspace state.' });
    }
  });

  // Document Endpoints (strictly scoped to caller's workspace & clearance)
  app.get('/api/documents', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const workspaceId = getWorkspaceIdForUser(req.user!);
      const visible = listDocuments(workspaceId)
        .filter((d) => canAccessClassification(req.user!.role, d.classification))
        .map(toPublicDocument);
      res.json({ documents: visible });
    } catch (error) {
      console.error('Failed to list documents:', error);
      res.status(500).json({ error: 'Unable to list documents.' });
    }
  });

  app.post('/api/documents', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);

    if (!canUploadDocuments(req.user!.role)) {
      forbidWithAudit(
        req,
        res,
        'document.upload',
        'document',
        null,
        'Employees cannot upload documents.',
      );
      return;
    }

    upload.single('file')(req, res, async (err: unknown) => {
      if (err) {
        const message =
          err instanceof Error && err.message.includes('File too large')
            ? 'Document exceeds the 5 MB limit.'
            : 'Invalid document upload request.';
        res.status(400).json({ error: message });
        return;
      }

      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'No document file uploaded.' });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const classification = sanitizeClassification(body.classification);
      const category = sanitizeCategory(body.category);
      const tags = parseTagsInput(body.tags);

      if (!canAccessClassification(req.user!.role, classification)) {
        forbidWithAudit(
          req,
          res,
          'document.upload',
          'document',
          null,
          `Role "${req.user!.role}" cannot upload "${classification}" documents. Maximum clearance: "${maxClassificationForRole(req.user!.role)}".`,
        );
        return;
      }

      const validation = validateDocumentFile({
        originalName: file.originalname,
        mimeType: file.mimetype || 'application/octet-stream',
        buffer: file.buffer,
      });

      if (!validation.ok) {
        writeAuditLog({
          workspaceId,
          actorUserId: req.user!.id,
          actorEmail: req.user!.email,
          actorRole: req.user!.role,
          action: 'document.upload_rejected',
          resourceType: 'document',
          resourceId: null,
          statusCode: 400,
          detail: { filename: file.originalname, reason: validation.error },
        });
        res.status(400).json({ error: validation.error });
        return;
      }

      try {
        const existingDocs = listDocuments(workspaceId);
        if (existingDocs.length >= MAX_DOCS_COUNT) {
          res.status(400).json({
            error: `Document limit reached (${MAX_DOCS_COUNT} files). Delete an older file first.`,
          });
          return;
        }

        await fs.mkdir(UPLOADS_DIR, { recursive: true });
        const docId = crypto.randomUUID();
        const storedName = `${docId}-${validation.safeName}`;
        const resolvedPath = path.resolve(UPLOADS_DIR, storedName);
        if (!resolvedPath.startsWith(UPLOADS_DIR + path.sep)) {
          res.status(400).json({ error: 'Invalid destination path.' });
          return;
        }

        await fs.writeFile(resolvedPath, file.buffer);
        const now = new Date().toISOString();

        db.prepare(
          `INSERT INTO documents (id, workspace_id, name, stored_name, mime_type, size_bytes, category, classification, tags_json, text_excerpt, has_text_preview, uploaded_by, uploaded_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          docId,
          workspaceId,
          validation.safeName,
          storedName,
          file.mimetype || 'application/octet-stream',
          file.size,
          category,
          classification,
          JSON.stringify(tags),
          validation.excerpt,
          validation.hasPreview ? 1 : 0,
          req.user!.email,
          now,
        );
        db.prepare('UPDATE workspaces SET updated_at = ? WHERE id = ?').run(now, workspaceId);

        recordActivityEvent({
          workspaceId,
          activityType: 'document.uploaded',
          category: 'Document',
          description: `Uploaded ${classification} document "${validation.safeName}" (${category})`,
          actorUserId: req.user!.id,
          actorName: req.user!.name,
          actorEmail: req.user!.email,
          actorRole: req.user!.role,
          metadata: { name: validation.safeName, classification, category },
          visibility:
            classification === 'confidential' || classification === 'restricted'
              ? 'executive'
              : 'operational',
          createdAt: now,
        });

        writeAuditLog({
          workspaceId,
          actorUserId: req.user!.id,
          actorEmail: req.user!.email,
          actorRole: req.user!.role,
          action: 'document.upload',
          resourceType: 'document',
          resourceId: docId,
          statusCode: 201,
          detail: {
            name: validation.safeName,
            classification,
            category,
            sizeBytes: file.size,
          },
        });

        res.status(201).json({
          document: {
            id: docId,
            name: validation.safeName,
            mimeType: file.mimetype || 'application/octet-stream',
            sizeBytes: file.size,
            category,
            classification,
            tags,
            uploadedBy: req.user!.email,
            uploadedAt: now,
            hasTextPreview: validation.hasPreview,
          },
        });
      } catch (saveError) {
        console.error('Failed to store document:', saveError);
        res.status(500).json({ error: 'Failed to store uploaded document.' });
      }
    });
  });

  app.get('/api/documents/:id/preview', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const workspaceId = getWorkspaceIdForUser(req.user!);
      const doc = listDocuments(workspaceId).find((d) => d.id === req.params.id);
      if (!doc) {
        res.status(404).json({ error: 'Document not found.' });
        return;
      }
      if (!canAccessClassification(req.user!.role, doc.classification)) {
        forbidWithAudit(
          req,
          res,
          'document.preview',
          'document',
          doc.id,
          `Role "${req.user!.role}" lacks clearance for "${doc.classification}" documents.`,
        );
        return;
      }

      res.json({
        id: doc.id,
        name: doc.name,
        mimeType: doc.mimeType,
        sizeBytes: doc.sizeBytes,
        category: doc.category,
        classification: doc.classification,
        tags: doc.tags,
        uploadedBy: doc.uploadedBy,
        uploadedAt: doc.uploadedAt,
        hasTextPreview: doc.hasTextPreview,
        textExcerpt: doc.textExcerpt,
      });
    } catch (error) {
      console.error('Failed to preview document:', error);
      res.status(500).json({ error: 'Unable to load document preview.' });
    }
  });

  app.get('/api/documents/:id/download', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const workspaceId = getWorkspaceIdForUser(req.user!);
      const doc = listDocuments(workspaceId).find((d) => d.id === req.params.id);
      if (!doc) {
        res.status(404).json({ error: 'Document not found.' });
        return;
      }
      if (!canAccessClassification(req.user!.role, doc.classification)) {
        forbidWithAudit(
          req,
          res,
          'document.download',
          'document',
          doc.id,
          `Role "${req.user!.role}" lacks clearance to download "${doc.classification}" documents.`,
        );
        return;
      }

      const resolvedPath = path.resolve(UPLOADS_DIR, doc.storedName);
      if (!resolvedPath.startsWith(UPLOADS_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid document path.' });
        return;
      }

      const fileBuffer = await fs.readFile(resolvedPath);
      writeAuditLog({
        workspaceId,
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action: 'document.download',
        resourceType: 'document',
        resourceId: doc.id,
        statusCode: 200,
        detail: { name: doc.name, classification: doc.classification },
      });

      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${doc.name}"`);
      res.send(fileBuffer);
    } catch (error) {
      console.error('Failed to download document:', error);
      res.status(500).json({ error: 'Unable to download document.' });
    }
  });

  app.delete('/api/documents/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const workspaceId = getWorkspaceIdForUser(req.user!);
      const doc = listDocuments(workspaceId).find((d) => d.id === req.params.id);
      if (!doc) {
        res.status(404).json({ error: 'Document not found.' });
        return;
      }

      if (!canDeleteDocument(req.user!.role, doc.classification)) {
        forbidWithAudit(
          req,
          res,
          'document.delete',
          'document',
          doc.id,
          `Role "${req.user!.role}" is not permitted to delete "${doc.classification}" documents.`,
        );
        return;
      }

      db.prepare('DELETE FROM documents WHERE id = ? AND workspace_id = ?').run(
        doc.id,
        workspaceId,
      );
      db.prepare('UPDATE workspaces SET updated_at = ? WHERE id = ?').run(
        new Date().toISOString(),
        workspaceId,
      );

      const resolvedPath = path.resolve(UPLOADS_DIR, doc.storedName);
      if (resolvedPath.startsWith(UPLOADS_DIR + path.sep)) {
        await fs.unlink(resolvedPath).catch(() => undefined);
      }

      recordActivityEvent({
        workspaceId,
        activityType: 'document.deleted',
        category: 'Document',
        description: `Deleted ${doc.classification} document "${doc.name}"`,
        actorUserId: req.user!.id,
        actorName: req.user!.name,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        metadata: { name: doc.name, classification: doc.classification },
        visibility:
          doc.classification === 'confidential' || doc.classification === 'restricted'
            ? 'executive'
            : 'operational',
      });

      writeAuditLog({
        workspaceId,
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action: 'document.delete',
        resourceType: 'document',
        resourceId: doc.id,
        statusCode: 200,
        detail: { name: doc.name, classification: doc.classification },
      });

      res.json({ deletedId: doc.id });
    } catch (error) {
      console.error('Failed to delete document:', error);
      res.status(500).json({ error: 'Unable to delete document.' });
    }
  });

  // Groq AI Executive Briefing Endpoint (CEO Only)
  app.post('/api/briefing', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);

    if (!canGenerateBriefing(req.user!.role)) {
      forbidWithAudit(
        req,
        res,
        'briefing.generate',
        'workspace',
        workspaceId,
        'AI Executive Briefing is restricted to the CEO.',
      );
      return;
    }

    const apiKey = process.env.GROQ_API_KEY?.trim();
    if (!apiKey) {
      res.status(503).json({
        error: 'GROQ_API_KEY is not configured. Add it in Settings > Secrets to generate an AI Executive Briefing.',
      });
      return;
    }

    try {
      const workspace = getWorkspaceSnapshot(workspaceId);
      const accessibleDocs = listDocuments(workspaceId).filter((d) =>
        canAccessClassification(req.user!.role, d.classification),
      );
      const body = (req.body ?? {}) as Record<string, unknown>;

      const team = sanitizeTeamPayload(body.team) ?? workspace.team;
      const tasks = sanitizeTasksPayload(body.tasks) ?? workspace.tasks;
      const decisions = body.decisions
        ? sanitizeDecisionsPayload(body.decisions)
        : workspace.decisions;
      const companyName =
        typeof body.companyName === 'string' && body.companyName.trim()
          ? body.companyName.trim()
          : workspace.companyName;
      const absentMemberName =
        typeof body.absentMemberName === 'string'
          ? body.absentMemberName.trim()
          : workspace.absentMemberName;
      const calendarEvents = Array.isArray(body.calendarEvents) ? body.calendarEvents.slice(0, 20) : [];

      const report = computeWorkloadReport(team, tasks, decisions);
      const snapshotHash = computeWorkspaceSnapshotHash(
        companyName,
        team,
        tasks,
        decisions,
        absentMemberName,
        accessibleDocs.map((d) => d.id),
      );

      const activeOverdueAndRisk = tasks
        .filter((t) => (t.status === 'overdue' || t.status === 'at-risk') && !isTaskDecisionCleared(t, decisions))
        .map((t) => ({
          id: t.id,
          title: t.title,
          owner: t.owner,
          due: t.due,
          hours: t.hours,
          status: t.status,
          risk: t.risk,
        }));

      const approvalSummaryList = tasks
        .filter((t) => t.approval)
        .map((t) => ({
          id: t.id,
          title: t.title,
          owner: t.owner,
          due: t.due,
          impact: t.approvalImpact,
          decisionState: decisions[t.id]?.state ?? 'pending',
          decisionNote: decisions[t.id]?.note ?? '',
        }));

      const upcomingDeadlines = tasks
        .filter((t) => !isTaskDecisionCleared(t, decisions))
        .map((t) => ({
          id: t.id,
          title: t.title,
          owner: t.owner,
          due: t.due,
          hours: t.hours,
          status: t.status,
        }));

      const eligibleTextDocs = accessibleDocs
        .filter((d) => d.hasTextPreview && d.textExcerpt)
        .slice(0, 4);

      let maxIncludedClassification: DocumentClassification = 'public';
      for (const doc of eligibleTextDocs) {
        if (CLASSIFICATION_RANK[doc.classification] > CLASSIFICATION_RANK[maxIncludedClassification]) {
          maxIncludedClassification = doc.classification;
        }
      }

      const docContext = eligibleTextDocs.map((d) => ({
        name: d.name,
        category: d.category,
        classification: d.classification,
        excerpt: sanitizeTextForPrompt(d.textExcerpt).slice(0, 2000),
      }));

      const promptPayload = {
        companyName,
        generatedForDate: new Date().toISOString().slice(0, 10),
        averageUtilizationPercent: report.averageUtilization,
        absentMemberName: absentMemberName || null,
        teamWorkloads: report.workloads.map((w) => ({
          name: w.name,
          role: w.role,
          department: w.department,
          activeTasks: w.activeTasks,
          assignedHours: w.assignedHours,
          capacity: w.capacity,
          utilizationPercent: w.utilization,
          overdueCount: w.overdueCount,
        })),
        unassignedTasks: report.unassigned.tasks.map((t) => ({
          id: t.id,
          title: t.title,
          due: t.due,
          hours: t.hours,
          status: t.status,
        })),
        overdueAndAtRiskTasks: activeOverdueAndRisk,
        upcomingDeadlines,
        approvals: approvalSummaryList,
        supportingDocuments: docContext,
        calendarEvents,
      };

      const selectedModel = await resolveGroqModel(apiKey);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 25000);

      let groqResponse: globalThis.Response;
      try {
        groqResponse = await fetch(GROQ_CHAT_URL, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: selectedModel,
            temperature: 0.1,
            response_format: { type: 'json_object' },
            messages: [
              {
                role: 'system',
                content:
                  'You are an executive operations analyst preparing a concise CEO Daily Brief. Base EVERY statement, percentage, hour count, deadline, person name, and task ID strictly on the provided JSON snapshot and supporting documents. Never invent employee activity, statistics, dollar amounts, percentages, deadlines, company events, or task IDs. Respond ONLY with a valid JSON object matching this exact schema: {"headline": string, "keyRisks": [{"taskId": string, "summary": string, "severity": "high" | "medium" | "low"}], "rebalanceRecommendations": [{"action": string, "rationale": string}], "approvalPriorities": string, "documentInsights": string, "citedTaskIds": string[]}. Keep headline to one sharp sentence, keyRisks to at most 4 prioritized items, and rebalanceRecommendations to at most 3 concrete staffing actions.',
              },
              {
                role: 'user',
                content: `Analyze this live executive operations snapshot and produce a factual CEO Daily Brief:\n\n${JSON.stringify(promptPayload, null, 2)}`,
              },
            ],
          }),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeout);
      }

      if (!groqResponse.ok) {
        let apiErrorMsg = `Groq API request failed (HTTP ${groqResponse.status}).`;
        try {
          const errJson = (await groqResponse.json()) as { error?: { message?: string } };
          if (errJson?.error?.message) {
            apiErrorMsg = errJson.error.message;
          }
        } catch {
          // Ignore unparseable upstream error body
        }

        if (groqResponse.status === 401 || groqResponse.status === 403) {
          res.status(401).json({
            error: 'Groq authentication failed. Verify GROQ_API_KEY in Settings > Secrets.',
          });
          return;
        }

        if (groqResponse.status === 429) {
          const retryAfter = groqResponse.headers.get('retry-after');
          const waitHint = retryAfter ? ` Retry after ${retryAfter}s.` : '';
          res.status(429).json({
            error: `Groq rate limit reached.${waitHint} The rule-based Top 3 Actions remain active.`,
          });
          return;
        }

        res.status(502).json({
          error: `${apiErrorMsg} The rule-based Top 3 Actions remain active.`,
        });
        return;
      }

      const completion = (await groqResponse.json()) as {
        model?: string;
        choices?: Array<{ message?: { content?: string | null } }>;
      };

      const rawText = (completion.choices?.[0]?.message?.content ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'Groq returned an empty briefing response.' });
        return;
      }

      const parsed = JSON.parse(rawText) as {
        headline?: string;
        keyRisks?: Array<{ taskId?: string; summary?: string; severity?: string }>;
        rebalanceRecommendations?: Array<{ action?: string; rationale?: string }>;
        approvalPriorities?: string;
        documentInsights?: string;
        citedTaskIds?: string[];
      };

      const validTaskIds = new Set(tasks.map((t) => t.id));
      const validSeverities = new Set(['high', 'medium', 'low']);
      const now = new Date().toISOString();
      const briefing: ExecutiveBriefing = {
        generatedAt: now,
        snapshotHash,
        model: completion.model || selectedModel,
        maxClassification: maxIncludedClassification,
        headline: parsed.headline || 'Executive brief generated from current workspace records.',
        keyRisks: Array.isArray(parsed.keyRisks)
          ? parsed.keyRisks.slice(0, 5).map((r) => {
              const candidateId = String(r.taskId || '').trim();
              return {
                taskId: validTaskIds.has(candidateId) ? candidateId : '',
                summary: String(r.summary || ''),
                severity: (validSeverities.has(String(r.severity).toLowerCase())
                  ? String(r.severity).toLowerCase()
                  : 'medium') as 'high' | 'medium' | 'low',
              };
            })
          : [],
        rebalanceRecommendations: Array.isArray(parsed.rebalanceRecommendations)
          ? parsed.rebalanceRecommendations.slice(0, 4).map((rec) => ({
              action: String(rec.action || ''),
              rationale: String(rec.rationale || ''),
            }))
          : [],
        approvalPriorities: String(parsed.approvalPriorities || ''),
        documentInsights: String(parsed.documentInsights || ''),
        citedTaskIds: Array.isArray(parsed.citedTaskIds)
          ? parsed.citedTaskIds
              .map((id) => String(id).trim())
              .filter((id) => validTaskIds.has(id))
          : [],
      };

      db.prepare('UPDATE workspaces SET last_briefing_json = ?, updated_at = ? WHERE id = ?').run(
        JSON.stringify(briefing),
        now,
        workspaceId,
      );

      writeAuditLog({
        workspaceId,
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action: 'briefing.generate',
        resourceType: 'workspace',
        resourceId: workspaceId,
        statusCode: 200,
        detail: {
          model: briefing.model,
          includedDocCount: eligibleTextDocs.length,
          maxClassification: maxIncludedClassification,
        },
      });

      res.json({ briefing });
    } catch (error) {
      if (error instanceof GroqRequestError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      const isTimeout = error instanceof Error && error.name === 'AbortError';
      const message = isTimeout
        ? 'Groq request timed out. Please try again.'
        : error instanceof Error
        ? error.message
        : 'Failed to generate AI Executive Briefing.';
      console.error('Groq briefing failed:', message);
      res.status(isTimeout ? 504 : 500).json({ error: message });
    }
  });

  registerPhase1Routes(app);
  registerPhase2Routes(app);
  registerPhase3Routes(app);

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status =
      typeof err === 'object' &&
      err !== null &&
      'status' in err &&
      typeof (err as { status?: unknown }).status === 'number'
        ? (err as { status: number }).status
        : 500;
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    res.status(status).json({ error: message });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CEO Command Centre server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
