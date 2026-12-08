import type {
  ApprovalDecision,
  MemberWorkload,
  ReassignmentSuggestion,
  TaskItem,
  TeamMember,
  TopActionItem,
  WorkloadReport,
} from '../types/brief';

export function isTaskDecisionCleared(
  task: TaskItem,
  decisions: Record<string, ApprovalDecision>,
): boolean {
  if (task.status === 'completed') return true;
  const decision = decisions[task.id];
  if (!decision) return false;
  return decision.state === 'approved' || decision.state === 'rejected';
}

export function normalizeOwnerName(owner: string): string {
  return owner.trim().toLowerCase();
}

export function computeWorkloadReport(
  team: TeamMember[],
  tasks: TaskItem[],
  decisions: Record<string, ApprovalDecision>,
): WorkloadReport {
  const map = new Map<string, MemberWorkload>();
  const normalizedLookup = new Map<string, string>();

  team.forEach((member) => {
    map.set(member.name, {
      ...member,
      activeTasks: 0,
      assignedHours: 0,
      overdueCount: 0,
      utilization: 0,
    });
    normalizedLookup.set(normalizeOwnerName(member.name), member.name);
  });

  const unassignedTasks: TaskItem[] = [];
  let unassignedHours = 0;
  let unassignedOverdueCount = 0;

  tasks.forEach((task) => {
    const decision = decisions[task.id];
    // Completed tasks or approved/rejected executive decisions clear the task from active workload
    if (task.status === 'completed') {
      return;
    }
    if (task.approval && decision && (decision.state === 'approved' || decision.state === 'rejected')) {
      return;
    }

    const canonicalName = normalizedLookup.get(normalizeOwnerName(task.owner));
    const entry = canonicalName ? map.get(canonicalName) : undefined;
    const taskHours = Number(task.hours) || 0;
    const isOverdue = task.status === 'overdue' && !isTaskDecisionCleared(task, decisions);

    if (entry) {
      entry.activeTasks += 1;
      entry.assignedHours += taskHours;
      if (isOverdue) {
        entry.overdueCount += 1;
      }
    } else {
      unassignedTasks.push(task);
      unassignedHours += taskHours;
      if (isOverdue) {
        unassignedOverdueCount += 1;
      }
    }
  });

  map.forEach((entry) => {
    const cap = Number(entry.capacity) || 40;
    entry.utilization = Math.round((entry.assignedHours / cap) * 100);
  });

  const workloads = Array.from(map.values());
  const averageUtilization = workloads.length
    ? Math.round(workloads.reduce((sum, w) => sum + w.utilization, 0) / workloads.length)
    : 0;

  return {
    workloads,
    unassigned: {
      tasks: unassignedTasks,
      activeTasks: unassignedTasks.length,
      assignedHours: unassignedHours,
      overdueCount: unassignedOverdueCount,
    },
    averageUtilization,
  };
}

export function computeTopActions(
  tasks: TaskItem[],
  report: WorkloadReport,
  decisions: Record<string, ApprovalDecision>,
): TopActionItem[] {
  const overdueTasks = tasks.filter(
    (t) => t.status === 'overdue' && !isTaskDecisionCleared(t, decisions),
  );
  const overloaded = report.workloads
    .filter((w) => w.utilization >= 100)
    .sort((a, b) => b.utilization - a.utilization);

  const actions: TopActionItem[] = [];

  if (overdueTasks[0]) {
    actions.push({
      id: `act-${overdueTasks[0].id}`,
      tag: 'Unblock overdue',
      title: overdueTasks[0].title,
      meta: `${overdueTasks[0].owner || 'Unassigned'} · ${overdueTasks[0].risk || overdueTasks[0].due}`,
      cta: overdueTasks[0].approval ? 'Approve now' : 'Inspect',
      taskId: overdueTasks[0].id,
      type: overdueTasks[0].approval ? 'approve' : 'focus',
    });
  }

  if (overdueTasks[1]) {
    actions.push({
      id: `act-${overdueTasks[1].id}`,
      tag: 'Prevent cost spike',
      title: overdueTasks[1].title,
      meta: `${overdueTasks[1].owner || 'Unassigned'} · ${overdueTasks[1].risk || overdueTasks[1].due}`,
      cta: overdueTasks[1].approval ? 'Approve now' : 'Escalate',
      taskId: overdueTasks[1].id,
      type: overdueTasks[1].approval ? 'approve' : 'focus',
    });
  }

  if (overloaded[0]) {
    const excessHours = Math.max(1, overloaded[0].assignedHours - overloaded[0].capacity);
    actions.push({
      id: `act-overload-${overloaded[0].id}`,
      tag: 'Rebalance load',
      title: `Offload ${excessHours}h from ${overloaded[0].name}`,
      meta: `Currently at ${overloaded[0].utilization}% (${overloaded[0].assignedHours}h / ${overloaded[0].capacity}h)`,
      cta: 'Show coverage',
      memberName: overloaded[0].name,
      type: 'coverage',
    });
  } else if (report.unassigned.tasks.length > 0) {
    const firstUnassigned = report.unassigned.tasks[0];
    actions.push({
      id: `act-unassigned-${firstUnassigned.id}`,
      tag: 'Assign owner',
      title: `${report.unassigned.tasks.length} unassigned task${report.unassigned.tasks.length > 1 ? 's' : ''} (${report.unassigned.assignedHours}h)`,
      meta: `Next: ${firstUnassigned.title}`,
      cta: 'Assign now',
      taskId: firstUnassigned.id,
      type: 'triage-unassigned',
    });
  } else {
    const atRisk = tasks.find(
      (t) => t.status === 'at-risk' && !isTaskDecisionCleared(t, decisions),
    );
    if (atRisk) {
      actions.push({
        id: `act-risk-${atRisk.id}`,
        tag: 'Mitigate risk',
        title: atRisk.title,
        meta: `${atRisk.owner || 'Unassigned'} · ${atRisk.risk || 'Due today'}`,
        cta: 'Review',
        taskId: atRisk.id,
        type: 'focus',
      });
    }
  }

  return actions.slice(0, 3);
}

