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

export type DependencyType = 'finish_to_start';

export interface TaskDependency {
  id: string;
  predecessorTaskId: string;
  successorTaskId: string;
  dependencyType: DependencyType;
  notes: string;
  createdBy: string;
  createdByRole: UserRole | 'system';
  createdAt: string;
  updatedAt: string;
}

export interface TaskDependencyState {
  taskId: string;
  isCompleted: boolean;
  isBlocked: boolean;
  directPredecessorIds: string[];
  incompletePredecessorIds: string[];
  overduePredecessorIds: string[];
  directSuccessorIds: string[];
  downstreamTaskIds: string[];
  layer: number;
}

export interface ProjectRiskItem {
  id: string;
  riskType: 'blocked_task' | 'overdue_prerequisite' | 'downstream_cascade' | 'cluster_bottleneck';
  severity: 'critical' | 'high' | 'medium';
  title: string;
  description: string;
  primaryTaskId: string;
  affectedTaskIds: string[];
  ownerName: string;
}

export interface DependencyGraphSummary {
  totalDependencies: number;
  blockedTasksCount: number;
  overduePrerequisitesCount: number;
  downstreamAffectedCount: number;
  multiBlockedClustersCount: number;
  completedTasksCount: number;
}

export type SimulationScenarioType =
  | 'employee_unavailability'
  | 'task_reassignment'
  | 'deadline_change'
  | 'new_task'
  | 'priority_change';

export type SimulationScenarioStatus = 'draft' | 'applied';

export interface SimulationParameters {
  memberId?: string;
  memberName?: string;
  absenceDays?: number;
  absenceStartDate?: string;
  proposedReassignments?: Record<string, string>;
  taskId?: string;
  proposedOwner?: string;
  proposedDue?: string;
  newTaskTitle?: string;
  estimatedHours?: number;
  priority?: number;
  deadline?: string;
  dependsOnTaskId?: string;
  proposedPriority?: number;
}

export interface SimulatedMemberDelta {
  id: string;
  name: string;
  role: string;
  department: string;
  capacity: number;
  beforeHours: number;
  afterHours: number;
  beforeUtilization: number;
  afterUtilization: number;
  deltaUtilization: number;
  availableCapacityAfter: number;
  beforeTasks: number;
  afterTasks: number;
  statusAfter: 'healthy' | 'near_cap' | 'overloaded' | 'unavailable';
}

export interface SimulatedAffectedTask {
  taskId: string;
  title: string;
  impactType: 'reassigned' | 'unassigned_risk' | 'deadline_shifted' | 'new_task' | 'priority_shifted' | 'downstream_at_risk' | 'blocked';
  currentOwner: string;
  proposedOwner: string;
  currentDue: string;
  proposedDue: string;
  currentPriority: number;
  proposedPriority: number;
  hours: number;
  detail: string;
}

export interface SimulatedDependencyImpact {
  taskId: string;
  title: string;
  prerequisiteTaskId: string;
  prerequisiteTitle: string;
  impactKind: 'blocked' | 'deadline_conflict' | 'cascade_delay' | 'priority_blocked';
  severity: 'critical' | 'high' | 'medium';
  detail: string;
}

export interface SimulatedAlternative {
  label: string;
  targetOwner?: string;
  projectedUtilization?: number;
  rationale: string;
}

export interface SimulationResultSnapshot {
  scenarioType: SimulationScenarioType;
  generatedAt: string;
  baselineSummary: {
    averageUtilization: number;
    overloadedCount: number;
    blockedCount: number;
    overdueCount: number;
    unassignedCount: number;
  };
  proposedSummary: {
    averageUtilization: number;
    overloadedCount: number;
    blockedCount: number;
    overdueCount: number;
    unassignedCount: number;
  };
  memberDeltas: SimulatedMemberDelta[];
  affectedTasks: SimulatedAffectedTask[];
  dependencyImpacts: SimulatedDependencyImpact[];
  deadlineConflicts: string[];
  feasibilityWarning: string | null;
  alternatives: SimulatedAlternative[];
}

export interface SimulationScenario {
  id: string;
  name: string;
  description: string;
  scenarioType: SimulationScenarioType;
  status: SimulationScenarioStatus;
  parameters: SimulationParameters;
  result: SimulationResultSnapshot;
  createdByName: string;
  createdByEmail: string;
  createdByRole: UserRole;
  appliedAt: string | null;
  appliedByEmail: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AiMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  citedTaskIds?: string[];
  createdAt: string;
}

export interface AiConversation {
  id: string;
  title: string;
  messages: AiMessage[];
  createdAt: string;
  updatedAt: string;
}

export type MeetingReviewStatus = 'pending' | 'reviewed' | 'applied';

export interface ExtractedMeetingAction {
  id: string;
  meetingId: string;
  title: string;
  suggestedOwner: string;
  suggestedDue: string;
  hours: number;
  priority: number;
  status: 'pending' | 'accepted' | 'rejected';
  createdTaskId: string | null;
}

export interface ExtractedMeetingDecision {
  id: string;
  meetingId: string;
  title: string;
  description: string;
  category: string;
  priority: string;
  status: 'pending' | 'accepted' | 'rejected';
  createdDecisionId: string | null;
}

export interface MeetingRecord {
  id: string;
  title: string;
  meetingDate: string;
  description: string;
  transcriptOrNotes: string;
  summary: string;
  keyPoints: string[];
  risks: string[];
  unresolvedQuestions: string[];
  participants: string[];
  reviewStatus: MeetingReviewStatus;
  extractedActions: ExtractedMeetingAction[];
  extractedDecisions: ExtractedMeetingDecision[];
  createdByEmail: string;
  createdAt: string;
  updatedAt: string;
}


