import type {
  ApprovalDecision,
  DependencyGraphSummary,
  ProjectRiskItem,
  SimulatedAffectedTask,
  SimulatedAlternative,
  SimulatedDependencyImpact,
  SimulatedMemberDelta,
  SimulationParameters,
  SimulationResultSnapshot,
  SimulationScenarioType,
  TaskDependency,
  TaskDependencyState,
  TaskItem,
  TeamMember,
} from '../types/brief';
import {
  computeCoverageSuggestions,
  computeWorkloadReport,
  normalizeOwnerName,
} from './briefLogic';

const MONTH_INDEX: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

export function getReferenceIsoDate(): string {
  // Align relative "Dec XX" sample task dates with current workspace year
  return new Date().toISOString().slice(0, 10);
}

export function parseDueDateToIso(
  rawDue: string,
  referenceIsoDate: string = getReferenceIsoDate(),
): string | null {
  const trimmed = (rawDue || '').trim();
  if (!trimmed) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }

  const refDate = new Date(`${referenceIsoDate}T00:00:00Z`);
  if (Number.isNaN(refDate.getTime())) return null;
  const refYear = refDate.getUTCFullYear();

  const lower = trimmed.toLowerCase();
  if (lower === 'today') return referenceIsoDate;
  if (lower === 'tomorrow') {
    const t = new Date(refDate.getTime() + 86400000);
    return t.toISOString().slice(0, 10);
  }
  if (lower === 'yesterday') {
    const y = new Date(refDate.getTime() - 86400000);
    return y.toISOString().slice(0, 10);
  }

  const m = trimmed.match(/^([A-Za-z]{3})\s+(\d{1,2})(?:,?\s+(\d{4}))?$/);
  if (m) {
    const monthNum = MONTH_INDEX[m[1].toLowerCase()];
    const dayNum = Number(m[2]);
    const yearNum = m[3] ? Number(m[3]) : refYear;
    if (monthNum !== undefined && dayNum >= 1 && dayNum <= 31) {
      const mm = String(monthNum + 1).padStart(2, '0');
      const dd = String(dayNum).padStart(2, '0');
      return `${yearNum}-${mm}-${dd}`;
    }
  }

  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return null;
}