export function computeCoverageSuggestions(
  absentMemberName: string,
  team: TeamMember[],
  tasks: TaskItem[],
  workloads: MemberWorkload[],
  decisions: Record<string, ApprovalDecision>,
): ReassignmentSuggestion[] {
  if (!absentMemberName) return [];

  const normalizedAbsent = normalizeOwnerName(absentMemberName);
  const absentTasks = tasks
    .filter(
      (t) =>
        normalizeOwnerName(t.owner) === normalizedAbsent &&
        !isTaskDecisionCleared(t, decisions),
    )
    .sort((a, b) => (Number(b.hours) || 0) - (Number(a.hours) || 0));

  if (absentTasks.length === 0) return [];

  const absentPerson = team.find((m) => normalizeOwnerName(m.name) === normalizedAbsent);
  const availableCandidates = workloads.filter(
    (w) => normalizeOwnerName(w.name) !== normalizedAbsent,
  );
  if (availableCandidates.length === 0) return [];

  // Track cumulative assigned hours across sequential suggestions so consecutive tasks
  // reflect realistic running utilization and distribute fairly across candidates.
  const runningHours = new Map<string, number>();
  availableCandidates.forEach((c) => {
    runningHours.set(c.name, c.assignedHours);
  });

  return absentTasks.map((task) => {
    const scored = [...availableCandidates].sort((a, b) => {
      const aHours = runningHours.get(a.name) ?? a.assignedHours;
      const bHours = runningHours.get(b.name) ?? b.assignedHours;
      const aUtil = (aHours / (Number(a.capacity) || 40)) * 100;
      const bUtil = (bHours / (Number(b.capacity) || 40)) * 100;
      const aDeptBonus = absentPerson && a.department === absentPerson.department ? -15 : 0;
      const bDeptBonus = absentPerson && b.department === absentPerson.department ? -15 : 0;
      return aUtil + aDeptBonus - (bUtil + bDeptBonus);
    });

    const target = scored[0];
    const currentHours = runningHours.get(target.name) ?? target.assignedHours;
    const cap = Number(target.capacity) || 40;
    const currentUtilization = Math.round((currentHours / cap) * 100);
    const updatedHours = currentHours + (Number(task.hours) || 0);
    const projectedUtilization = Math.round((updatedHours / cap) * 100);

    runningHours.set(target.name, updatedHours);

    return {
      task,
      target,
      currentUtilization,
      projectedUtilization,
    };
  });
}

export function computeWorkspaceSnapshotHash(
  companyName: string,
  team: TeamMember[],
  tasks: TaskItem[],
  decisions: Record<string, ApprovalDecision>,
  absentMemberName: string,
  docIds: string[],
): string {
  const payload = JSON.stringify({
    companyName,
    teamCount: team.length,
    tasks: tasks.map((t) => [t.id, t.owner, t.status, t.hours]),
    decisions,
    absentMemberName,
    docIds,
  });
  let hash = 0;
  for (let i = 0; i < payload.length; i += 1) {
    hash = (hash * 31 + payload.charCodeAt(i)) | 0;
  }
  return hash.toString(16);
}
