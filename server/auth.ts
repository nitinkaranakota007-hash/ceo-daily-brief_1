import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db, writeAuditLog } from './db.ts';
import type {
  AuthUser,
  DocumentClassification,
  UserRole,
} from '../src/types/brief.ts';

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
  tokenHash?: string;
}

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const VALID_ROLES: Set<UserRole> = new Set(['ceo', 'admin']);

const CLASSIFICATION_LEVEL: Record<DocumentClassification, number> = {
  public: 0,
  internal: 1,
  confidential: 2,
  restricted: 3,
};

const ROLE_MAX_CLASSIFICATION: Record<UserRole, number> = {
  admin: CLASSIFICATION_LEVEL.internal,
  ceo: CLASSIFICATION_LEVEL.restricted,
};

export function isValidRole(role: unknown): role is UserRole {
  return typeof role === 'string' && VALID_ROLES.has(role as UserRole);
}

export function canAccessClassification(
  role: UserRole,
  classification: DocumentClassification,
): boolean {
  return (ROLE_MAX_CLASSIFICATION[role] ?? 0) >= (CLASSIFICATION_LEVEL[classification] ?? 99);
}

export function maxClassificationForRole(role: UserRole): DocumentClassification {
  return role === 'ceo' ? 'restricted' : 'internal';
}

export function canUploadDocuments(role: UserRole): boolean {
  return role === 'ceo' || role === 'admin';
}

export function canDeleteDocument(role: UserRole, classification: DocumentClassification): boolean {
  if (role === 'ceo') return true;
  if (role === 'admin') return canAccessClassification('admin', classification);
  return false;
}

export function canManageUsersAndAudit(role: UserRole): boolean {
  return role === 'ceo';
}

export function canResetWorkspaceAndCsv(role: UserRole): boolean {
  return role === 'ceo' || role === 'admin';
}

export function canWriteAnyTask(role: UserRole): boolean {
  return role === 'ceo' || role === 'admin';
}

export function canDecideApproval(role: UserRole): boolean {
  return role === 'ceo';
}

export function canGenerateBriefing(role: UserRole): boolean {
  return role === 'ceo';
}

export function hashPassword(password: string, saltHex?: string): { hash: string; salt: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return {
    hash: derived.toString('hex'),
    salt,
  };
}

export function verifyPassword(password: string, storedHashHex: string, saltHex: string): boolean {
  const derived = crypto.scryptSync(password, saltHex, 64, { N: 16384, r: 8, p: 1 });
  const storedBuf = Buffer.from(storedHashHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSessionForUser(userId: string): { token: string; expiresAt: string } {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
  ).run(tokenHash, userId, expiresAt, now.toISOString());
  return { token, expiresAt };
}

export function countPermanentUsers(): number {
  const row = db
    .prepare('SELECT COUNT(*) as total FROM users WHERE is_demo = 0')
    .get() as { total: number };
  return Number(row?.total ?? 0);
}

export function getWorkspaceIdForUser(user: AuthUser): string {
  return user.isDemo ? 'demo' : 'default';
}

export interface DemoProfileSpec {
  id: string;
  role: UserRole;
  name: string;
  email: string;
}

export const DEMO_PROFILES: Record<UserRole, DemoProfileSpec> = {
  ceo: {
    id: 'demo-user-ceo',
    role: 'ceo',
    name: 'Alex Mercer',
    email: 'demo.ceo@vektor-demo.local',
  },
  admin: {
    id: 'demo-user-admin',
    role: 'admin',
    name: 'Hana Takahashi',
    email: 'demo.admin@vektor-demo.local',
  },
};

export function ensureDemoUsersSeeded(): void {
  // Remove deprecated manager/employee demo profiles cleanly if present
  db.prepare(
    "DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE is_demo = 1 AND id NOT IN ('demo-user-ceo', 'demo-user-admin'))",
  ).run();
  db.prepare(
    "DELETE FROM users WHERE is_demo = 1 AND id NOT IN ('demo-user-ceo', 'demo-user-admin')",
  ).run();

  const now = new Date().toISOString();
  const findById = db.prepare('SELECT id FROM users WHERE id = ?');
  const insertDemo = db.prepare(
    `INSERT INTO users (id, email, name, role, password_hash, salt, active, is_demo, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?)`,
  );

  for (const spec of Object.values(DEMO_PROFILES)) {
    const existing = findById.get(spec.id) as { id: string } | undefined;
    if (!existing) {
      // Unreachable random credential so demo users can only authenticate via POST /api/auth/demo-login
      const { hash, salt } = hashPassword(crypto.randomBytes(32).toString('hex'));
      insertDemo.run(spec.id, spec.email, spec.name, spec.role, hash, salt, now);
    }
  }
}

export function getUserFromBearerHeader(authHeader: string | undefined): {
  user: AuthUser;
  tokenHash: string;
} | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  const tokenHash = hashToken(token);
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.role, u.active, u.is_demo, u.created_at, s.expires_at
       FROM sessions s
       INNER JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
    )
    .get(tokenHash) as
    | {
        id: string;
        email: string;
        name: string;
        role: UserRole;
        active: number;
        is_demo: number;
        created_at: string;
        expires_at: string;
      }
    | undefined;

  if (!row || !row.active || !isValidRole(row.role)) {
    return null;
  }

  if (Date.parse(row.expires_at) <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }

  return {
    tokenHash,
    user: {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      active: Boolean(row.active),
      isDemo: Boolean(row.is_demo),
      createdAt: row.created_at,
    },
  };
}

export function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): void {
  const session = getUserFromBearerHeader(req.headers.authorization);
  if (!session) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  req.user = session.user;
  req.tokenHash = session.tokenHash;
  next();
}

export function forbidWithAudit(
  req: AuthenticatedRequest,
  res: Response,
  action: string,
  resourceType: string,
  resourceId: string | null,
  message: string,
): void {
  writeAuditLog({
    workspaceId: req.user?.isDemo ? 'demo' : 'default',
    actorUserId: req.user?.id ?? null,
    actorEmail: req.user?.email ?? null,
    actorRole: req.user?.role ?? null,
    action,
    resourceType,
    resourceId,
    statusCode: 403,
    detail: { reason: message, isDemo: Boolean(req.user?.isDemo) },
  });
  res.status(403).json({ error: message });
}
