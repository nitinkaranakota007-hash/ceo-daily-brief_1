import type { TaskItem, TaskStatus, TeamMember } from '../types/brief';

export const SAMPLE_COMPANY: {
  name: string;
  team: TeamMember[];
  tasks: TaskItem[];
} = {
  name: 'Vektor Systems',
  team: [
    { id: 'elena', name: 'Elena Vance', role: 'VP Engineering', department: 'Engineering', capacity: 40 },
    { id: 'marcus', name: 'Marcus Chen', role: 'Staff Backend', department: 'Engineering', capacity: 40 },
    { id: 'priya', name: 'Priya Nair', role: 'Product Lead', department: 'Product', capacity: 40 },
    { id: 'david', name: 'David Kowalski', role: 'Security Lead', department: 'Security', capacity: 40 },
    { id: 'sofia', name: 'Sofia Morales', role: 'Head of Finance', department: 'Finance', capacity: 40 },
    { id: 'liam', name: "Liam O'Connor", role: 'Frontend Eng', department: 'Engineering', capacity: 40 },
    { id: 'hana', name: 'Hana Takahashi', role: 'Ops Manager', department: 'Operations', capacity: 40 },
  ],
  tasks: [
    {
      id: 'TSK-104',
      title: 'SOC2 Type II audit exception sign-off',
      owner: 'David Kowalski',
      due: 'Dec 05',
      hours: 10,
      status: 'overdue',
      risk: '2d overdue · Blocks enterprise close',
      approval: true,
      approvalImpact: 'Enterprise deal ($180k ARR)',
      priority: 1,
    },
    {
      id: 'TSK-108',
      title: 'Q4 AWS reserved instance renewal',
      owner: 'Sofia Morales',
      due: 'Dec 06',
      hours: 8,
      status: 'overdue',
      risk: '1d overdue · Auto-renews at +18% rate',
      approval: true,
      approvalImpact: '$42,000/yr spend',
      priority: 2,
    },
    {
      id: 'TSK-112',
      title: 'Checkout v3 latency regression hotfix',
      owner: 'Elena Vance',
      due: 'Dec 07',
      hours: 16,
      status: 'at-risk',
      risk: 'Due today · Owner overloaded',
      approval: false,
      approvalImpact: '',
      priority: 3,
    },
    {
      id: 'TSK-115',
      title: 'Zero-downtime Postgres 16 failover drill',
      owner: 'Elena Vance',
      due: 'Dec 08',
      hours: 14,
      status: 'at-risk',
      risk: 'Depends on checkout hotfix',
      approval: false,
      approvalImpact: '',
      priority: 4,
    },
    {
      id: 'TSK-118',
      title: 'Approve Staff ML Engineer offer letter',
      owner: 'Elena Vance',
      due: 'Dec 07',
      hours: 4,
      status: 'pending',
      risk: 'Candidate deadline tomorrow',
      approval: true,
      approvalImpact: '$215k base + equity',
      priority: 5,
    },
    {
      id: 'TSK-119',
      title: 'Q1 Product roadmap deck for board',
      owner: 'Priya Nair',
      due: 'Dec 09',
      hours: 18,
      status: 'on-track',
      risk: '',
      approval: false,
      approvalImpact: '',
      priority: 6,
    },
    {
      id: 'TSK-121',
      title: 'Vendor DPA legal review (Northstar)',
      owner: 'Sofia Morales',
      due: 'Dec 08',
      hours: 6,
      status: 'pending',
      risk: 'Waiting CEO countersign',
      approval: true,
      approvalImpact: 'Required for EU launch',
      priority: 7,
    },
    {
      id: 'TSK-124',
      title: 'API rate-limiter telemetry dashboard',
      owner: 'Marcus Chen',
      due: 'Dec 10',
      hours: 14,
      status: 'on-track',
      risk: '',
      approval: false,
      approvalImpact: '',
      priority: 8,
    },
    {
      id: 'TSK-126',
      title: 'SSO SAML metadata migration',
      owner: 'Marcus Chen',
      due: 'Dec 11',
      hours: 10,
      status: 'on-track',
      risk: '',
      approval: false,
      approvalImpact: '',
      priority: 9,
    },
    {
      id: 'TSK-129',
      title: 'Design system dark-mode token QA',
      owner: "Liam O'Connor",
      due: 'Dec 10',
      hours: 12,
      status: 'on-track',
      risk: '',
      approval: false,
      approvalImpact: '',
      priority: 10,
    },
    {
      id: 'TSK-131',
      title: 'Onboarding checklist flow polish',
      owner: "Liam O'Connor",
      due: 'Dec 12',
      hours: 10,
      status: 'on-track',
      risk: '',
      approval: false,
      approvalImpact: '',
      priority: 11,
    },
    {
      id: 'TSK-133',
      title: 'Q4 office lease renewal review',
      owner: 'Hana Takahashi',
      due: 'Dec 14',
      hours: 14,
      status: 'on-track',
      risk: '',
      approval: false,
      approvalImpact: '',
      priority: 12,
    },
  ],
};

