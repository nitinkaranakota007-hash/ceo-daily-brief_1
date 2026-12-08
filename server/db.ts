import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { SAMPLE_COMPANY } from '../src/data/sampleCompany.ts';
import type {
  ActivityCategory,
  ActivityEvent,
  ApprovalDecision,
  BriefingDocument,
  DecisionCategory,
  DecisionHistoryEntry,
  DecisionPriority,
  DecisionStatus,
  DecisionVisibility,
  DocumentClassification,
  ExecutiveBriefing,
  ExecutiveDecision,
  TaskItem,
  TeamMember,
  UserRole,
} from '../src/types/brief.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(ROOT_DIR, '.data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
export const DB_PATH = process.env.SQLITE_DB_PATH
  ? path.resolve(process.env.SQLITE_DB_PATH)
  : path.resolve(DATA_DIR, 'command_centre.db');
const LEGACY_JSON_PATH = path.resolve(DATA_DIR, 'workspace.json');

export const DEFAULT_WORKSPACE_ID = 'default';
export const DEMO_WORKSPACE_ID = 'demo';

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('ceo', 'admin')),
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      company_name TEXT NOT NULL,
      absent_member_name TEXT NOT NULL DEFAULT '',
      last_briefing_json TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS team_members (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      department TEXT NOT NULL,
      capacity INTEGER NOT NULL,
      email TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      title TEXT NOT NULL,
      owner TEXT NOT NULL,
      due TEXT NOT NULL,
      hours REAL NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('overdue', 'at-risk', 'pending', 'on-track')),
      risk TEXT NOT NULL DEFAULT '',
      approval INTEGER NOT NULL DEFAULT 0,
      approval_impact TEXT NOT NULL DEFAULT '',
      priority INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS approval_decisions (
      task_id TEXT PRIMARY KEY,
      state TEXT NOT NULL CHECK(state IN ('pending', 'approved', 'held', 'rejected')),
      note TEXT,
      decided_by TEXT,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      classification TEXT NOT NULL DEFAULT 'internal' CHECK(classification IN ('public', 'internal', 'confidential', 'restricted')),
      tags_json TEXT NOT NULL DEFAULT '[]',
      text_excerpt TEXT NOT NULL DEFAULT '',
      has_text_preview INTEGER NOT NULL DEFAULT 0,
      uploaded_by TEXT NOT NULL DEFAULT 'system',
      uploaded_at TEXT NOT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'default',
      actor_user_id TEXT,
      actor_email TEXT,
      actor_role TEXT,
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT,
      status_code INTEGER NOT NULL,
      detail_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS executive_decisions (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL CHECK(category IN ('Strategic', 'Financial', 'Operational', 'Personnel', 'Product', 'Legal')),
      proposed_by TEXT NOT NULL,
      owner_member_id TEXT,
      owner_name TEXT NOT NULL,
      priority TEXT NOT NULL CHECK(priority IN ('Low', 'Medium', 'High', 'Critical')),
      deadline TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('Proposed', 'Under Review', 'Approved', 'Rejected', 'On Hold', 'Completed')),
      supporting_notes TEXT NOT NULL DEFAULT '',
      visibility TEXT NOT NULL DEFAULT 'operational' CHECK(visibility IN ('operational', 'executive')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS decision_history (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      decision_id TEXT NOT NULL,
      actor_user_id TEXT,
      actor_email TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      previous_status TEXT,
      new_status TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
      FOREIGN KEY (decision_id) REFERENCES executive_decisions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS activity_events (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      activity_type TEXT NOT NULL,
      category TEXT NOT NULL CHECK(category IN ('Task', 'Decision', 'Team', 'Document', 'Administration')),
      description TEXT NOT NULL,
      actor_user_id TEXT,
      actor_name TEXT NOT NULL,
      actor_email TEXT NOT NULL,
      actor_role TEXT NOT NULL CHECK(actor_role IN ('ceo', 'admin', 'system')),
      related_member_name TEXT,
      related_task_id TEXT,
      related_decision_id TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      visibility TEXT NOT NULL DEFAULT 'operational' CHECK(visibility IN ('operational', 'executive')),
      created_at TEXT NOT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS task_dependencies (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      predecessor_task_id TEXT NOT NULL,
      successor_task_id TEXT NOT NULL,
      dependency_type TEXT NOT NULL DEFAULT 'finish_to_start' CHECK(dependency_type IN ('finish_to_start')),
      notes TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_by_role TEXT NOT NULL CHECK(created_by_role IN ('ceo', 'admin', 'system')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
      FOREIGN KEY (predecessor_task_id) REFERENCES tasks(id) ON DELETE CASCADE,
      FOREIGN KEY (successor_task_id) REFERENCES tasks(id) ON DELETE CASCADE,
      UNIQUE(workspace_id, predecessor_task_id, successor_task_id),
      CHECK(predecessor_task_id <> successor_task_id)
    );

    CREATE TABLE IF NOT EXISTS simulation_scenarios (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      scenario_type TEXT NOT NULL CHECK(scenario_type IN ('employee_unavailability', 'task_reassignment', 'deadline_change', 'new_task', 'priority_change')),
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'applied')),
      created_by_user_id TEXT,
      created_by_name TEXT NOT NULL,
      created_by_email TEXT NOT NULL,
      created_by_role TEXT NOT NULL CHECK(created_by_role IN ('ceo', 'admin')),
      applied_at TEXT,
      applied_by_email TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS simulation_parameters (
      scenario_id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      params_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (scenario_id) REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS simulation_snapshots (
      id TEXT PRIMARY KEY,
      scenario_id TEXT NOT NULL,
      workspace_id TEXT NOT NULL,
      baseline_summary_json TEXT NOT NULL,
      simulated_result_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (scenario_id) REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ai_conversations (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ai_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      workspace_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant', 'system')),
      content TEXT NOT NULL,
      cited_task_ids_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES ai_conversations(id) ON DELETE CASCADE,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS meetings (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      title TEXT NOT NULL,
      meeting_date TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      transcript_or_notes TEXT NOT NULL,
      summary TEXT NOT NULL,
      key_points_json TEXT NOT NULL DEFAULT '[]',
      risks_json TEXT NOT NULL DEFAULT '[]',
      unresolved_questions_json TEXT NOT NULL DEFAULT '[]',
      review_status TEXT NOT NULL DEFAULT 'pending' CHECK(review_status IN ('pending', 'reviewed', 'applied')),
      created_by_email TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS meeting_participants (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL,
      member_id TEXT,
      member_name TEXT NOT NULL,
      FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS meeting_extracted_actions (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL,
      title TEXT NOT NULL,
      suggested_owner TEXT NOT NULL,
      suggested_due TEXT NOT NULL,
      hours REAL NOT NULL,
      priority INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'accepted', 'rejected')),
      created_task_id TEXT,
      FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE,
      FOREIGN KEY (created_task_id) REFERENCES tasks(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS meeting_extracted_decisions (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'Operational',
      priority TEXT NOT NULL DEFAULT 'Medium',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'accepted', 'rejected')),
      created_decision_id TEXT,
      FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE,
      FOREIGN KEY (created_decision_id) REFERENCES executive_decisions(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_workspace ON tasks(workspace_id, priority);
    CREATE INDEX IF NOT EXISTS idx_team_workspace ON team_members(workspace_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_docs_workspace ON documents(workspace_id, uploaded_at);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_exec_decisions_ws_status ON executive_decisions(workspace_id, status, priority);
    CREATE INDEX IF NOT EXISTS idx_exec_decisions_ws_updated ON executive_decisions(workspace_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_exec_decisions_owner ON executive_decisions(workspace_id, owner_member_id);
    CREATE INDEX IF NOT EXISTS idx_decision_history_dec ON decision_history(decision_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_activity_ws_created ON activity_events(workspace_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_activity_ws_type ON activity_events(workspace_id, activity_type);
    CREATE INDEX IF NOT EXISTS idx_activity_ws_member ON activity_events(workspace_id, related_member_name);
    CREATE INDEX IF NOT EXISTS idx_activity_ws_vis ON activity_events(workspace_id, visibility, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_task_deps_ws_pred ON task_dependencies(workspace_id, predecessor_task_id);
    CREATE INDEX IF NOT EXISTS idx_task_deps_ws_succ ON task_dependencies(workspace_id, successor_task_id);
    CREATE INDEX IF NOT EXISTS idx_sim_scenarios_ws ON simulation_scenarios(workspace_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sim_snapshots_scen ON simulation_snapshots(scenario_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_ai_conv_ws_user ON ai_conversations(workspace_id, user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_ai_msg_conv ON ai_messages(conversation_id, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_meetings_ws ON meetings(workspace_id, meeting_date DESC);
    CREATE INDEX IF NOT EXISTS idx_meeting_parts ON meeting_participants(meeting_id);
    CREATE INDEX IF NOT EXISTS idx_meeting_acts ON meeting_extracted_actions(meeting_id);
    CREATE INDEX IF NOT EXISTS idx_meeting_decs ON meeting_extracted_decisions(meeting_id);
  `);

  const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  if (!userCols.some((c) => c.name === 'is_demo')) {
    db.exec('ALTER TABLE users ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0;');
  }

  const auditCols = db.prepare('PRAGMA table_info(audit_logs)').all() as Array<{ name: string }>;
  if (!auditCols.some((c) => c.name === 'workspace_id')) {
    db.exec("ALTER TABLE audit_logs ADD COLUMN workspace_id TEXT NOT NULL DEFAULT 'default';");
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_audit_workspace ON audit_logs(workspace_id, created_at DESC);');

  // Safely migrate legacy 4-role CHECK constraint on users to ('ceo', 'admin') without losing initial CEO or workspace records
  const usersTableDef = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'")
    .get() as { sql?: string } | undefined;

  if (
    usersTableDef?.sql &&
    (usersTableDef.sql.includes("'manager'") || usersTableDef.sql.includes("'employee'"))
  ) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        DELETE FROM sessions
        WHERE user_id IN (SELECT id FROM users WHERE is_demo = 1 AND role NOT IN ('ceo', 'admin'));
      `);
      db.exec(`
        DELETE FROM users
        WHERE is_demo = 1 AND role NOT IN ('ceo', 'admin');
      `);
      db.exec(`
        CREATE TABLE users_migrated (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          role TEXT NOT NULL CHECK(role IN ('ceo', 'admin')),
          password_hash TEXT NOT NULL,
          salt TEXT NOT NULL,
          active INTEGER NOT NULL DEFAULT 1,
          is_demo INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
      `);
      db.exec(`
        INSERT INTO users_migrated (id, email, name, role, password_hash, salt, active, is_demo, created_at)
        SELECT
          id,
          email,
          name,
          CASE WHEN role IN ('ceo', 'admin') THEN role ELSE 'admin' END,
          password_hash,
          salt,
          CASE WHEN role IN ('ceo', 'admin') THEN active ELSE 0 END,
          is_demo,
          created_at
        FROM users;
      `);
      db.exec('DROP TABLE users;');
      db.exec('ALTER TABLE users_migrated RENAME TO users;');
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // Safely extend tasks status CHECK constraint to include ('on-hold', 'completed') while preserving all tasks and approval_decisions
  const tasksTableDef = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tasks'")
    .get() as { sql?: string } | undefined;

  if (tasksTableDef?.sql && !tasksTableDef.sql.includes("'completed'")) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        CREATE TABLE tasks_migrated (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          title TEXT NOT NULL,
          owner TEXT NOT NULL,
          due TEXT NOT NULL,
          hours REAL NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('overdue', 'at-risk', 'pending', 'on-track', 'on-hold', 'completed')),
          risk TEXT NOT NULL DEFAULT '',
          approval INTEGER NOT NULL DEFAULT 0,
          approval_impact TEXT NOT NULL DEFAULT '',
          priority INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
        );
      `);
      db.exec(`
        INSERT INTO tasks_migrated (id, workspace_id, title, owner, due, hours, status, risk, approval, approval_impact, priority, created_at, updated_at)
        SELECT id, workspace_id, title, owner, due, hours, status, risk, approval, approval_impact, priority, created_at, updated_at
        FROM tasks;
      `);
      db.exec('DROP TABLE tasks;');
      db.exec('ALTER TABLE tasks_migrated RENAME TO tasks;');
      db.exec('CREATE INDEX IF NOT EXISTS idx_tasks_workspace ON tasks(workspace_id, priority);');
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }
}

interface LegacyWorkspaceJson {
  companyName?: string;
  team?: TeamMember[];
  tasks?: TaskItem[];
  absentMemberName?: string;
  decisions?: Record<string, ApprovalDecision>;
  storedDocuments?: Array<{
    id: string;
    name: string;
    mimeType: string;
    sizeBytes: number;
    uploadedAt: string;
    hasTextPreview: boolean;
    storedName: string;
    textExcerpt?: string;
  }>;
  lastBriefing?: ExecutiveBriefing | null;
  updatedAt?: string;
}

export function seedOrMigrateWorkspace(): void {
  const existing = db
    .prepare('SELECT id FROM workspaces WHERE id = ?')
    .get(DEFAULT_WORKSPACE_ID) as { id: string } | undefined;

  if (existing) {
    return;
  }

  const now = new Date().toISOString();
  let companyName = SAMPLE_COMPANY.name;
  let absentMemberName = 'Elena Vance';
  let team: TeamMember[] = SAMPLE_COMPANY.team.map((m) => ({ ...m }));
  let tasks: TaskItem[] = SAMPLE_COMPANY.tasks.map((t) => ({ ...t }));
  let decisions: Record<string, ApprovalDecision> = {};
  let storedDocs: LegacyWorkspaceJson['storedDocuments'] = [];
  let lastBriefing: ExecutiveBriefing | null = null;
  let updatedAt = now;

  if (fs.existsSync(LEGACY_JSON_PATH)) {
    try {
      const raw = fs.readFileSync(LEGACY_JSON_PATH, 'utf8');
      const parsed = JSON.parse(raw) as LegacyWorkspaceJson;
      if (typeof parsed.companyName === 'string' && parsed.companyName.trim()) {
        companyName = parsed.companyName.trim();
      }
      if (typeof parsed.absentMemberName === 'string') {
        absentMemberName = parsed.absentMemberName;
      }
      if (Array.isArray(parsed.team) && parsed.team.length > 0) {
        team = parsed.team;
      }
      if (Array.isArray(parsed.tasks) && parsed.tasks.length > 0) {
        tasks = parsed.tasks;
      }
      if (parsed.decisions && typeof parsed.decisions === 'object') {
        decisions = parsed.decisions;
      }
      if (Array.isArray(parsed.storedDocuments)) {
        storedDocs = parsed.storedDocuments;
      }
      if (parsed.lastBriefing) {
        lastBriefing = parsed.lastBriefing;
      }
      if (typeof parsed.updatedAt === 'string') {
        updatedAt = parsed.updatedAt;
      }
    } catch (err) {
      console.error('Legacy workspace.json migration fallback to sample data:', err instanceof Error ? err.message : err);
    }
  }

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `INSERT INTO workspaces (id, company_name, absent_member_name, last_briefing_json, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(
      DEFAULT_WORKSPACE_ID,
      companyName,
      absentMemberName,
      lastBriefing ? JSON.stringify(lastBriefing) : null,
      updatedAt,
    );

    const insertMember = db.prepare(
      `INSERT INTO team_members (id, workspace_id, name, role, department, capacity, email, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    team.forEach((m, index) => {
      insertMember.run(
        m.id || `member-${index + 1}`,
        DEFAULT_WORKSPACE_ID,
        m.name,
        m.role || 'Team Member',
        m.department || 'General',
        Number(m.capacity) || 40,
        m.email ?? null,
        index,
      );
    });

    const insertTask = db.prepare(
      `INSERT INTO tasks (id, workspace_id, title, owner, due, hours, status, risk, approval, approval_impact, priority, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    tasks.forEach((t, index) => {
      insertTask.run(
        t.id || `TSK-${index + 1}`,
        DEFAULT_WORKSPACE_ID,
        t.title,
        t.owner || 'Unassigned',
        t.due || 'Dec 10',
        Number(t.hours) || 0,
        t.status || 'on-track',
        t.risk || '',
        t.approval ? 1 : 0,
        t.approvalImpact || '',
        Number(t.priority) || index + 1,
        now,
        now,
      );
    });

    const insertDecision = db.prepare(
      `INSERT OR REPLACE INTO approval_decisions (task_id, state, note, decided_by, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    );
    const taskIds = new Set(tasks.map((t) => t.id));
    Object.entries(decisions).forEach(([taskId, dec]) => {
      if (!taskIds.has(taskId) || !dec) return;
      insertDecision.run(
        taskId,
        dec.state,
        dec.note ?? null,
        'migrated',
        dec.updatedAt || now,
      );
    });

    const insertDoc = db.prepare(
      `INSERT INTO documents (id, workspace_id, name, stored_name, mime_type, size_bytes, category, classification, tags_json, text_excerpt, has_text_preview, uploaded_by, uploaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    (storedDocs ?? []).forEach((doc) => {
      insertDoc.run(
        doc.id,
        DEFAULT_WORKSPACE_ID,
        doc.name,
        doc.storedName,
        doc.mimeType || 'application/octet-stream',
        Number(doc.sizeBytes) || 0,
        'General',
        'internal',
        '[]',
        doc.textExcerpt ?? '',
        doc.hasTextPreview ? 1 : 0,
        'migrated',
        doc.uploadedAt || now,
      );
    });

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function seedDemoWorkspaceIfMissing(): void {
  const existing = db
    .prepare('SELECT id FROM workspaces WHERE id = ?')
    .get(DEMO_WORKSPACE_ID) as { id: string } | undefined;

  if (existing) {
    return;
  }

  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `INSERT INTO workspaces (id, company_name, absent_member_name, last_briefing_json, updated_at)
       VALUES (?, ?, ?, NULL, ?)`,
    ).run(DEMO_WORKSPACE_ID, `${SAMPLE_COMPANY.name} (Demo)`, 'Elena Vance', now);

    const insertMember = db.prepare(
      `INSERT INTO team_members (id, workspace_id, name, role, department, capacity, email, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    SAMPLE_COMPANY.team.forEach((m, index) => {
      insertMember.run(
        `demo-${m.id}`,
        DEMO_WORKSPACE_ID,
        m.name,
        m.role,
        m.department,
        m.capacity,
        m.email ?? null,
        index,
      );
    });

    const insertTask = db.prepare(
      `INSERT INTO tasks (id, workspace_id, title, owner, due, hours, status, risk, approval, approval_impact, priority, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    SAMPLE_COMPANY.tasks.forEach((t) => {
      insertTask.run(
        `DEMO-${t.id}`,
        DEMO_WORKSPACE_ID,
        t.title,
        t.owner,
        t.due,
        t.hours,
        t.status,
        t.risk,
        t.approval ? 1 : 0,
        t.approvalImpact,
        t.priority,
        now,
        now,
      );
    });

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function resetWorkspaceToSample(workspaceId: string = DEFAULT_WORKSPACE_ID): void {
  const now = new Date().toISOString();
  const isDemoWs = workspaceId === DEMO_WORKSPACE_ID;
  const companyLabel = isDemoWs ? `${SAMPLE_COMPANY.name} (Demo)` : SAMPLE_COMPANY.name;
  const idPrefix = isDemoWs ? 'DEMO-' : '';
  const memberPrefix = isDemoWs ? 'demo-' : '';

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `UPDATE workspaces
       SET company_name = ?, absent_member_name = ?, last_briefing_json = NULL, updated_at = ?
       WHERE id = ?`,
    ).run(companyLabel, 'Elena Vance', now, workspaceId);

    db.prepare('DELETE FROM team_members WHERE workspace_id = ?').run(workspaceId);
    db.prepare('DELETE FROM approval_decisions WHERE task_id IN (SELECT id FROM tasks WHERE workspace_id = ?)').run(
      workspaceId,
    );
    db.prepare('DELETE FROM tasks WHERE workspace_id = ?').run(workspaceId);

    const insertMember = db.prepare(
      `INSERT INTO team_members (id, workspace_id, name, role, department, capacity, email, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    SAMPLE_COMPANY.team.forEach((m, index) => {
      insertMember.run(
        `${memberPrefix}${m.id}`,
        workspaceId,
        m.name,
        m.role,
        m.department,
        m.capacity,
        m.email ?? null,
        index,
      );
    });

    const insertTask = db.prepare(
      `INSERT INTO tasks (id, workspace_id, title, owner, due, hours, status, risk, approval, approval_impact, priority, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    SAMPLE_COMPANY.tasks.forEach((t) => {
      insertTask.run(
        `${idPrefix}${t.id}`,
        workspaceId,
        t.title,
        t.owner,
        t.due,
        t.hours,
        t.status,
        t.risk,
        t.approval ? 1 : 0,
        t.approvalImpact,
        t.priority,
        now,
        now,
      );
    });

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  seedPhase1IfMissing(workspaceId, true);
  seedPhase2IfMissing(workspaceId, true);
}

export function seedPhase2IfMissing(workspaceId: string, forceReset: boolean = false): void {
  const existingWs = db.prepare('SELECT id FROM workspaces WHERE id = ?').get(workspaceId) as
    | { id: string }
    | undefined;
  if (!existingWs) return;

  if (!forceReset) {
    const row = db
      .prepare('SELECT COUNT(*) as total FROM task_dependencies WHERE workspace_id = ?')
      .get(workspaceId) as { total: number };
    if (Number(row?.total ?? 0) > 0) {
      return;
    }
  }

  const taskRows = db
    .prepare('SELECT id FROM tasks WHERE workspace_id = ?')
    .all(workspaceId) as Array<{ id: string }>;
  const existingTaskIds = new Set(taskRows.map((r) => r.id));

  const isDemoWs = workspaceId === DEMO_WORKSPACE_ID;
  const prefix = isDemoWs ? 'DEMO-' : '';
  const now = new Date().toISOString();

  const starterEdges = [
    {
      id: `${prefix}DEP-1`,
      pred: `${prefix}TSK-112`,
      succ: `${prefix}TSK-115`,
      notes: 'Zero-downtime Postgres failover drill cannot execute until Checkout v3 latency hotfix finishes.',
    },
    {
      id: `${prefix}DEP-2`,
      pred: `${prefix}TSK-104`,
      succ: `${prefix}TSK-121`,
      notes: 'EU Vendor DPA legal sign-off depends on SOC2 Type II audit exception remediation.',
    },
    {
      id: `${prefix}DEP-3`,
      pred: `${prefix}TSK-124`,
      succ: `${prefix}TSK-126`,
      notes: 'SSO SAML migration rolls out after rate-limiter telemetry validation.',
    },
    {
      id: `${prefix}DEP-4`,
      pred: `${prefix}TSK-129`,
      succ: `${prefix}TSK-131`,
      notes: 'Onboarding checklist polish aligns with dark-mode token QA pass.',
    },
  ];

  db.exec('BEGIN IMMEDIATE;');
  try {
    if (forceReset) {
      db.prepare('DELETE FROM task_dependencies WHERE workspace_id = ?').run(workspaceId);
      db.prepare('DELETE FROM simulation_scenarios WHERE workspace_id = ?').run(workspaceId);
    }

    const insertDep = db.prepare(
      `INSERT OR IGNORE INTO task_dependencies (
        id, workspace_id, predecessor_task_id, successor_task_id, dependency_type,
        notes, created_by, created_by_role, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'finish_to_start', ?, 'system@vektor.local', 'system', ?, ?)`,
    );

    for (const edge of starterEdges) {
      if (existingTaskIds.has(edge.pred) && existingTaskIds.has(edge.succ)) {
        insertDep.run(edge.id, workspaceId, edge.pred, edge.succ, edge.notes, now, now);
      }
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function seedPhase1IfMissing(workspaceId: string, forceReset: boolean = false): void {
  const existingWs = db.prepare('SELECT id FROM workspaces WHERE id = ?').get(workspaceId) as
    | { id: string }
    | undefined;
  if (!existingWs) return;

  if (!forceReset) {
    const row = db
      .prepare('SELECT COUNT(*) as total FROM executive_decisions WHERE workspace_id = ?')
      .get(workspaceId) as { total: number };
    if (Number(row?.total ?? 0) > 0) {
      return;
    }
  }

  const members = db
    .prepare('SELECT id, name FROM team_members WHERE workspace_id = ? ORDER BY sort_order ASC')
    .all(workspaceId) as Array<{ id: string; name: string }>;

  const findMember = (targetName: string) =>
    members.find((m) => m.name.toLowerCase() === targetName.toLowerCase()) ?? members[0] ?? null;

  const sofia = findMember('Sofia Morales');
  const elena = findMember('Elena Vance');
  const david = findMember('David Kowalski');
  const hana = findMember('Hana Takahashi');
  const priya = findMember('Priya Nair');

  const isDemoWs = workspaceId === DEMO_WORKSPACE_ID;
  const prefix = isDemoWs ? 'DEMO-' : '';
  const nowMs = Date.now();
  const isoOffset = (hoursAgo: number) => new Date(nowMs - hoursAgo * 3600 * 1000).toISOString();

  const initialDecisions: Array<{
    id: string;
    title: string;
    description: string;
    category: DecisionCategory;
    proposedBy: string;
    owner: { id: string; name: string } | null;
    priority: DecisionPriority;
    deadline: string;
    status: DecisionStatus;
    supportingNotes: string;
    visibility: DecisionVisibility;
    hoursAgo: number;
    historyAction: string;
    prevStatus: DecisionStatus | null;
  }> = [
    {
      id: `${prefix}DEC-201`,
      title: 'Series A Bridge Reserve & AWS Commitment Renewal',
      description:
        'Lock 12-month AWS compute savings plan ($42k/yr impact) ahead of Q4 auto-renewal while preserving runway.',
      category: 'Financial',
      proposedBy: 'Sofia Morales',
      owner: sofia,
      priority: 'Critical',
      deadline: '2026-12-12',
      status: 'Under Review',
      supportingNotes: 'Saves 18% vs on-demand auto-renewal rate; finance benchmark attached.',
      visibility: 'executive',
      hoursAgo: 26,
      historyAction: 'submitted_for_review',
      prevStatus: 'Proposed',
    },
    {
      id: `${prefix}DEC-202`,
      title: 'SOC2 Type II Exception Remediation & Enterprise Sign-off',
      description:
        'Approve compensating access controls and customer SLA addendum to unblock $180k ARR enterprise close.',
      category: 'Legal',
      proposedBy: 'David Kowalski',
      owner: david,
      priority: 'High',
      deadline: '2026-12-10',
      status: 'Approved',
      supportingNotes: 'Security audit log verification completed; zero unresolved high-severity findings.',
      visibility: 'executive',
      hoursAgo: 18,
      historyAction: 'approved',
      prevStatus: 'Under Review',
    },
    {
      id: `${prefix}DEC-203`,
      title: 'Shift On-Call Coverage & Checkout Hotfix Rebalancing',
      description:
        'Reallocate non-critical frontend polish sprints so Checkout v3 latency hotfix and Postgres drill stay staffed.',
      category: 'Operational',
      proposedBy: 'Hana Takahashi',
      owner: hana,
      priority: 'High',
      deadline: '2026-12-09',
      status: 'Proposed',
      supportingNotes: 'Elena Vance is at 105% capacity; Marcus Chen and Liam O\'Connor have 24h combined bandwidth.',
      visibility: 'operational',
      hoursAgo: 6,
      historyAction: 'created',
      prevStatus: null,
    },
    {
      id: `${prefix}DEC-204`,
      title: 'Staff ML Engineer Compensation Band Approval',
      description:
        'Authorize $215k base + equity package for final-round Staff ML candidate before Friday offer expiry.',
      category: 'Personnel',
      proposedBy: 'Elena Vance',
      owner: elena,
      priority: 'High',
      deadline: '2026-12-08',
      status: 'Proposed',
      supportingNotes: 'Matches approved Q4 engineering hiring plan headcount #14.',
      visibility: 'operational',
      hoursAgo: 4,
      historyAction: 'created',
      prevStatus: null,
    },
    {
      id: `${prefix}DEC-205`,
      title: 'Self-Serve Enterprise SSO Onboarding Phase 1',
      description:
        'Standardize SAML metadata validation checklist across Product and Security teams prior to EU launch.',
      category: 'Product',
      proposedBy: 'Priya Nair',
      owner: priya,
      priority: 'Medium',
      deadline: '2026-12-18',
      status: 'Completed',
      supportingNotes: 'Runbook validated by Security Lead and rolled into customer onboarding workflow.',
      visibility: 'operational',
      hoursAgo: 30,
      historyAction: 'completed',
      prevStatus: 'Approved',
    },
  ];

  db.exec('BEGIN IMMEDIATE;');
  try {
    if (forceReset) {
      db.prepare('DELETE FROM decision_history WHERE workspace_id = ?').run(workspaceId);
      db.prepare('DELETE FROM executive_decisions WHERE workspace_id = ?').run(workspaceId);
      db.prepare('DELETE FROM activity_events WHERE workspace_id = ?').run(workspaceId);
    }

    const insertDecision = db.prepare(
      `INSERT INTO executive_decisions (
        id, workspace_id, title, description, category, proposed_by,
        owner_member_id, owner_name, priority, deadline, status,
        supporting_notes, visibility, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertHistory = db.prepare(
      `INSERT INTO decision_history (
        id, workspace_id, decision_id, actor_user_id, actor_email, actor_name,
        actor_role, action, previous_status, new_status, note, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertActivity = db.prepare(
      `INSERT INTO activity_events (
        id, workspace_id, activity_type, category, description, actor_user_id,
        actor_name, actor_email, actor_role, related_member_name,
        related_task_id, related_decision_id, metadata_json, visibility, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    initialDecisions.forEach((d) => {
      const createdAt = isoOffset(d.hoursAgo + 2);
      const updatedAt = isoOffset(d.hoursAgo);
      const ownerId = d.owner?.id ?? null;
      const ownerName = d.owner?.name ?? 'Unassigned';
      const actorRole: UserRole = d.visibility === 'executive' ? 'ceo' : 'admin';

      insertDecision.run(
        d.id,
        workspaceId,
        d.title,
        d.description,
        d.category,
        d.proposedBy,
        ownerId,
        ownerName,
        d.priority,
        d.deadline,
        d.status,
        d.supportingNotes,
        d.visibility,
        createdAt,
        updatedAt,
      );

      insertHistory.run(
        crypto.randomUUID(),
        workspaceId,
        d.id,
        null,
        'system@vektor.local',
        d.proposedBy,
        actorRole,
        'created',
        null,
        'Proposed',
        'Initial decision proposal logged.',
        createdAt,
      );

      if (d.historyAction !== 'created') {
        insertHistory.run(
          crypto.randomUUID(),
          workspaceId,
          d.id,
          null,
          'system@vektor.local',
          actorRole === 'ceo' ? 'Alex Mercer' : 'Hana Takahashi',
          actorRole,
          d.historyAction,
          d.prevStatus,
          d.status,
          d.supportingNotes,
          updatedAt,
        );
      }

      insertActivity.run(
        crypto.randomUUID(),
        workspaceId,
        d.historyAction === 'created' ? 'decision.proposed' : `decision.${d.historyAction}`,
        'Decision',
        d.historyAction === 'created'
          ? `Proposed decision "${d.title}" assigned to ${ownerName}`
          : `Updated decision "${d.title}" to ${d.status}`,
        null,
        d.historyAction === 'created' ? d.proposedBy : actorRole === 'ceo' ? 'Alex Mercer' : 'Hana Takahashi',
        'system@vektor.local',
        actorRole,
        ownerName,
        null,
        d.id,
        JSON.stringify({ previousStatus: d.prevStatus, newStatus: d.status, title: d.title }),
        d.visibility,
        updatedAt,
      );
    });

    insertActivity.run(
      crypto.randomUUID(),
      workspaceId,
      'task.assigned',
      'Task',
      `Assigned Checkout v3 latency regression hotfix to ${elena?.name ?? 'Elena Vance'}`,
      null,
      'Hana Takahashi',
      'system@vektor.local',
      'admin',
      elena?.name ?? 'Elena Vance',
      `${prefix}TSK-112`,
      null,
      JSON.stringify({ taskTitle: 'Checkout v3 latency regression hotfix', owner: elena?.name ?? 'Elena Vance' }),
      'operational',
      isoOffset(8),
    );

    insertActivity.run(
      crypto.randomUUID(),
      workspaceId,
      'task.status_changed',
      'Task',
      'Flagged SOC2 Type II audit exception sign-off as overdue',
      null,
      'Alex Mercer',
      'system@vektor.local',
      'ceo',
      david?.name ?? 'David Kowalski',
      `${prefix}TSK-104`,
      null,
      JSON.stringify({ previousStatus: 'at-risk', newStatus: 'overdue' }),
      'executive',
      isoOffset(12),
    );

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export interface StoredDocumentRow {
  id: string;
  name: string;
  storedName: string;
  mimeType: string;
  sizeBytes: number;
  category: string;
  classification: DocumentClassification;
  tags: string[];
  textExcerpt: string;
  hasTextPreview: boolean;
  uploadedBy: string;
  uploadedAt: string;
}

export function getWorkspaceSnapshot(workspaceId: string = DEFAULT_WORKSPACE_ID): {
  companyName: string;
  absentMemberName: string;
  team: TeamMember[];
  tasks: TaskItem[];
  decisions: Record<string, ApprovalDecision>;
  lastBriefing: ExecutiveBriefing | null;
  updatedAt: string;
} {
  const ws = db
    .prepare('SELECT company_name, absent_member_name, last_briefing_json, updated_at FROM workspaces WHERE id = ?')
    .get(workspaceId) as
    | {
        company_name: string;
        absent_member_name: string;
        last_briefing_json: string | null;
        updated_at: string;
      }
    | undefined;

  const teamRows = db
    .prepare(
      'SELECT id, name, role, department, capacity, email FROM team_members WHERE workspace_id = ? ORDER BY sort_order ASC',
    )
    .all(workspaceId) as Array<{
    id: string;
    name: string;
    role: string;
    department: string;
    capacity: number;
    email: string | null;
  }>;

  const taskRows = db
    .prepare(
      'SELECT id, title, owner, due, hours, status, risk, approval, approval_impact, priority FROM tasks WHERE workspace_id = ? ORDER BY priority ASC, id ASC',
    )
    .all(workspaceId) as Array<{
    id: string;
    title: string;
    owner: string;
    due: string;
    hours: number;
    status: TaskItem['status'];
    risk: string;
    approval: number;
    approval_impact: string;
    priority: number;
  }>;

  const decRows = db
    .prepare(
      `SELECT d.task_id, d.state, d.note, d.decided_by, d.updated_at
       FROM approval_decisions d
       INNER JOIN tasks t ON t.id = d.task_id
       WHERE t.workspace_id = ?`,
    )
    .all(workspaceId) as Array<{
    task_id: string;
    state: ApprovalDecision['state'];
    note: string | null;
    decided_by: string | null;
    updated_at: string;
  }>;

  const decisions: Record<string, ApprovalDecision> = {};
  decRows.forEach((d) => {
    decisions[d.task_id] = {
      state: d.state,
      note: d.note ?? undefined,
      decidedBy: d.decided_by ?? undefined,
      updatedAt: d.updated_at,
    };
  });

  let lastBriefing: ExecutiveBriefing | null = null;
  if (ws?.last_briefing_json) {
    try {
      lastBriefing = JSON.parse(ws.last_briefing_json) as ExecutiveBriefing;
    } catch {
      lastBriefing = null;
    }
  }

  return {
    companyName: ws?.company_name ?? SAMPLE_COMPANY.name,
    absentMemberName: ws?.absent_member_name ?? '',
    team: teamRows.map((m) => ({
      id: m.id,
      name: m.name,
      role: m.role,
      department: m.department,
      capacity: m.capacity,
      email: m.email ?? undefined,
    })),
    tasks: taskRows.map((t) => ({
      id: t.id,
      title: t.title,
      owner: t.owner,
      due: t.due,
      hours: t.hours,
      status: t.status,
      risk: t.risk,
      approval: Boolean(t.approval),
      approvalImpact: t.approval_impact,
      priority: t.priority,
    })),
    decisions,
    lastBriefing,
    updatedAt: ws?.updated_at ?? new Date().toISOString(),
  };
}

export function upsertWorkspaceContent(params: {
  workspaceId?: string;
  companyName: string;
  absentMemberName: string;
  team: TeamMember[];
  tasks: TaskItem[];
  decisions?: Record<string, ApprovalDecision>;
  actorEmail: string;
  allowDecisionOverride: boolean;
}): void {
  const workspaceId = params.workspaceId ?? DEFAULT_WORKSPACE_ID;
  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      'UPDATE workspaces SET company_name = ?, absent_member_name = ?, updated_at = ? WHERE id = ?',
    ).run(params.companyName, params.absentMemberName, now, workspaceId);

    // Replace team roster safely
    db.prepare('DELETE FROM team_members WHERE workspace_id = ?').run(workspaceId);
    const insertMember = db.prepare(
      `INSERT INTO team_members (id, workspace_id, name, role, department, capacity, email, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    params.team.forEach((m, index) => {
      insertMember.run(
        workspaceId === DEMO_WORKSPACE_ID && !m.id.startsWith('demo-') ? `demo-${m.id}` : m.id,
        workspaceId,
        m.name,
        m.role,
        m.department,
        m.capacity,
        m.email ?? null,
        index,
      );
    });

    // Transactional diff-upsert for tasks so surviving task IDs retain foreign-key records
    const existingRows = db
      .prepare('SELECT id FROM tasks WHERE workspace_id = ?')
      .all(workspaceId) as Array<{ id: string }>;
    const existingIds = new Set(existingRows.map((r) => r.id));

    const normalizeTaskId = (id: string) =>
      workspaceId === DEMO_WORKSPACE_ID && !id.startsWith('DEMO-') ? `DEMO-${id}` : id;

    const normalizedTasks = params.tasks.map((t) => ({
      ...t,
      id: normalizeTaskId(t.id),
    }));
    const incomingIds = new Set(normalizedTasks.map((t) => t.id));

    const deleteTask = db.prepare('DELETE FROM tasks WHERE id = ? AND workspace_id = ?');
    existingIds.forEach((id) => {
      if (!incomingIds.has(id)) {
        deleteTask.run(id, workspaceId);
      }
    });

    const upsertTask = db.prepare(
      `INSERT INTO tasks (id, workspace_id, title, owner, due, hours, status, risk, approval, approval_impact, priority, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         owner = excluded.owner,
         due = excluded.due,
         hours = excluded.hours,
         status = excluded.status,
         risk = excluded.risk,
         approval = excluded.approval,
         approval_impact = excluded.approval_impact,
         priority = excluded.priority,
         updated_at = excluded.updated_at`,
    );

    normalizedTasks.forEach((t, index) => {
      upsertTask.run(
        t.id,
        workspaceId,
        t.title,
        t.owner,
        t.due,
        t.hours,
        t.status,
        t.risk,
        t.approval ? 1 : 0,
        t.approvalImpact,
        Number(t.priority) || index + 1,
        now,
        now,
      );
    });

    if (params.allowDecisionOverride && params.decisions) {
      db.prepare(
        'DELETE FROM approval_decisions WHERE task_id IN (SELECT id FROM tasks WHERE workspace_id = ?)',
      ).run(workspaceId);

      const insertDec = db.prepare(
        `INSERT INTO approval_decisions (task_id, state, note, decided_by, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
      );
      Object.entries(params.decisions).forEach(([rawTaskId, dec]) => {
        const taskId = normalizeTaskId(rawTaskId);
        if (!incomingIds.has(taskId) || dec.state === 'pending') return;
        insertDec.run(
          taskId,
          dec.state,
          dec.note ?? null,
          dec.decidedBy || params.actorEmail,
          dec.updatedAt || now,
        );
      });
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function listDocuments(workspaceId: string = DEFAULT_WORKSPACE_ID): StoredDocumentRow[] {
  const rows = db
    .prepare(
      `SELECT id, name, stored_name, mime_type, size_bytes, category, classification, tags_json, text_excerpt, has_text_preview, uploaded_by, uploaded_at
       FROM documents
       WHERE workspace_id = ?
       ORDER BY uploaded_at DESC`,
    )
    .all(workspaceId) as Array<{
    id: string;
    name: string;
    stored_name: string;
    mime_type: string;
    size_bytes: number;
    category: string;
    classification: DocumentClassification;
    tags_json: string;
    text_excerpt: string;
    has_text_preview: number;
    uploaded_by: string;
    uploaded_at: string;
  }>;

  return rows.map((r) => {
    let tags: string[] = [];
    try {
      tags = JSON.parse(r.tags_json) as string[];
    } catch {
      tags = [];
    }
    return {
      id: r.id,
      name: r.name,
      storedName: r.stored_name,
      mimeType: r.mime_type,
      sizeBytes: r.size_bytes,
      category: r.category,
      classification: r.classification,
      tags,
      textExcerpt: r.text_excerpt,
      hasTextPreview: Boolean(r.has_text_preview),
      uploadedBy: r.uploaded_by,
      uploadedAt: r.uploaded_at,
    };
  });
}

export function toPublicDocument(doc: StoredDocumentRow): BriefingDocument {
  return {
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
  };
}

export function writeAuditLog(params: {
  workspaceId?: string;
  actorUserId?: string | null;
  actorEmail?: string | null;
  actorRole?: UserRole | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  statusCode: number;
  detail?: Record<string, unknown>;
}): void {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO audit_logs (id, workspace_id, actor_user_id, actor_email, actor_role, action, resource_type, resource_id, status_code, detail_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    params.workspaceId ?? DEFAULT_WORKSPACE_ID,
    params.actorUserId ?? null,
    params.actorEmail ?? null,
    params.actorRole ?? null,
    params.action,
    params.resourceType,
    params.resourceId ?? null,
    params.statusCode,
    JSON.stringify(params.detail ?? {}),
    now,
  );
}

export function recordActivityEvent(params: {
  workspaceId: string;
  activityType: string;
  category: ActivityCategory;
  description: string;
  actorUserId?: string | null;
  actorName: string;
  actorEmail: string;
  actorRole: UserRole | 'system';
  relatedMemberName?: string | null;
  relatedTaskId?: string | null;
  relatedDecisionId?: string | null;
  metadata?: Record<string, unknown>;
  visibility?: DecisionVisibility;
  createdAt?: string;
}): ActivityEvent {
  const id = crypto.randomUUID();
  const createdAt = params.createdAt ?? new Date().toISOString();
  const visibility: DecisionVisibility = params.visibility ?? 'operational';
  const metadata = params.metadata ?? {};

  db.prepare(
    `INSERT INTO activity_events (
      id, workspace_id, activity_type, category, description,
      actor_user_id, actor_name, actor_email, actor_role,
      related_member_name, related_task_id, related_decision_id,
      metadata_json, visibility, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    params.workspaceId,
    params.activityType,
    params.category,
    params.description.slice(0, 500),
    params.actorUserId ?? null,
    params.actorName.slice(0, 120),
    params.actorEmail.slice(0, 160),
    params.actorRole,
    params.relatedMemberName ? params.relatedMemberName.slice(0, 120) : null,
    params.relatedTaskId ? params.relatedTaskId.slice(0, 80) : null,
    params.relatedDecisionId ? params.relatedDecisionId.slice(0, 80) : null,
    JSON.stringify(metadata),
    visibility,
    createdAt,
  );

  return {
    id,
    activityType: params.activityType,
    category: params.category,
    description: params.description,
    actorName: params.actorName,
    actorEmail: params.actorEmail,
    actorRole: params.actorRole,
    relatedMemberName: params.relatedMemberName ?? null,
    relatedTaskId: params.relatedTaskId ?? null,
    relatedDecisionId: params.relatedDecisionId ?? null,
    metadata,
    visibility,
    createdAt,
  };
}

export function mapDecisionRow(row: {
  id: string;
  title: string;
  description: string;
  category: DecisionCategory;
  proposed_by: string;
  owner_member_id: string | null;
  owner_name: string;
  priority: DecisionPriority;
  deadline: string;
  status: DecisionStatus;
  supporting_notes: string;
  visibility: DecisionVisibility;
  created_at: string;
  updated_at: string;
}): ExecutiveDecision {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    category: row.category,
    proposedBy: row.proposed_by,
    ownerMemberId: row.owner_member_id,
    ownerName: row.owner_name,
    priority: row.priority,
    deadline: row.deadline,
    status: row.status,
    supportingNotes: row.supporting_notes,
    visibility: row.visibility,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapDecisionHistoryRow(row: {
  id: string;
  decision_id: string;
  actor_email: string;
  actor_name: string;
  actor_role: UserRole | 'system';
  action: string;
  previous_status: DecisionStatus | null;
  new_status: DecisionStatus;
  note: string;
  created_at: string;
}): DecisionHistoryEntry {
  return {
    id: row.id,
    decisionId: row.decision_id,
    actorEmail: row.actor_email,
    actorName: row.actor_name,
    actorRole: row.actor_role,
    action: row.action,
    previousStatus: row.previous_status,
    newStatus: row.new_status,
    note: row.note,
    createdAt: row.created_at,
  };
}
