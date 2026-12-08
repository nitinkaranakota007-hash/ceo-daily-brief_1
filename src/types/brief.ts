export type TaskStatus = 'overdue' | 'at-risk' | 'pending' | 'on-track' | 'on-hold' | 'completed';

export type ApprovalDecisionState = 'pending' | 'approved' | 'held' | 'rejected';

export type UserRole = 'ceo' | 'admin';

export type DocumentClassification = 'public' | 'internal' | 'confidential' | 'restricted';

export type DecisionPriority = 'Low' | 'Medium' | 'High' | 'Critical';

export type DecisionStatus =
  | 'Proposed'
  | 'Under Review'
  | 'Approved'
  | 'Rejected'
  | 'On Hold'
  | 'Completed';

export type DecisionCategory =
  | 'Strategic'
  | 'Financial'
  | 'Operational'
  | 'Personnel'
  | 'Product'
  | 'Legal';

export type DecisionVisibility = 'operational' | 'executive';

export interface ExecutiveDecision {
  id: string;
  title: string;
  description: string;
  category: DecisionCategory;
  proposedBy: string;
  ownerMemberId: string | null;
  ownerName: string;
  priority: DecisionPriority;
  deadline: string;
  status: DecisionStatus;
  supportingNotes: string;
  visibility: DecisionVisibility;
  createdAt: string;
  updatedAt: string;
}

export interface DecisionHistoryEntry {
  id: string;
  decisionId: string;
  actorEmail: string;
  actorName: string;
  actorRole: UserRole | 'system';
  action: string;
  previousStatus: DecisionStatus | null;
  newStatus: DecisionStatus;
  note: string;
  createdAt: string;
}

export interface DecisionSummaryCounts {
  total: number;
  proposed: number;
  underReview: number;
  approved: number;
  rejected: number;
  onHold: number;
  completed: number;
}

export type ActivityCategory = 'Task' | 'Decision' | 'Team' | 'Document' | 'Administration';

export interface ActivityEvent {
  id: string;
  activityType: string;
  category: ActivityCategory;
  description: string;
  actorName: string;
  actorEmail: string;
  actorRole: UserRole | 'system';
  relatedMemberName: string | null;
  relatedTaskId: string | null;
  relatedDecisionId: string | null;
  metadata: Record<string, unknown>;
  visibility: DecisionVisibility;
  createdAt: string;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  active: boolean;
  isDemo?: boolean;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorUserId: string | null;
  actorEmail: string | null;
  actorRole: UserRole | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  statusCode: number;
  detail: Record<string, unknown>;
  createdAt: string;
}

export interface ApprovalDecision {
  state: ApprovalDecisionState;
  note?: string;
  decidedBy?: string;
  updatedAt: string;
}

export interface TeamMember {
  id: string;
  name: string;
  role: string;
  department: string;
  capacity: number;
  email?: string;
}

export interface TaskItem {
  id: string;
  title: string;
  owner: string;
  due: string;
  hours: number;
  status: TaskStatus;
  risk: string;
  approval: boolean;
  approvalImpact: string;
  priority: number;
}

export interface MemberWorkload extends TeamMember {
  activeTasks: number;
  assignedHours: number;
  overdueCount: number;
  utilization: number;
}

export interface UnassignedSummary {
  tasks: TaskItem[];
  activeTasks: number;
  assignedHours: number;
  overdueCount: number;
}

export interface WorkloadReport {
  workloads: MemberWorkload[];
  unassigned: UnassignedSummary;
  averageUtilization: number;
}

export interface TopActionItem {
  id: string;
  tag: string;
  title: string;
  meta: string;
  cta: string;
  type: 'approve' | 'focus' | 'coverage' | 'triage-unassigned';
  taskId?: string;
  memberName?: string;
}

export interface ReassignmentSuggestion {
  task: TaskItem;
  target: MemberWorkload;
  currentUtilization: number;
  projectedUtilization: number;
}

export interface BriefingDocument {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  category: string;
  classification: DocumentClassification;
  tags: string[];
  uploadedBy: string;
  uploadedAt: string;
  hasTextPreview: boolean;
}

export interface ExecutiveBriefingRisk {
  taskId: string;
  summary: string;
  severity: 'high' | 'medium' | 'low';
}

export interface ExecutiveBriefingRebalance {
  action: string;
  rationale: string;
}

export interface ExecutiveBriefing {
  generatedAt: string;
  snapshotHash: string;
  model: string;
  maxClassification?: DocumentClassification;
  headline: string;
  keyRisks: ExecutiveBriefingRisk[];
  rebalanceRecommendations: ExecutiveBriefingRebalance[];
  approvalPriorities: string;
  documentInsights: string;
  citedTaskIds: string[];
}

export interface WorkspaceState {
  companyName: string;
  team: TeamMember[];
  tasks: TaskItem[];
  absentMemberName: string;
  decisions: Record<string, ApprovalDecision>;
  documents: BriefingDocument[];
  lastBriefing: ExecutiveBriefing | null;
  updatedAt: string;
}

export interface FeedbackNotice {
  id: string;
  tone: 'info' | 'success' | 'error';
  message: string;
}