export const MAX_CSV_BYTES = 2 * 1024 * 1024;
export const MAX_CSV_ROWS = 500;

export function formatTodayLabel(date = new Date()): string {
  return date.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: '2-digit',
    year: 'numeric',
  });
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  result.push(current.trim());
  return result;
}

export interface ParsedCsvResult {
  headers: string[];
  rows: Record<string, string>[];
}

export function parseCSV(text: string): ParsedCsvResult {
  const lines = text
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return { headers: [], rows: [] };
  }

  const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const rows = lines.slice(1, MAX_CSV_ROWS + 1).map((line) => {
    const cols = parseCsvLine(line);
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => {
      obj[h] = cols[i] !== undefined ? cols[i] : '';
    });
    return obj;
  });

  return { headers, rows };
}

export function parseTeamCsv(text: string): { team: TeamMember[]; error?: string } {
  const { headers, rows } = parseCSV(text);
  if (headers.length === 0 || rows.length === 0) {
    return { team: [], error: 'CSV must include a header row and at least one team member row.' };
  }
  if (!headers.includes('name')) {
    return { team: [], error: 'Team CSV must include a "name" column.' };
  }

  const team = rows
    .filter((r) => Boolean(r.name?.trim()))
    .map((r, i) => ({
      id: r.id?.trim() || `member-${i + 1}`,
      name: r.name.trim(),
      role: r.role?.trim() || 'Team Member',
      department: r.department?.trim() || 'General',
      capacity: Math.max(1, Math.min(168, Number(r.capacity || r.capacity_hours) || 40)),
      email: r.email?.trim() || undefined,
    }));

  if (team.length === 0) {
    return { team: [], error: 'No valid team members with a non-empty name were found.' };
  }

  return { team };
}

function normalizeStatus(raw: string | undefined): TaskStatus {
  const normalized = (raw || 'on-track').trim().toLowerCase();
  if (normalized === 'overdue') return 'overdue';
  if (normalized === 'at-risk' || normalized === 'at risk') return 'at-risk';
  if (normalized === 'pending') return 'pending';
  if (normalized === 'on-hold' || normalized === 'on hold' || normalized === 'held') return 'on-hold';
  if (normalized === 'completed' || normalized === 'done') return 'completed';
  return 'on-track';
}

export function parseTasksCsv(text: string): { tasks: TaskItem[]; error?: string } {
  const { headers, rows } = parseCSV(text);
  if (headers.length === 0 || rows.length === 0) {
    return { tasks: [], error: 'CSV must include a header row and at least one task row.' };
  }
  if (!headers.includes('title') && !headers.includes('task')) {
    return { tasks: [], error: 'Tasks CSV must include a "title" or "task" column.' };
  }

  const tasks = rows
    .filter((r) => Boolean((r.title || r.task)?.trim()))
    .map((r, i) => ({
      id: r.id?.trim() || `TSK-${i + 1}`,
      title: (r.title || r.task).trim(),
      owner: r.owner?.trim() || 'Unassigned',
      due: r.due?.trim() || r.due_date?.trim() || 'Dec 10',
      hours: Math.max(0, Math.min(500, Number(r.hours) || 8)),
      status: normalizeStatus(r.status),
      risk: r.risk?.trim() || '',
      approval: ['true', '1', 'yes'].includes(
        String(r.approval || r.requires_approval || '').trim().toLowerCase(),
      ),
      approvalImpact: r.impact?.trim() || r.approval_impact?.trim() || '',
      priority: Number(r.priority) || i + 1,
    }));

  if (tasks.length === 0) {
    return { tasks: [], error: 'No valid tasks with a non-empty title were found.' };
  }

  return { tasks };
}

function csvCell(value: string | number | boolean): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function serializeTasksCsv(tasks: TaskItem[]): string {
  const headers = ['id', 'title', 'owner', 'due', 'hours', 'status', 'risk', 'approval', 'approval_impact', 'priority'];
  const lines = [
    headers.join(','),
    ...tasks.map((t) =>
      [
        t.id,
        t.title,
        t.owner,
        t.due,
        t.hours,
        t.status,
        t.risk,
        t.approval,
        t.approvalImpact,
        t.priority,
      ]
        .map(csvCell)
        .join(','),
    ),
  ];
  return lines.join('\n');
}

export function serializeTeamCsv(team: TeamMember[]): string {
  const headers = ['id', 'name', 'role', 'department', 'capacity', 'email'];
  const lines = [
    headers.join(','),
    ...team.map((m) =>
      [m.id, m.name, m.role, m.department, m.capacity, m.email ?? ''].map(csvCell).join(','),
    ),
  ];
  return lines.join('\n');
}
