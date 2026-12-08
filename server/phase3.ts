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
  AiConversation,
  AiMessage,
  ExtractedMeetingAction,
  ExtractedMeetingDecision,
  MeetingRecord,
  MeetingReviewStatus,
  UserRole,
} from '../src/types/brief.ts';
import {
  computeWorkloadReport,
  normalizeOwnerName,
} from '../src/utils/briefLogic.ts';
import { analyzeDependencyGraph } from '../src/utils/phase2Logic.ts';

const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_GROQ_MODEL = 'llama-3.3-70b-versatile';

async function resolveGroqModel(apiKey: string): Promise<string> {
  try {
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (res.ok) {
      const data = (await res.json()) as { data?: Array<{ id?: string }> };
      const ids = (data?.data ?? []).map((m) => m.id).filter(Boolean) as string[];
      if (ids.includes(DEFAULT_GROQ_MODEL)) return DEFAULT_GROQ_MODEL;
      const lru = ids.find((id) => id.includes('llama-3.3') || id.includes('llama-3.1'));
      if (lru) return lru;
      if (ids.length > 0) return ids[0];
    }
  } catch {
    // Fall back to default
  }
  return DEFAULT_GROQ_MODEL;
}

function mapAiMessageRow(row: {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  cited_task_ids_json: string;
  created_at: string;
}): AiMessage {
  let citedTaskIds: string[] = [];
  try {
    citedTaskIds = JSON.parse(row.cited_task_ids_json) as string[];
  } catch {
    citedTaskIds = [];
  }
  return {
    id: row.id,
    conversationId: row.conversation_id,
    role: row.role,
    content: row.content,
    citedTaskIds,
    createdAt: row.created_at,
  };
}