export function diffDaysIso(laterIso: string, earlierIso: string): number {
  const a = Date.parse(`${laterIso}T00:00:00Z`);
  const b = Date.parse(`${earlierIso}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((a - b) / 86400000);
}

/**
 * Checks if adding predecessorTaskId -> successorTaskId introduces a cycle.
 * Returns the cycle node path if circular, otherwise null.
 */
export function detectDependencyCycle(
  dependencies: TaskDependency[],
  predecessorTaskId: string,
  successorTaskId: string,
  excludeDependencyId?: string,
): string[] | null {
  if (predecessorTaskId === successorTaskId) {
    return [predecessorTaskId, successorTaskId];
  }

  const adj = new Map<string, string[]>();
  for (const dep of dependencies) {
    if (excludeDependencyId && dep.id === excludeDependencyId) continue;
    const list = adj.get(dep.predecessorTaskId) ?? [];
    list.push(dep.successorTaskId);
    adj.set(dep.predecessorTaskId, list);
  }

  // Starting from successorTaskId, check if predecessorTaskId is reachable
  const queue: Array<{ id: string; path: string[] }> = [
    { id: successorTaskId, path: [predecessorTaskId, successorTaskId] },
  ];
  const visited = new Set<string>();

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.id === predecessorTaskId) {
      return current.path;
    }
    if (visited.has(current.id)) continue;
    visited.add(current.id);

    const nexts = adj.get(current.id) ?? [];
    for (const nextId of nexts) {
      if (nextId === predecessorTaskId) {
        return [...current.path, predecessorTaskId];
      }
      if (!visited.has(nextId)) {
        queue.push({ id: nextId, path: [...current.path, nextId] });
      }
    }
  }

  return null;
}

export function analyzeDependencyGraph(
  tasks: TaskItem[],
  dependencies: TaskDependency[],
  decisions: Record<string, ApprovalDecision> = {},
): {
  taskStates: Record<string, TaskDependencyState>;
  risks: ProjectRiskItem[];
  summary: DependencyGraphSummary;
  clusters: Array<{ id: string; taskIds: string[]; blockedTaskIds: string[] }>;
} {
  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const predMap = new Map<string, string[]>();
  const succMap = new Map<string, string[]>();
  const undirectedMap = new Map<string, string[]>();

  for (const t of tasks) {
    predMap.set(t.id, []);
    succMap.set(t.id, []);
    undirectedMap.set(t.id, []);
  }

  for (const dep of dependencies) {
    if (!taskMap.has(dep.predecessorTaskId) || !taskMap.has(dep.successorTaskId)) continue;
    predMap.get(dep.successorTaskId)!.push(dep.predecessorTaskId);
    succMap.get(dep.predecessorTaskId)!.push(dep.successorTaskId);
    undirectedMap.get(dep.predecessorTaskId)!.push(dep.successorTaskId);
    undirectedMap.get(dep.successorTaskId)!.push(dep.predecessorTaskId);
  }

  const isCompleted = (t: TaskItem) => t.status === 'completed';
  const isOverdueOrStalled = (t: TaskItem) =>
    !isCompleted(t) &&
    (t.status === 'overdue' || (t.status === 'on-hold' && !decisions[t.id]?.state?.includes('approved')));

  // Transitive downstream traversal
  const collectDownstream = (startId: string): string[] => {
    const result: string[] = [];
    const seen = new Set<string>([startId]);
    const queue = [...(succMap.get(startId) ?? [])];
    while (queue.length > 0) {
      const id = queue.shift()!;
      if (seen.has(id)) continue;
      seen.add(id);
      result.push(id);
      for (const next of succMap.get(id) ?? []) {
        if (!seen.has(next)) queue.push(next);
      }
    }
    return result;
  };

  // Topological layer calculation (longest path from root tasks)
  const layerCache = new Map<string, number>();
  const computeLayer = (taskId: string, stack: Set<string>): number => {
    if (layerCache.has(taskId)) return layerCache.get(taskId)!;
    if (stack.has(taskId)) return 0;
    stack.add(taskId);
    const preds = predMap.get(taskId) ?? [];
    let layer = 0;
    for (const p of preds) {
      layer = Math.max(layer, computeLayer(p, stack) + 1);
    }
    stack.delete(taskId);
    layerCache.set(taskId, layer);
    return layer;
  };

  const taskStates: Record<string, TaskDependencyState> = {};
  for (const t of tasks) {
    const directPredecessorIds = predMap.get(t.id) ?? [];
    const incompletePredecessorIds = directPredecessorIds.filter((pid) => {
      const pt = taskMap.get(pid);
      return pt ? !isCompleted(pt) : false;
    });
    const overduePredecessorIds = directPredecessorIds.filter((pid) => {
      const pt = taskMap.get(pid);
      return pt ? isOverdueOrStalled(pt) : false;
    });
    const directSuccessorIds = succMap.get(t.id) ?? [];
    const downstreamTaskIds = collectDownstream(t.id);
    const completed = isCompleted(t);

    // Task is blocked when it is not completed and at least one direct prerequisite is incomplete
    const isBlocked = !completed && incompletePredecessorIds.length > 0;

    taskStates[t.id] = {
      taskId: t.id,
      isCompleted: completed,
      isBlocked,
      directPredecessorIds,
      incompletePredecessorIds,
      overduePredecessorIds,
      directSuccessorIds,
      downstreamTaskIds,
      layer: computeLayer(t.id, new Set()),
    };
  }

  // Connected components with >= 2 tasks (project streams)
  const clusters: Array<{ id: string; taskIds: string[]; blockedTaskIds: string[] }> = [];
  const compVisited = new Set<string>();
  let clusterIndex = 1;
  for (const t of tasks) {
    if (compVisited.has(t.id)) continue;
    const component: string[] = [];
    const q = [t.id];
    while (q.length > 0) {
      const cur = q.shift()!;
      if (compVisited.has(cur)) continue;
      compVisited.add(cur);
      component.push(cur);
      for (const nb of undirectedMap.get(cur) ?? []) {
        if (!compVisited.has(nb)) q.push(nb);
      }
    }
    if (component.length >= 2) {
      component.sort((a, b) => (taskStates[a]?.layer ?? 0) - (taskStates[b]?.layer ?? 0));
      const blockedTaskIds = component.filter((id) => taskStates[id]?.isBlocked);
      clusters.push({
        id: `PRJ-${clusterIndex}`,
        taskIds: component,
        blockedTaskIds,
      });
      clusterIndex += 1;
    }
  }

  // Compile project risks
  const risks: ProjectRiskItem[] = [];
  const downstreamAffectedSet = new Set<string>();

  for (const t of tasks) {
    const st = taskStates[t.id];
    if (!st) continue;

    if (!st.isCompleted && (t.status === 'overdue' || t.status === 'at-risk') && st.downstreamTaskIds.length > 0) {
      st.downstreamTaskIds.forEach((id) => downstreamAffectedSet.add(id));
      risks.push({
        id: `risk-pred-${t.id}`,
        riskType: t.status === 'overdue' ? 'overdue_prerequisite' : 'downstream_cascade',
        severity: t.status === 'overdue' ? 'critical' : 'high',
        title: `${t.id}: ${t.title}`,
        description: `${t.status === 'overdue' ? 'Overdue' : 'At-risk'} prerequisite (${t.owner || 'Unassigned'}) directly or transitively stalls ${st.downstreamTaskIds.length} downstream task${st.downstreamTaskIds.length === 1 ? '' : 's'}.`,
        primaryTaskId: t.id,
        affectedTaskIds: st.downstreamTaskIds,
        ownerName: t.owner || 'Unassigned',
      });
    }

    if (st.isBlocked) {
      const blockers = st.incompletePredecessorIds
        .map((pid) => {
          const pt = taskMap.get(pid);
          return pt ? `${pt.id} (${pt.status})` : pid;
        })
        .join(', ');
      risks.push({
        id: `risk-blocked-${t.id}`,
        riskType: 'blocked_task',
        severity: st.overduePredecessorIds.length > 0 ? 'critical' : 'medium',
        title: `${t.id}: ${t.title}`,
        description: `Blocked by incomplete prerequisite${st.incompletePredecessorIds.length > 1 ? 's' : ''}: ${blockers}.`,
        primaryTaskId: t.id,
        affectedTaskIds: st.incompletePredecessorIds,
        ownerName: t.owner || 'Unassigned',
      });
    }
  }

  for (const cl of clusters) {
    if (cl.blockedTaskIds.length >= 2) {
      const rootTask = taskMap.get(cl.taskIds[0]);
      risks.push({
        id: `risk-cluster-${cl.id}`,
        riskType: 'cluster_bottleneck',
        severity: 'high',
        title: `Project Stream ${cl.id}: ${rootTask?.title ?? cl.taskIds[0]}`,
        description: `${cl.blockedTaskIds.length} blocked tasks across a ${cl.taskIds.length}-task dependency chain (${cl.blockedTaskIds.join(', ')}).`,
        primaryTaskId: cl.taskIds[0],
        affectedTaskIds: cl.blockedTaskIds,
        ownerName: rootTask?.owner || 'Unassigned',
      });
    }
  }

  const severityOrder: Record<ProjectRiskItem['severity'], number> = {
    critical: 0,
    high: 1,
    medium: 2,
  };
  risks.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

  const blockedTasksCount = Object.values(taskStates).filter((s) => s.isBlocked).length;
  const overduePrerequisitesCount = tasks.filter(
    (t) => !isCompleted(t) && t.status === 'overdue' && (taskStates[t.id]?.directSuccessorIds.length ?? 0) > 0,
  ).length;
  const multiBlockedClustersCount = clusters.filter((c) => c.blockedTaskIds.length >= 2).length;
  const completedTasksCount = tasks.filter((t) => isCompleted(t)).length;

  return {
    taskStates,
    risks,
    clusters,
    summary: {
      totalDependencies: dependencies.filter(
        (d) => taskMap.has(d.predecessorTaskId) && taskMap.has(d.successorTaskId),
      ).length,
      blockedTasksCount,
      overduePrerequisitesCount,
      downstreamAffectedCount: downstreamAffectedSet.size,
      multiBlockedClustersCount,
      completedTasksCount,
    },
  };
}

export function runWhatIfSimulation(input: {
  scenarioType: SimulationScenarioType;
  parameters: SimulationParameters;
  team: TeamMember[];
  tasks: TaskItem[];
  decisions: Record<string, ApprovalDecision>;
  dependencies: TaskDependency[];
  referenceDate?: string;
}): SimulationResultSnapshot {
  const refDate = input.referenceDate ?? getReferenceIsoDate();
  const baseTeam = input.team.map((m) => ({ ...m }));
  const baseTasks = input.tasks.map((t) => ({ ...t }));
  const simTeam = input.team.map((m) => ({ ...m }));
  const simTasks = input.tasks.map((t) => ({ ...t }));
  const simDeps = input.dependencies.map((d) => ({ ...d }));

  const baselineReport = computeWorkloadReport(baseTeam, baseTasks, input.decisions);
  const baselineGraph = analyzeDependencyGraph(baseTasks, input.dependencies, input.decisions);
  const baseWorkMap = new Map(baselineReport.workloads.map((w) => [w.name, w]));

  const affectedTasks: SimulatedAffectedTask[] = [];
  const dependencyImpacts: SimulatedDependencyImpact[] = [];
  const deadlineConflicts: string[] = [];
  const alternatives: SimulatedAlternative[] = [];
  let unavailableMemberName: string | null = null;
  let feasibilityWarning: string | null = null;

  const taskById = (id?: string) => (id ? simTasks.find((t) => t.id === id) : undefined);

  if (input.scenarioType === 'employee_unavailability') {
    const member =
      simTeam.find((m) => m.id === input.parameters.memberId) ??
      simTeam.find(
        (m) =>
          input.parameters.memberName &&
          normalizeOwnerName(m.name) === normalizeOwnerName(input.parameters.memberName),
      );
    const absenceDays = Math.max(1, Math.min(60, Number(input.parameters.absenceDays) || 5));

    if (member) {
      unavailableMemberName = member.name;
      // Compute proportional capacity reduction (5 working days/week baseline)
      const capacityFactor = Math.max(0, 1 - Math.min(absenceDays, 5) / 5);
      member.capacity = Math.max(0, Math.round(member.capacity * capacityFactor));

      const reassignments = input.parameters.proposedReassignments ?? {};
      const memberTasks = simTasks.filter(
        (t) =>
          normalizeOwnerName(t.owner) === normalizeOwnerName(member.name) &&
          t.status !== 'completed',
      );

      const suggested = computeCoverageSuggestions(
        member.name,
        baseTeam,
        baseTasks,
        baselineReport.workloads,
        input.decisions,
      );
      const suggestionByTask = new Map(suggested.map((s) => [s.task.id, s]));

      for (const task of memberTasks) {
        const proposedOwner = reassignments[task.id]?.trim();
        const validTarget = proposedOwner
          ? simTeam.find((m) => normalizeOwnerName(m.name) === normalizeOwnerName(proposedOwner))
          : undefined;

        if (validTarget) {
          const prevOwner = task.owner;
          task.owner = validTarget.name;
          affectedTasks.push({
            taskId: task.id,
            title: task.title,
            impactType: 'reassigned',
            currentOwner: prevOwner,
            proposedOwner: validTarget.name,
            currentDue: task.due,
            proposedDue: task.due,
            currentPriority: task.priority,
            proposedPriority: task.priority,
            hours: task.hours,
            detail: `Hypothetically reassigned from absent ${member.name} to ${validTarget.name}.`,
          });
        } else {
          affectedTasks.push({
            taskId: task.id,
            title: task.title,
            impactType: 'unassigned_risk',
            currentOwner: task.owner,
            proposedOwner: `${member.name} (Unavailable)`,
            currentDue: task.due,
            proposedDue: task.due,
            currentPriority: task.priority,
            proposedPriority: task.priority,
            hours: task.hours,
            detail: `${task.hours}h task at delivery risk during ${absenceDays}-day absence without coverage.`,
          });
        }

        const downstream = baselineGraph.taskStates[task.id]?.downstreamTaskIds ?? [];
        for (const downId of downstream) {
          const downTask = taskById(downId);
          if (downTask && downTask.status !== 'completed' && !validTarget) {
            dependencyImpacts.push({
              taskId: downTask.id,
              title: downTask.title,
              prerequisiteTaskId: task.id,
              prerequisiteTitle: task.title,
              impactKind: 'cascade_delay',
              severity: 'high',
              detail: `Downstream task ${downTask.id} depends on ${task.id} (${member.name}), who is simulated absent for ${absenceDays}d.`,
            });
          }
        }

        const cov = suggestionByTask.get(task.id);
        if (cov && !validTarget) {
          alternatives.push({
            label: `Assign ${task.id} (${task.hours}h) to ${cov.target.name}`,
            targetOwner: cov.target.name,
            projectedUtilization: cov.projectedUtilization,
            rationale: `${cov.target.department} team member moves from ${cov.currentUtilization}% to ${cov.projectedUtilization}% load.`,
          });
        }
      }

      if (memberTasks.length > 0 && affectedTasks.some((a) => a.impactType === 'unassigned_risk')) {
        const uncoveredCount = affectedTasks.filter((a) => a.impactType === 'unassigned_risk').length;
        deadlineConflicts.push(
          `${uncoveredCount} active task${uncoveredCount === 1 ? '' : 's'} remain uncovered during ${member.name}'s ${absenceDays}-day absence.`,
        );
      }
    }
  } else if (input.scenarioType === 'task_reassignment') {
    const task = taskById(input.parameters.taskId);
    const targetOwner = input.parameters.proposedOwner?.trim() || 'Unassigned';
    const matchedMember = simTeam.find(
      (m) => normalizeOwnerName(m.name) === normalizeOwnerName(targetOwner),
    );
    const finalOwner = matchedMember ? matchedMember.name : 'Unassigned';

    if (task) {
      const prevOwner = task.owner;
      task.owner = finalOwner;
      affectedTasks.push({
        taskId: task.id,
        title: task.title,
        impactType: 'reassigned',
        currentOwner: prevOwner,
        proposedOwner: finalOwner,
        currentDue: task.due,
        proposedDue: task.due,
        currentPriority: task.priority,
        proposedPriority: task.priority,
        hours: task.hours,
        detail: `Reassigned ${task.hours}h from ${prevOwner || 'Unassigned'} to ${finalOwner}.`,
      });

      const downstream = baselineGraph.taskStates[task.id]?.downstreamTaskIds ?? [];
      for (const downId of downstream) {
        const downTask = taskById(downId);
        if (downTask && downTask.status !== 'completed') {
          dependencyImpacts.push({
            taskId: downTask.id,
            title: downTask.title,
            prerequisiteTaskId: task.id,
            prerequisiteTitle: task.title,
            impactKind: 'blocked',
            severity: 'medium',
            detail: `Dependent task ${downTask.id} relies on handoff from ${finalOwner}.`,
          });
        }
      }

      // Suggest top 3 least-loaded team members excluding current owner
      const candidates = baselineReport.workloads
        .filter((w) => normalizeOwnerName(w.name) !== normalizeOwnerName(prevOwner))
        .map((w) => {
          const cap = Math.max(1, w.capacity);
          const proj = Math.round(((w.assignedHours + (task.status === 'completed' ? 0 : task.hours)) / cap) * 100);
          return { member: w, proj };
        })
        .sort((a, b) => a.proj - b.proj)
        .slice(0, 3);

      for (const c of candidates) {
        alternatives.push({
          label: `Assign ${task.id} to ${c.member.name}`,
          targetOwner: c.member.name,
          projectedUtilization: c.proj,
          rationale: `${c.member.department} · ${c.member.utilization}% → ${c.proj}% (${c.member.assignedHours + task.hours}h / ${c.member.capacity}h).`,
        });
      }
    }
  } else if (input.scenarioType === 'deadline_change') {
    const task = taskById(input.parameters.taskId);
    const proposedDue = input.parameters.proposedDue?.trim() || '';

    if (task && proposedDue) {
      const prevDue = task.due;
      const prevIso = parseDueDateToIso(prevDue, refDate);
      const nextIso = parseDueDateToIso(proposedDue, refDate);
      const shiftDays = prevIso && nextIso ? diffDaysIso(nextIso, prevIso) : 0;

      task.due = proposedDue;
      affectedTasks.push({
        taskId: task.id,
        title: task.title,
        impactType: 'deadline_shifted',
        currentOwner: task.owner,
        proposedOwner: task.owner,
        currentDue: prevDue,
        proposedDue,
        currentPriority: task.priority,
        proposedPriority: task.priority,
        hours: task.hours,
        detail:
          shiftDays > 0
            ? `Deadline pushed back by ${shiftDays} day${shiftDays === 1 ? '' : 's'} (${prevDue} → ${proposedDue}).`
            : shiftDays < 0
            ? `Deadline pulled earlier by ${Math.abs(shiftDays)} day${Math.abs(shiftDays) === 1 ? '' : 's'} (${prevDue} → ${proposedDue}).`
            : `Deadline changed from ${prevDue} to ${proposedDue}.`,
      });

      if (nextIso && nextIso < refDate && task.status !== 'completed') {
        deadlineConflicts.push(
          `Proposed deadline ${proposedDue} for ${task.id} is already past reference date ${refDate}.`,
        );
      }

      // Check owner overload when pulling deadline earlier
      const ownerWorkload = baseWorkMap.get(task.owner);
      if (shiftDays < 0 && ownerWorkload && ownerWorkload.utilization >= 90) {
        deadlineConflicts.push(
          `Pulling ${task.id} earlier conflicts with ${task.owner}'s ${ownerWorkload.utilization}% current workload (${ownerWorkload.assignedHours}h/${ownerWorkload.capacity}h).`,
        );
        const lowest = [...baselineReport.workloads]
          .filter((w) => w.name !== task.owner)
          .sort((a, b) => a.utilization - b.utilization)[0];
        if (lowest) {
          alternatives.push({
            label: `Offload ${task.id} (${task.hours}h) to ${lowest.name}`,
            targetOwner: lowest.name,
            projectedUtilization: Math.round(((lowest.assignedHours + task.hours) / Math.max(1, lowest.capacity)) * 100),
            rationale: `${lowest.name} is currently at ${lowest.utilization}% utilization vs ${task.owner}'s ${ownerWorkload.utilization}%.`,
          });
        }
      }

      // Check downstream dependent tasks for deadline collisions
      const downstream = baselineGraph.taskStates[task.id]?.downstreamTaskIds ?? [];
      for (const downId of downstream) {
        const downTask = taskById(downId);
        if (!downTask) continue;
        const downIso = parseDueDateToIso(downTask.due, refDate);
        if (nextIso && downIso && nextIso > downIso) {
          const overlapDays = diffDaysIso(nextIso, downIso);
          deadlineConflicts.push(
            `${task.id} (${proposedDue}) finishes ${overlapDays}d after dependent ${downTask.id} ("${downTask.title}", due ${downTask.due}).`,
          );
          dependencyImpacts.push({
            taskId: downTask.id,
            title: downTask.title,
            prerequisiteTaskId: task.id,
            prerequisiteTitle: task.title,
            impactKind: 'deadline_conflict',
            severity: 'critical',
            detail: `Prerequisite ${task.id} proposed due ${proposedDue} exceeds dependent ${downTask.id} deadline (${downTask.due}) by ${overlapDays}d.`,
          });
          affectedTasks.push({
            taskId: downTask.id,
            title: downTask.title,
            impactType: 'downstream_at_risk',
            currentOwner: downTask.owner,
            proposedOwner: downTask.owner,
            currentDue: downTask.due,
            proposedDue: downTask.due,
            currentPriority: downTask.priority,
            proposedPriority: downTask.priority,
            hours: downTask.hours,
            detail: `Dependent task due ${downTask.due} conflicts with ${task.id} pushed to ${proposedDue}.`,
          });
        } else if (shiftDays > 0 && downTask.status !== 'completed') {
          dependencyImpacts.push({
            taskId: downTask.id,
            title: downTask.title,
            prerequisiteTaskId: task.id,
            prerequisiteTitle: task.title,
            impactKind: 'cascade_delay',
            severity: 'medium',
            detail: `Moving ${task.id} later by ${shiftDays}d reduces schedule buffer before ${downTask.id} (${downTask.due}).`,
          });
        }
      }
    }
  } else if (input.scenarioType === 'new_task') {
    const title = (input.parameters.newTaskTitle || '').trim() || 'Hypothetical Initiative';
    const hours = Math.max(0.5, Math.min(200, Number(input.parameters.estimatedHours) || 8));
    const priority = Math.max(1, Math.min(999, Number(input.parameters.priority) || 3));
    const deadline = (input.parameters.deadline || '').trim() || 'Dec 15';
    const rawOwner = (input.parameters.proposedOwner || '').trim() || 'Unassigned';
    const matchedOwner = simTeam.find(
      (m) => normalizeOwnerName(m.name) === normalizeOwnerName(rawOwner),
    );
    const owner = matchedOwner ? matchedOwner.name : 'Unassigned';

    const newTask: TaskItem = {
      id: 'SIM-NEW',
      title,
      owner,
      due: deadline,
      hours,
      status: 'pending',
      risk: 'Hypothetical simulated task',
      approval: false,
      approvalImpact: '',
      priority,
    };
    simTasks.push(newTask);

    if (input.parameters.dependsOnTaskId) {
      const prereq = taskById(input.parameters.dependsOnTaskId);
      if (prereq) {
        simDeps.push({
          id: 'SIM-DEP',
          predecessorTaskId: prereq.id,
          successorTaskId: newTask.id,
          dependencyType: 'finish_to_start',
          notes: 'Hypothetical dependency',
          createdBy: 'simulator',
          createdByRole: 'system',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        const prereqIso = parseDueDateToIso(prereq.due, refDate);
        const newIso = parseDueDateToIso(deadline, refDate);
        if (prereq.status !== 'completed') {
          dependencyImpacts.push({
            taskId: newTask.id,
            title: newTask.title,
            prerequisiteTaskId: prereq.id,
            prerequisiteTitle: prereq.title,
            impactKind: 'blocked',
            severity: prereq.status === 'overdue' ? 'critical' : 'high',
            detail: `Hypothetical task starts blocked until ${prereq.id} (${prereq.status}) completes.`,
          });
        }
        if (prereqIso && newIso && newIso < prereqIso) {
          deadlineConflicts.push(
            `New task deadline (${deadline}) is earlier than prerequisite ${prereq.id} due date (${prereq.due}).`,
          );
        }
      }
    }

    affectedTasks.push({
      taskId: newTask.id,
      title: newTask.title,
      impactType: 'new_task',
      currentOwner: '—',
      proposedOwner: owner,
      currentDue: '—',
      proposedDue: deadline,
      currentPriority: priority,
      proposedPriority: priority,
      hours,
      detail: `Adds ${hours}h (priority #${priority}) due ${deadline} to ${owner}.`,
    });

    if (owner === 'Unassigned') {
      deadlineConflicts.push(`New task "${title}" (${hours}h) has no assigned owner yet.`);
    }

    const candidates = baselineReport.workloads
      .map((w) => {
        const cap = Math.max(1, w.capacity);
        const proj = Math.round(((w.assignedHours + hours) / cap) * 100);
        return { member: w, proj };
      })
      .sort((a, b) => a.proj - b.proj)
      .slice(0, 3);

    for (const c of candidates) {
      alternatives.push({
        label: `Assign "${title}" (${hours}h) to ${c.member.name}`,
        targetOwner: c.member.name,
        projectedUtilization: c.proj,
        rationale: `${c.member.department} · Utilization moves from ${c.member.utilization}% to ${c.proj}%.`,
      });
    }
  } else if (input.scenarioType === 'priority_change') {
    const task = taskById(input.parameters.taskId);
    const nextPriority = Math.max(1, Math.min(999, Number(input.parameters.proposedPriority) || 1));

    if (task) {
      const prevPriority = task.priority;
      task.priority = nextPriority;
      affectedTasks.push({
        taskId: task.id,
        title: task.title,
        impactType: 'priority_shifted',
        currentOwner: task.owner,
        proposedOwner: task.owner,
        currentDue: task.due,
        proposedDue: task.due,
        currentPriority: prevPriority,
        proposedPriority: nextPriority,
        hours: task.hours,
        detail: `Priority rank shifted from #${prevPriority} to #${nextPriority} (${nextPriority <= 2 ? 'Critical tier' : nextPriority <= 5 ? 'High tier' : 'Standard tier'}).`,
      });

      // Check incomplete upstream blockers when elevating priority
      const st = baselineGraph.taskStates[task.id];
      if (st && st.incompletePredecessorIds.length > 0 && nextPriority < prevPriority) {
        for (const pid of st.incompletePredecessorIds) {
          const pTask = taskById(pid);
          if (!pTask) continue;
          dependencyImpacts.push({
            taskId: task.id,
            title: task.title,
            prerequisiteTaskId: pTask.id,
            prerequisiteTitle: pTask.title,
            impactKind: 'priority_blocked',
            severity: 'high',
            detail: `Elevating ${task.id} to #${nextPriority} cannot accelerate start while prerequisite ${pTask.id} (${pTask.status}, priority #${pTask.priority}) is incomplete.`,
          });
          if (pTask.priority > nextPriority) {
            alternatives.push({
              label: `Also elevate prerequisite ${pTask.id} to priority #${nextPriority}`,
              rationale: `${pTask.id} ("${pTask.title}") currently ranks #${pTask.priority} and must finish before ${task.id} unblocks.`,
            });
          }
        }
      }

      // Check competing top-priority tasks for same owner
      const ownerPeers = simTasks.filter(
        (t) =>
          t.id !== task.id &&
          normalizeOwnerName(t.owner) === normalizeOwnerName(task.owner) &&
          t.status !== 'completed' &&
          t.priority <= 3,
      );
      if (nextPriority <= 3 && ownerPeers.length > 0) {
        const peerHours = ownerPeers.reduce((sum, t) => sum + (Number(t.hours) || 0), 0);
        deadlineConflicts.push(
          `${task.owner} now holds ${ownerPeers.length + 1} urgent tasks (priority ≤ 3 totaling ${peerHours + task.hours}h): ${ownerPeers.map((p) => p.id).join(', ')} and ${task.id}.`,
        );
      }
    }
  }

  const proposedReport = computeWorkloadReport(simTeam, simTasks, input.decisions);
  const proposedGraph = analyzeDependencyGraph(simTasks, simDeps, input.decisions);
  const propWorkMap = new Map(proposedReport.workloads.map((w) => [w.name, w]));

  const memberDeltas: SimulatedMemberDelta[] = simTeam.map((m) => {
    const baseW = baseWorkMap.get(m.name);
    const propW = propWorkMap.get(m.name);
    const beforeHours = baseW?.assignedHours ?? 0;
    const afterHours = propW?.assignedHours ?? 0;
    const baseCap = Math.max(1, baseTeam.find((bm) => bm.name === m.name)?.capacity ?? m.capacity);
    const afterCap = m.capacity;
    const beforeUtil = Math.round((beforeHours / baseCap) * 100);
    const afterUtil =
      afterCap <= 0 ? (afterHours > 0 ? 999 : 0) : Math.round((afterHours / afterCap) * 100);
    const isUnavailable = unavailableMemberName === m.name;

    const statusAfter: SimulatedMemberDelta['statusAfter'] = isUnavailable
      ? 'unavailable'
      : afterUtil >= 100
      ? 'overloaded'
      : afterUtil >= 85
      ? 'near_cap'
      : 'healthy';

    return {
      id: m.id,
      name: m.name,
      role: m.role,
      department: m.department,
      capacity: afterCap,
      beforeHours,
      afterHours,
      beforeUtilization: beforeUtil,
      afterUtilization: afterUtil,
      deltaUtilization: afterUtil - beforeUtil,
      availableCapacityAfter: Math.max(0, afterCap - afterHours),
      beforeTasks: baseW?.activeTasks ?? 0,
      afterTasks: propW?.activeTasks ?? 0,
      statusAfter,
    };
  });

  const overloadedMembersAfter = memberDeltas.filter(
    (d) => d.statusAfter === 'overloaded' || (d.statusAfter === 'unavailable' && d.afterHours > 0),
  );
  for (const ov of overloadedMembersAfter) {
    if (ov.afterUtilization >= 100 && ov.afterUtilization > ov.beforeUtilization) {
      deadlineConflicts.push(
        `${ov.name} reaches ${ov.afterUtilization}% utilization (${ov.afterHours}h / ${Math.max(1, ov.capacity)}h), creating capacity risk against active deadlines.`,
      );
    }
  }

  // Honest, data-grounded feasibility statement (never falsely claims deadlines will be met)
  if (deadlineConflicts.length > 0 || dependencyImpacts.some((d) => d.severity === 'critical')) {
    feasibilityWarning =
      'Available capacity and dependency dates indicate schedule or workload risk; deadlines cannot be assumed safe under this configuration without rebalancing or shifting downstream targets.';
  } else if (overloadedMembersAfter.length > 0 || proposedReport.unassigned.activeTasks > 0) {
    feasibilityWarning =
      'One or more team members remain at/over 100% capacity or tasks remain unassigned; review capacity before committing.';
  }

  const overloadedCountAfter = memberDeltas.filter(
    (d) => d.statusAfter === 'overloaded',
  ).length;
  const activeUtils = memberDeltas
    .filter((d) => d.statusAfter !== 'unavailable')
    .map((d) => d.afterUtilization);
  const avgUtilAfter = activeUtils.length
    ? Math.round(activeUtils.reduce((s, v) => s + v, 0) / activeUtils.length)
    : 0;

  return {
    scenarioType: input.scenarioType,
    generatedAt: new Date().toISOString(),
    baselineSummary: {
      averageUtilization: baselineReport.averageUtilization,
      overloadedCount: baselineReport.workloads.filter((w) => w.utilization >= 100).length,
      blockedCount: baselineGraph.summary.blockedTasksCount,
      overdueCount: baseTasks.filter((t) => t.status === 'overdue').length,
      unassignedCount: baselineReport.unassigned.activeTasks,
    },
    proposedSummary: {
      averageUtilization: avgUtilAfter,
      overloadedCount: overloadedCountAfter,
      blockedCount: proposedGraph.summary.blockedTasksCount,
      overdueCount: simTasks.filter((t) => t.status === 'overdue').length,
      unassignedCount: proposedReport.unassigned.activeTasks,
    },
    memberDeltas,
    affectedTasks,
    dependencyImpacts,
    deadlineConflicts: Array.from(new Set(deadlineConflicts)),
    feasibilityWarning,
    alternatives,
  };
}