function mapMeetingRow(row: {
  id: string;
  title: string;
  meeting_date: string;
  description: string;
  transcript_or_notes: string;
  summary: string;
  key_points_json: string;
  risks_json: string;
  unresolved_questions_json: string;
  review_status: MeetingReviewStatus;
  created_by_email: string;
  created_at: string;
  updated_at: string;
}): Omit<MeetingRecord, 'participants' | 'extractedActions' | 'extractedDecisions'> {
  let keyPoints: string[] = [];
  let risks: string[] = [];
  let unresolvedQuestions: string[] = [];
  try {
    keyPoints = JSON.parse(row.key_points_json) as string[];
  } catch {
    keyPoints = [];
  }
  try {
    risks = JSON.parse(row.risks_json) as string[];
  } catch {
    risks = [];
  }
  try {
    unresolvedQuestions = JSON.parse(row.unresolved_questions_json) as string[];
  } catch {
    unresolvedQuestions = [];
  }
  return {
    id: row.id,
    title: row.title,
    meetingDate: row.meeting_date,
    description: row.description,
    transcriptOrNotes: row.transcript_or_notes,
    summary: row.summary,
    keyPoints,
    risks,
    unresolvedQuestions,
    reviewStatus: row.review_status,
    createdByEmail: row.created_by_email,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function registerPhase3Routes(app: Express): void {
  // =========================================================================
  // MODULE 1: ASK YOUR WORKSPACE AI ENDPOINTS
  // =========================================================================

  app.get('/api/ai/conversations', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const userId = req.user!.id;

    const rows = db
      .prepare(
        `SELECT id, title, created_at, updated_at
         FROM ai_conversations
         WHERE workspace_id = ? AND user_id = ?
         ORDER BY updated_at DESC
         LIMIT 50`,
      )
      .all(workspaceId, userId) as Array<{
      id: string;
      title: string;
      created_at: string;
      updated_at: string;
    }>;

    const conversations = rows.map((r) => {
      const msgRows = db
        .prepare(
          `SELECT id, conversation_id, role, content, cited_task_ids_json, created_at
           FROM ai_messages
           WHERE conversation_id = ?
           ORDER BY created_at ASC`,
        )
        .all(r.id) as Array<Parameters<typeof mapAiMessageRow>[0]>;

      return {
        id: r.id,
        title: r.title,
        messages: msgRows.map(mapAiMessageRow),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      } satisfies AiConversation;
    });

    res.json({ conversations });
  });

  app.post('/api/ai/conversations', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const userId = req.user!.id;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const title =
      typeof body.title === 'string' && body.title.trim()
        ? body.title.trim().slice(0, 140)
        : 'Executive Workspace Consultation';

    const idPrefix = workspaceId === DEMO_WORKSPACE_ID ? 'DEMO-' : '';
    const conversationId = `${idPrefix}CONV-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO ai_conversations (id, workspace_id, user_id, title, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(conversationId, workspaceId, userId, title, now, now);

    res.status(201).json({
      conversation: {
        id: conversationId,
        title,
        messages: [],
        createdAt: now,
        updatedAt: now,
      } satisfies AiConversation,
    });
  });

  app.get('/api/ai/conversations/:id/messages', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const conversationId = String(req.params.id);
    const userId = req.user!.id;

    const conv = db
      .prepare('SELECT id, user_id FROM ai_conversations WHERE id = ? AND workspace_id = ?')
      .get(conversationId, workspaceId) as { id: string; user_id: string } | undefined;

    if (!conv || conv.user_id !== userId) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }

    const rows = db
      .prepare(
        `SELECT id, conversation_id, role, content, cited_task_ids_json, created_at
         FROM ai_messages
         WHERE conversation_id = ?
         ORDER BY created_at ASC`,
      )
      .all(conversationId) as Array<Parameters<typeof mapAiMessageRow>[0]>;

    res.json({ messages: rows.map(mapAiMessageRow) });
  });

  app.post('/api/ai/conversations/:id/messages', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const userId = req.user!.id;
    const role = req.user!.role;
    const conversationId = String(req.params.id);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const content = typeof body.content === 'string' ? body.content.trim() : '';

    if (!content || content.length < 2) {
      res.status(400).json({ error: 'Message content is required.' });
      return;
    }

    const conv = db
      .prepare('SELECT id, user_id, title FROM ai_conversations WHERE id = ? AND workspace_id = ?')
      .get(conversationId, workspaceId) as { id: string; user_id: string; title: string } | undefined;

    if (!conv || conv.user_id !== userId) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }

    const apiKey = process.env.GROQ_API_KEY?.trim();
    if (!apiKey) {
      res.status(503).json({
        error: 'GROQ_API_KEY is not configured. Add it in Settings > Secrets to use Workspace AI.',
      });
      return;
    }

    const snapshot = getWorkspaceSnapshot(workspaceId);
    const allDeps = db
      .prepare(
        `SELECT id, predecessor_task_id, successor_task_id, dependency_type, notes,
                created_by, created_by_role, created_at, updated_at
         FROM task_dependencies
         WHERE workspace_id = ?`,
      )
      .all(workspaceId) as Array<{
      id: string;
      predecessor_task_id: string;
      successor_task_id: string;
      dependency_type: 'finish_to_start';
      notes: string;
      created_by: string;
      created_by_role: UserRole | 'system';
      created_at: string;
      updated_at: string;
    }>;

    // RBAC filtering for AI context
    const visibleTasks =
      role === 'ceo' ? snapshot.tasks : snapshot.tasks.filter((t) => !t.approval);
    const workloadReport = computeWorkloadReport(snapshot.team, visibleTasks, snapshot.decisions);
    const mappedDeps: import('../src/types/brief').TaskDependency[] = allDeps.map((d) => ({
      id: d.id,
      predecessorTaskId: d.predecessor_task_id,
      successorTaskId: d.successor_task_id,
      dependencyType: d.dependency_type,
      notes: d.notes,
      createdBy: d.created_by,
      createdByRole: d.created_by_role,
      createdAt: d.created_at,
      updatedAt: d.updated_at,
    }));
    const depAnalysis = analyzeDependencyGraph(visibleTasks, mappedDeps, snapshot.decisions);

    const contextPayload = {
      companyName: snapshot.companyName,
      role: role.toUpperCase(),
      absentMemberName: snapshot.absentMemberName || null,
      averageUtilizationPercent: workloadReport.averageUtilization,
      teamWorkloads: workloadReport.workloads.map((w) => ({
        name: w.name,
        role: w.role,
        department: w.department,
        activeTasks: w.activeTasks,
        assignedHours: w.assignedHours,
        capacity: w.capacity,
        utilizationPercent: w.utilization,
        overdueCount: w.overdueCount,
      })),
      unassignedTasks: workloadReport.unassigned.tasks.map((t) => ({
        id: t.id,
        title: t.title,
        due: t.due,
        hours: t.hours,
        status: t.status,
      })),
      tasks: visibleTasks.map((t) => ({
        id: t.id,
        title: t.title,
        owner: t.owner,
        due: t.due,
        hours: t.hours,
        status: t.status,
        risk: t.risk,
        approval: t.approval,
        priority: t.priority,
        isBlocked: depAnalysis.taskStates[t.id]?.isBlocked ?? false,
      })),
      projectRisks: role === 'ceo' ? depAnalysis.risks : depAnalysis.risks.filter((r) => !r.title.includes('TSK-104')),
      executiveDecisions: role === 'ceo' ? snapshot.decisions : {},
      recentActivity: db
        .prepare(
          `SELECT activity_type, description, actor_name, created_at
           FROM activity_events
           WHERE workspace_id = ? AND (visibility = 'operational' OR ? = 'ceo')
           ORDER BY created_at DESC
           LIMIT 15`,
        )
        .all(workspaceId, role) as Array<Record<string, unknown>>,
    };

    // Load conversation history messages
    const pastRows = db
      .prepare(
        `SELECT role, content FROM ai_messages WHERE conversation_id = ? ORDER BY created_at ASC`,
      )
      .all(conversationId) as Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;

    const groqMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      {
        role: 'system',
        content:
          'You are Ask Your Workspace AI, an executive assistant for the CEO Command Centre. Answer the user strictly using the provided workspace JSON snapshot. Never fabricate employee statistics, tasks, decisions, or deadlines. Cite relevant task IDs (e.g. TSK-112) when referring to tasks. Provide direct, structured, bulleted answers and highlight urgent matters.',
      },
      {
        role: 'user',
        content: `Live Workspace JSON Snapshot:\n${JSON.stringify(contextPayload, null, 2)}`,
      },
    ];

    for (const p of pastRows) {
      groqMessages.push({ role: p.role, content: p.content });
    }
    groqMessages.push({ role: 'user', content });

    (async () => {
      try {
        const selectedModel = await resolveGroqModel(apiKey);
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 25000);

        let groqResp: globalThis.Response;
        try {
          groqResp = await fetch(GROQ_CHAT_URL, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model: selectedModel,
              temperature: 0.2,
              messages: groqMessages,
            }),
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timeout);
        }

        if (!groqResp.ok) {
          res.status(502).json({ error: `Groq AI request failed (HTTP ${groqResp.status}).` });
          return;
        }

        const completion = (await groqResp.json()) as {
          choices?: Array<{ message?: { content?: string | null } }>;
        };
        const assistantText = (completion.choices?.[0]?.message?.content ?? '').trim() || 'No response generated.';

        // Extract cited task IDs matching TSK-###
        const citedMatches = assistantText.match(/TSK-\d+/g) || [];
        const citedTaskIds = Array.from(new Set(citedMatches));

        const now = new Date().toISOString();
        const userMsgId = crypto.randomUUID();
        const asstMsgId = crypto.randomUUID();

        db.exec('BEGIN IMMEDIATE;');
        try {
          db.prepare(
            `INSERT INTO ai_messages (id, conversation_id, workspace_id, role, content, cited_task_ids_json, created_at)
             VALUES (?, ?, ?, 'user', ?, '[]', ?)`,
          ).run(userMsgId, conversationId, workspaceId, content, now);

          db.prepare(
            `INSERT INTO ai_messages (id, conversation_id, workspace_id, role, content, cited_task_ids_json, created_at)
             VALUES (?, ?, ?, 'assistant', ?, ?, ?)`,
          ).run(asstMsgId, conversationId, workspaceId, assistantText, JSON.stringify(citedTaskIds), now);

          db.prepare('UPDATE ai_conversations SET updated_at = ? WHERE id = ?').run(now, conversationId);

          if (conv.title === 'Executive Workspace Consultation' && content.length > 3) {
            const shortTitle = content.length > 35 ? `${content.slice(0, 35)}...` : content;
            db.prepare('UPDATE ai_conversations SET title = ? WHERE id = ?').run(shortTitle, conversationId);
          }

          db.exec('COMMIT;');
        } catch (dbErr) {
          db.exec('ROLLBACK;');
          throw dbErr;
        }

        res.status(201).json({
          userMessage: {
            id: userMsgId,
            conversationId,
            role: 'user',
            content,
            citedTaskIds: [],
            createdAt: now,
          } satisfies AiMessage,
          assistantMessage: {
            id: asstMsgId,
            conversationId,
            role: 'assistant',
            content: assistantText,
            citedTaskIds,
            createdAt: now,
          } satisfies AiMessage,
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to generate AI response.',
        });
      }
    })().catch((err) => console.error('Background AI request error:', err));
  });

  // =========================================================================
  // MODULE 2: SMART MEETING INTELLIGENCE ENDPOINTS
  // =========================================================================

  app.get('/api/meetings', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);

    const rows = db
      .prepare(
        `SELECT id, title, meeting_date, description, transcript_or_notes, summary,
                key_points_json, risks_json, unresolved_questions_json, review_status,
                created_by_email, created_at, updated_at
         FROM meetings
         WHERE workspace_id = ?
         ORDER BY meeting_date DESC, created_at DESC`,
      )
      .all(workspaceId) as Array<Parameters<typeof mapMeetingRow>[0]>;

    const meetings: MeetingRecord[] = rows.map((r) => {
      const base = mapMeetingRow(r);
      const partRows = db
        .prepare('SELECT member_name FROM meeting_participants WHERE meeting_id = ?')
        .all(r.id) as Array<{ member_name: string }>;
      const actRows = db
        .prepare(
          `SELECT id, meeting_id, title, suggested_owner, suggested_due, hours, priority, status, created_task_id
           FROM meeting_extracted_actions WHERE meeting_id = ?`,
        )
        .all(r.id) as Array<Parameters<typeof mapActionRow>[0] | any>;
      const decRows = db
        .prepare(
          `SELECT id, meeting_id, title, description, category, priority, status, created_decision_id
           FROM meeting_extracted_decisions WHERE meeting_id = ?`,
        )
        .all(r.id) as Array<Parameters<typeof mapDecisionRow>[0] | any>;

      return {
        ...base,
        participants: partRows.map((p) => p.member_name),
        extractedActions: actRows.map((ar) => ({
          id: ar.id,
          meetingId: ar.meeting_id,
          title: ar.title,
          suggestedOwner: ar.suggested_owner,
          suggestedDue: ar.suggested_due,
          hours: ar.hours,
          priority: ar.priority,
          status: ar.status,
          createdTaskId: ar.created_task_id,
        })),
        extractedDecisions: decRows.map((dr) => ({
          id: dr.id,
          meetingId: dr.meeting_id,
          title: dr.title,
          description: dr.description,
          category: dr.category,
          priority: dr.priority,
          status: dr.status,
          createdDecisionId: dr.created_decision_id,
        })),
      };
    });

    res.json({ meetings });
  });

  app.post('/api/meetings/analyze', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const body = (req.body ?? {}) as Record<string, unknown>;

    const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 160) : 'Executive Sync';
    const meetingDate = typeof body.meetingDate === 'string' && body.meetingDate.trim() ? body.meetingDate.trim() : new Date().toISOString().slice(0, 10);
    const description = typeof body.description === 'string' ? body.description.trim().slice(0, 300) : '';
    const transcript = typeof body.transcript === 'string' ? body.transcript.trim() : '';
    const participantNames = Array.isArray(body.participantNames)
      ? body.participantNames.map((v) => String(v).trim()).filter(Boolean)
      : [];

    if (!transcript || transcript.length < 10) {
      res.status(400).json({ error: 'Meeting transcript or notes must be at least 10 characters.' });
      return;
    }

    const apiKey = process.env.GROQ_API_KEY?.trim();
    if (!apiKey) {
      res.status(503).json({
        error: 'GROQ_API_KEY is not configured. Add it in Settings > Secrets to analyze meetings.',
      });
      return;
    }

    const snapshot = getWorkspaceSnapshot(workspaceId);
    const teamRosterNames = snapshot.team.map((m) => m.name);

    (async () => {
      try {
        const selectedModel = await resolveGroqModel(apiKey);
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 30000);

        let groqResp: globalThis.Response;
        try {
          groqResp = await fetch(GROQ_CHAT_URL, {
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
                    'You are an expert meeting intelligence analyst. Analyze the provided meeting transcript and extract structured JSON matching this exact schema: {"summary": string, "keyPoints": [string], "risks": [string], "unresolvedQuestions": [string], "extractedActions": [{"title": string, "suggestedOwner": string, "suggestedDue": string, "hours": number, "priority": number}], "extractedDecisions": [{"title": string, "description": string, "category": "Strategic" | "Financial" | "Operational" | "Personnel" | "Product" | "Legal", "priority": "Low" | "Medium" | "High" | "Critical"}]}. If an owner is uncertain, use team members from the provided roster or "Unassigned". If deadline is uncertain, use "Dec 18".',
                },
                {
                  role: 'user',
                  content: `Available Team Roster: ${JSON.stringify(teamRosterNames)}\n\nMeeting Title: ${title}\nMeeting Date: ${meetingDate}\nTranscript / Notes:\n${transcript}`,
                },
              ],
            }),
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timeout);
        }

        if (!groqResp.ok) {
          res.status(502).json({ error: `Groq meeting analysis failed (HTTP ${groqResp.status}).` });
          return;
        }

        const completion = (await groqResp.json()) as {
          choices?: Array<{ message?: { content?: string | null } }>;
        };
        const rawText = (completion.choices?.[0]?.message?.content ?? '').trim();
        if (!rawText) {
          res.status(502).json({ error: 'Groq returned empty analysis.' });
          return;
        }

        const parsed = JSON.parse(rawText) as {
          summary?: string;
          keyPoints?: string[];
          risks?: string[];
          unresolvedQuestions?: string[];
          extractedActions?: Array<{
            title?: string;
            suggestedOwner?: string;
            suggestedDue?: string;
            hours?: number;
            priority?: number;
          }>;
          extractedDecisions?: Array<{
            title?: string;
            description?: string;
            category?: string;
            priority?: string;
          }>;
        };

        const idPrefix = workspaceId === DEMO_WORKSPACE_ID ? 'DEMO-' : '';
        const meetingId = `${idPrefix}MTG-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
        const now = new Date().toISOString();

        db.exec('BEGIN IMMEDIATE;');
        try {
          db.prepare(
            `INSERT INTO meetings (
              id, workspace_id, title, meeting_date, description, transcript_or_notes,
              summary, key_points_json, risks_json, unresolved_questions_json, review_status,
              created_by_email, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
          ).run(
            meetingId,
            workspaceId,
            title,
            meetingDate,
            description,
            transcript,
            parsed.summary || 'Meeting analysis generated successfully.',
            JSON.stringify(parsed.keyPoints || []),
            JSON.stringify(parsed.risks || []),
            JSON.stringify(parsed.unresolvedQuestions || []),
            req.user!.email,
            now,
            now,
          );

          const insertPart = db.prepare(
            `INSERT INTO meeting_participants (id, meeting_id, member_name) VALUES (?, ?, ?)`,
          );
          for (const name of participantNames) {
            insertPart.run(crypto.randomUUID(), meetingId, name);
          }

          const insertAct = db.prepare(
            `INSERT INTO meeting_extracted_actions (id, meeting_id, title, suggested_owner, suggested_due, hours, priority, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`,
          );
          const actions = Array.isArray(parsed.extractedActions) ? parsed.extractedActions : [];
          const savedActions: ExtractedMeetingAction[] = [];
          for (const act of actions) {
            const actId = `ACT-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
            const tTitle = act.title || 'Action Item';
            const owner = act.suggestedOwner || 'Unassigned';
            const due = act.suggestedDue || 'Dec 18';
            const hrs = Number(act.hours) || 8;
            const prio = Number(act.priority) || 3;
            insertAct.run(actId, meetingId, tTitle, owner, due, hrs, prio);
            savedActions.push({
              id: actId,
              meetingId,
              title: tTitle,
              suggestedOwner: owner,
              suggestedDue: due,
              hours: hrs,
              priority: prio,
              status: 'pending',
              createdTaskId: null,
            });
          }

          const insertDec = db.prepare(
            `INSERT INTO meeting_extracted_decisions (id, meeting_id, title, description, category, priority, status)
             VALUES (?, ?, ?, ?, ?, ?, 'pending')`,
          );
          const decisions = Array.isArray(parsed.extractedDecisions) ? parsed.extractedDecisions : [];
          const savedDecisions: ExtractedMeetingDecision[] = [];
          for (const dec of decisions) {
            const decId = `DEC-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
            const dTitle = dec.title || 'Decision Proposal';
            const dDesc = dec.description || '';
            const dCat = dec.category || 'Operational';
            const dPrio = dec.priority || 'Medium';
            insertDec.run(decId, meetingId, dTitle, dDesc, dCat, dPrio);
            savedDecisions.push({
              id: decId,
              meetingId,
              title: dTitle,
              description: dDesc,
              category: dCat,
              priority: dPrio,
              status: 'pending',
              createdDecisionId: null,
            });
          }

          recordActivityEvent({
            workspaceId,
            activityType: 'meeting.analyzed',
            category: 'Document',
            description: `Analyzed meeting transcript "${title}" (${savedActions.length} action items extracted)`,
            actorUserId: req.user!.id,
            actorName: req.user!.name,
            actorEmail: req.user!.email,
            actorRole: req.user!.role,
            metadata: { meetingId, title },
            visibility: 'operational',
            createdAt: now,
          });

          writeAuditLog({
            workspaceId,
            actorUserId: req.user!.id,
            actorEmail: req.user!.email,
            actorRole: req.user!.role,
            action: 'meeting.analyze',
            resourceType: 'meeting',
            resourceId: meetingId,
            statusCode: 201,
            detail: { title },
          });

          db.exec('COMMIT;');

          const record: MeetingRecord = {
            id: meetingId,
            title,
            meetingDate,
            description,
            transcriptOrNotes: transcript,
            summary: parsed.summary || '',
            keyPoints: parsed.keyPoints || [],
            risks: parsed.risks || [],
            unresolvedQuestions: parsed.unresolvedQuestions || [],
            participants: participantNames,
            reviewStatus: 'pending',
            extractedActions: savedActions,
            extractedDecisions: savedDecisions,
            createdByEmail: req.user!.email,
            createdAt: now,
            updatedAt: now,
          };

          res.status(201).json({ meeting: record });
        } catch (err) {
          db.exec('ROLLBACK;');
          throw err;
        }
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Meeting analysis failed.',
        });
      }
    })().catch((err) => console.error('Meeting analysis error:', err));
  });

  app.post('/api/meetings/:id/review', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const meetingId = String(req.params.id);
    const body = (req.body ?? {}) as Record<string, unknown>;

    const mtg = db
      .prepare('SELECT id, title FROM meetings WHERE id = ? AND workspace_id = ?')
      .get(meetingId, workspaceId) as { id: string; title: string } | undefined;

    if (!mtg) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }

    const actions = Array.isArray(body.actions) ? body.actions : [];
    const decisions = Array.isArray(body.decisions) ? body.decisions : [];
    const now = new Date().toISOString();
    const idPrefix = workspaceId === DEMO_WORKSPACE_ID ? 'DEMO-' : '';

    db.exec('BEGIN IMMEDIATE;');
    try {
      const updateActionStatus = db.prepare(
        `UPDATE meeting_extracted_actions SET status = ?, created_task_id = ? WHERE id = ? AND meeting_id = ?`,
      );
      const insertTask = db.prepare(
        `INSERT INTO tasks (id, workspace_id, title, owner, due, hours, status, risk, approval, approval_impact, priority, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', '', 0, '', ?, ?, ?)`,
      );

      for (const act of actions as Array<Record<string, unknown>>) {
        const actId = String(act.id || '');
        const status = act.status === 'accepted' || act.status === 'rejected' ? act.status : 'pending';
        if (!actId) continue;

        let createdTaskId: string | null = null;
        if (status === 'accepted') {
          const actRow = db
            .prepare('SELECT title, suggested_owner, suggested_due, hours, priority FROM meeting_extracted_actions WHERE id = ? AND meeting_id = ?')
            .get(actId, meetingId) as { title: string; suggested_owner: string; suggested_due: string; hours: number; priority: number } | undefined;

          if (actRow) {
            createdTaskId = `${idPrefix}TSK-${Date.now().toString(36).toUpperCase().slice(-5)}`;
            const owner = typeof act.assignedOwner === 'string' && act.assignedOwner.trim() ? act.assignedOwner.trim() : actRow.suggested_owner;
            const due = typeof act.due === 'string' && act.due.trim() ? act.due.trim() : actRow.suggested_due;
            const hours = Number(act.hours) || actRow.hours || 8;
            const priority = Number(act.priority) || actRow.priority || 3;

            insertTask.run(
              createdTaskId,
              workspaceId,
              actRow.title,
              owner,
              due,
              hours,
              priority,
              now,
              now,
            );

            recordActivityEvent({
              workspaceId,
              activityType: 'task.created',
              category: 'Task',
              description: `Created task "${actRow.title}" (${owner}, ${hours}h) from meeting "${mtg.title}"`,
              actorUserId: req.user!.id,
              actorName: req.user!.name,
              actorEmail: req.user!.email,
              actorRole: req.user!.role,
              relatedMemberName: owner !== 'Unassigned' ? owner : null,
              relatedTaskId: createdTaskId,
              metadata: { meetingId, taskId: createdTaskId },
              visibility: 'operational',
              createdAt: now,
            });
          }
        }
        updateActionStatus.run(status, createdTaskId, actId, meetingId);
      }

      const updateDecisionStatus = db.prepare(
        `UPDATE meeting_extracted_decisions SET status = ?, created_decision_id = ? WHERE id = ? AND meeting_id = ?`,
      );
      const insertExecDecision = db.prepare(
        `INSERT INTO executive_decisions (
           id, workspace_id, title, description, category, proposed_by, owner_name,
           priority, deadline, status, supporting_notes, visibility, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Proposed', ?, 'operational', ?, ?)`,
      );

      for (const dec of decisions as Array<Record<string, unknown>>) {
        const decId = String(dec.id || '');
        const status = dec.status === 'accepted' || dec.status === 'rejected' ? dec.status : 'pending';
        if (!decId) continue;

        let createdDecisionId: string | null = null;
        if (status === 'accepted') {
          const decRow = db
            .prepare('SELECT title, description, category, priority FROM meeting_extracted_decisions WHERE id = ? AND meeting_id = ?')
            .get(decId, meetingId) as { title: string; description: string; category: string; priority: string } | undefined;

          if (decRow) {
            createdDecisionId = `${idPrefix}DEC-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
            insertExecDecision.run(
              createdDecisionId,
              workspaceId,
              decRow.title,
              decRow.description || 'Extracted from meeting intelligence',
              decRow.category || 'Operational',
              req.user!.name,
              req.user!.name,
              decRow.priority || 'Medium',
              'Dec 20',
              `Proposed via meeting "${mtg.title}"`,
              now,
              now,
            );

            recordActivityEvent({
              workspaceId,
              activityType: 'decision.proposed',
              category: 'Decision',
              description: `Proposed executive decision "${decRow.title}" from meeting "${mtg.title}"`,
              actorUserId: req.user!.id,
              actorName: req.user!.name,
              actorEmail: req.user!.email,
              actorRole: req.user!.role,
              relatedDecisionId: createdDecisionId,
              metadata: { meetingId, decisionId: createdDecisionId },
              visibility: 'operational',
              createdAt: now,
            });
          }
        }
        updateDecisionStatus.run(status, createdDecisionId, decId, meetingId);
      }

      db.prepare(`UPDATE meetings SET review_status = 'applied', updated_at = ? WHERE id = ?`).run(now, meetingId);

      writeAuditLog({
        workspaceId,
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action: 'meeting.review',
        resourceType: 'meeting',
        resourceId: meetingId,
        statusCode: 200,
        detail: { actionsReviewed: actions.length, decisionsReviewed: decisions.length },
      });

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      console.error('Failed to review meeting:', err);
      res.status(500).json({ error: 'Unable to apply meeting review changes.' });
      return;
    }

    res.json({ reviewed: true });
  });

  app.delete('/api/meetings/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = getWorkspaceIdForUser(req.user!);
    const meetingId = String(req.params.id);

    const mtg = db
      .prepare('SELECT id FROM meetings WHERE id = ? AND workspace_id = ?')
      .get(meetingId, workspaceId) as { id: string } | undefined;

    if (!mtg) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }

    db.prepare('DELETE FROM meetings WHERE id = ? AND workspace_id = ?').run(meetingId, workspaceId);
    writeAuditLog({
      workspaceId,
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'meeting.delete',
      resourceType: 'meeting',
      resourceId: meetingId,
      statusCode: 200,
    });

    res.json({ deletedId: meetingId });
  });
}

function mapActionRow(r: any) {
  return r;
}
function mapDecisionRow(r: any) {
  return r;
}
