import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  FlaskConical,
  GitCompare,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  SimulationParameters,
  SimulationResultSnapshot,
  SimulationScenario,
  SimulationScenarioType,
  TaskItem,
  TeamMember,
} from '../types/brief';
import { apiFetch, parseJsonResponse } from '../utils/api';
import { normalizeOwnerName } from '../utils/briefLogic';
import { parseDueDateToIso } from '../utils/phase2Logic';

interface SimulatorViewProps {
  currentUser: AuthUser;
  team: TeamMember[];
  tasks: TaskItem[];
  onNotify: (tone: 'info' | 'success' | 'error', message: string) => void;
  onWorkspaceMutated: () => Promise<void> | void;
}

interface ComparisonRow {
  scenarioId: string;
  name: string;
  scenarioType: SimulationScenarioType;
  status: 'draft' | 'applied';
  averageUtilizationAfter: number;
  peakUtilizationAfter: number;
  overloadedMembersCount: number;
  affectedTasksCount: number;
  dependencyImpactCount: number;
  deadlineConflictsCount: number;
  blockedCountAfter: number;
  feasibilityWarning: string | null;
  result: SimulationResultSnapshot;
}

const SCENARIO_OPTIONS: Array<{
  type: SimulationScenarioType;
  label: string;
  shortLabel: string;
  hint: string;
}> = [
  {
    type: 'employee_unavailability',
    label: 'Employee Unavailability',
    shortLabel: 'Absence',
    hint: 'Model leave/absence capacity drop and test optional task coverage.',
  },
  {
    type: 'task_reassignment',
    label: 'Task Reassignment',
    shortLabel: 'Reassign',
    hint: 'Shift an active task to another team member and measure load balance.',
  },
  {
    type: 'deadline_change',
    label: 'Deadline Change',
    shortLabel: 'Deadline',
    hint: 'Move a deliverable earlier or later and detect dependency collisions.',
  },
  {
    type: 'new_task',
    label: 'Add Hypothetical Task',
    shortLabel: 'New Task',
    hint: 'Estimate capacity impact and blocking risk before adding new work.',
  },
  {
    type: 'priority_change',
    label: 'Priority Change',
    shortLabel: 'Priority',
    hint: 'Change priority rank and surface upstream blockers or competing urgent work.',
  },
];

function scenarioTypeLabel(type: SimulationScenarioType): string {
  return SCENARIO_OPTIONS.find((o) => o.type === type)?.label ?? type;
}

function addDaysToIso(iso: string, delta: number): string {
  const ms = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(ms)) return iso;
  return new Date(ms + delta * 86400000).toISOString().slice(0, 10);
}

export function SimulatorView({
  currentUser,
  team,
  tasks,
  onNotify,
  onWorkspaceMutated,
}: SimulatorViewProps) {
  const isCeo = currentUser.role === 'ceo';

  const [scenarioType, setScenarioType] = useState<SimulationScenarioType>('employee_unavailability');

  // Parameter inputs
  const [memberId, setMemberId] = useState<string>('');
  const [absenceDays, setAbsenceDays] = useState<number>(5);
  const [absenceStartDate, setAbsenceStartDate] = useState<string>(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [proposedReassignments, setProposedReassignments] = useState<Record<string, string>>({});

  const [selectedTaskId, setSelectedTaskId] = useState<string>('');
  const [proposedOwner, setProposedOwner] = useState<string>('');
  const [proposedDue, setProposedDue] = useState<string>('');
  const [proposedPriority, setProposedPriority] = useState<number>(1);

  const [newTaskTitle, setNewTaskTitle] = useState<string>('');
  const [estimatedHours, setEstimatedHours] = useState<number>(10);
  const [newTaskPriority, setNewTaskPriority] = useState<number>(3);
  const [newTaskDeadline, setNewTaskDeadline] = useState<string>('Dec 18');
  const [newTaskOwner, setNewTaskOwner] = useState<string>('');
  const [dependsOnTaskId, setDependsOnTaskId] = useState<string>('');

  // Preview state
  const [previewResult, setPreviewResult] = useState<SimulationResultSnapshot | null>(null);
  const [previewParams, setPreviewParams] = useState<SimulationParameters | null>(null);
  const [previewTouchesExec, setPreviewTouchesExec] = useState<boolean>(false);
  const [activeLoadedScenarioName, setActiveLoadedScenarioName] = useState<string | null>(null);
  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const [simError, setSimError] = useState<string | null>(null);

  // Save scenario state
  const [saveModalOpen, setSaveModalOpen] = useState<boolean>(false);
  const [scenarioName, setScenarioName] = useState<string>('');
  const [scenarioDesc, setScenarioDesc] = useState<string>('');
  const [isSaving, setIsSaving] = useState<boolean>(false);

  // Saved scenarios + comparison + apply confirmation
  const [savedScenarios, setSavedScenarios] = useState<SimulationScenario[]>([]);
  const [isLoadingSaved, setIsLoadingSaved] = useState<boolean>(true);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [comparisons, setComparisons] = useState<ComparisonRow[] | null>(null);
  const [isComparing, setIsComparing] = useState<boolean>(false);
  const [applyTarget, setApplyTarget] = useState<SimulationScenario | null>(null);
  const [applyAcknowledged, setApplyAcknowledged] = useState<boolean>(false);
  const [isApplying, setIsApplying] = useState<boolean>(false);

  const taskMap = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  // Sync default selectors with real team/tasks
  useEffect(() => {
    if (team.length > 0 && !team.some((m) => m.id === memberId)) {
      setMemberId(team[0].id);
    }
    if (team.length > 0 && !newTaskOwner) {
      setNewTaskOwner(team[0].name);
    }
  }, [team, memberId, newTaskOwner]);

  useEffect(() => {
    if (tasks.length > 0 && !tasks.some((t) => t.id === selectedTaskId)) {
      const first = tasks.find((t) => t.status !== 'completed') ?? tasks[0];
      setSelectedTaskId(first.id);
      setProposedDue(first.due);
      setProposedPriority(Math.max(1, first.priority - 1));
      const altOwner = team.find(
        (m) => normalizeOwnerName(m.name) !== normalizeOwnerName(first.owner),
      );
      setProposedOwner(altOwner?.name ?? 'Unassigned');
    }
  }, [tasks, team, selectedTaskId]);

  const loadSavedScenarios = useCallback(async () => {
    setIsLoadingSaved(true);
    try {
      const res = await apiFetch('/api/simulations');
      const data = await parseJsonResponse<{ scenarios?: SimulationScenario[]; error?: string }>(
        res,
      );
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load saved scenarios.');
      }
      setSavedScenarios(data.scenarios ?? []);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to load scenarios.');
    } finally {
      setIsLoadingSaved(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadSavedScenarios();
  }, [loadSavedScenarios]);

  const selectedMember = useMemo(
    () => team.find((m) => m.id === memberId) ?? null,
    [team, memberId],
  );

  const memberActiveTasks = useMemo(() => {
    if (!selectedMember) return [];
    return tasks.filter(
      (t) =>
        normalizeOwnerName(t.owner) === normalizeOwnerName(selectedMember.name) &&
        t.status !== 'completed',
    );
  }, [tasks, selectedMember]);

  const selectedTask = useMemo(
    () => (selectedTaskId ? taskMap.get(selectedTaskId) ?? null : null),
    [taskMap, selectedTaskId],
  );

  const buildCurrentParameters = useCallback((): SimulationParameters => {
    if (scenarioType === 'employee_unavailability') {
      const filteredReassign: Record<string, string> = {};
      for (const [tid, owner] of Object.entries(proposedReassignments)) {
        if (owner && memberActiveTasks.some((t) => t.id === tid)) {
          filteredReassign[tid] = owner;
        }
      }
      return {
        memberId,
        memberName: selectedMember?.name,
        absenceDays: Number(absenceDays) || 5,
        absenceStartDate,
        proposedReassignments: filteredReassign,
      };
    }
    if (scenarioType === 'task_reassignment') {
      return {
        taskId: selectedTaskId,
        proposedOwner: proposedOwner || 'Unassigned',
      };
    }
    if (scenarioType === 'deadline_change') {
      return {
        taskId: selectedTaskId,
        proposedDue: proposedDue.trim(),
      };
    }
    if (scenarioType === 'new_task') {
      return {
        newTaskTitle: newTaskTitle.trim(),
        estimatedHours: Number(estimatedHours) || 8,
        priority: Number(newTaskPriority) || 3,
        deadline: newTaskDeadline.trim(),
        proposedOwner: newTaskOwner || 'Unassigned',
        ...(dependsOnTaskId ? { dependsOnTaskId } : {}),
      };
    }
    return {
      taskId: selectedTaskId,
      proposedPriority: Number(proposedPriority) || 1,
    };
  }, [
    scenarioType,
    memberId,
    selectedMember,
    absenceDays,
    absenceStartDate,
    proposedReassignments,
    memberActiveTasks,
    selectedTaskId,
    proposedOwner,
    proposedDue,
    newTaskTitle,
    estimatedHours,
    newTaskPriority,
    newTaskDeadline,
    newTaskOwner,
    dependsOnTaskId,
    proposedPriority,
  ]);

  const runPreview = useCallback(
    async (overrideType?: SimulationScenarioType, overrideParams?: SimulationParameters) => {
      const targetType = overrideType ?? scenarioType;
      const targetParams = overrideParams ?? buildCurrentParameters();
      setIsSimulating(true);
      setSimError(null);
      try {
        const res = await apiFetch('/api/simulations/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            scenarioType: targetType,
            parameters: targetParams,
          }),
        });
        const data = await parseJsonResponse<{
          result?: SimulationResultSnapshot;
          parameters?: SimulationParameters;
          touchesExecutiveTask?: boolean;
          error?: string;
        }>(res);
        if (!res.ok || !data.result) {
          throw new Error(data.error || 'Simulation preview failed.');
        }
        setPreviewResult(data.result);
        setPreviewParams(data.parameters ?? targetParams);
        setPreviewTouchesExec(Boolean(data.touchesExecutiveTask));
        if (!overrideParams) {
          setActiveLoadedScenarioName(null);
        }
      } catch (err) {
        setSimError(err instanceof Error ? err.message : 'Unable to run simulation preview.');
      } finally {
        setIsSimulating(false);
      }
    },
    [scenarioType, buildCurrentParameters],
  );

  const handleSelectTaskChange = (nextTaskId: string) => {
    setSelectedTaskId(nextTaskId);
    const t = taskMap.get(nextTaskId);
    if (t) {
      setProposedDue(t.due);
      setProposedPriority(Math.max(1, t.priority - 1));
      const alt = team.find((m) => normalizeOwnerName(m.name) !== normalizeOwnerName(t.owner));
      setProposedOwner(alt?.name ?? 'Unassigned');
    }
  };

  const handleShiftDeadline = (deltaDays: number) => {
    const baseIso =
      parseDueDateToIso(proposedDue) ??
      (selectedTask ? parseDueDateToIso(selectedTask.due) : null) ??
      new Date().toISOString().slice(0, 10);
    setProposedDue(addDaysToIso(baseIso, deltaDays));
  };

  const handleTryAlternative = (targetOwner?: string) => {
    if (!targetOwner) return;
    if (scenarioType === 'employee_unavailability') {
      // Find first uncovered active task and assign alternative
      const uncovered = memberActiveTasks.find((t) => !proposedReassignments[t.id]);
      const targetTask = uncovered ?? memberActiveTasks[0];
      if (!targetTask) return;
      const nextMap = { ...proposedReassignments, [targetTask.id]: targetOwner };
      setProposedReassignments(nextMap);
      const nextParams: SimulationParameters = {
        ...buildCurrentParameters(),
        proposedReassignments: nextMap,
      };
      void runPreview('employee_unavailability', nextParams);
      return;
    }
    if (scenarioType === 'task_reassignment') {
      setProposedOwner(targetOwner);
      const nextParams: SimulationParameters = {
        taskId: selectedTaskId,
        proposedOwner: targetOwner,
      };
      void runPreview('task_reassignment', nextParams);
      return;
    }
    if (scenarioType === 'new_task') {
      setNewTaskOwner(targetOwner);
      const nextParams: SimulationParameters = {
        ...buildCurrentParameters(),
        proposedOwner: targetOwner,
      };
      void runPreview('new_task', nextParams);
      return;
    }
    if (scenarioType === 'deadline_change' && selectedTaskId) {
      setScenarioType('task_reassignment');
      setProposedOwner(targetOwner);
      void runPreview('task_reassignment', {
        taskId: selectedTaskId,
        proposedOwner: targetOwner,
      });
    }
  };

  const openSaveDialog = () => {
    const defaultTitle =
      scenarioType === 'employee_unavailability'
        ? `${selectedMember?.name ?? 'Member'} ${absenceDays}d absence`
        : scenarioType === 'task_reassignment'
        ? `Reassign ${selectedTaskId} → ${proposedOwner}`
        : scenarioType === 'deadline_change'
        ? `Shift ${selectedTaskId} due → ${proposedDue}`
        : scenarioType === 'new_task'
        ? `Add "${newTaskTitle || 'New Task'}" (${estimatedHours}h)`
        : `Prioritize ${selectedTaskId} → #${proposedPriority}`;
    setScenarioName(defaultTitle);
    setScenarioDesc('');
    setSaveModalOpen(true);
  };

  const handleSaveScenario = async (e: FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      const params = previewParams ?? buildCurrentParameters();
      const res = await apiFetch('/api/simulations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: scenarioName.trim(),
          description: scenarioDesc.trim(),
          scenarioType,
          parameters: params,
        }),
      });
      const data = await parseJsonResponse<{ scenario?: SimulationScenario; error?: string }>(res);
      if (!res.ok || !data.scenario) {
        throw new Error(data.error || 'Failed to save scenario.');
      }
      setSaveModalOpen(false);
      setPreviewResult(data.scenario.result);
      setActiveLoadedScenarioName(data.scenario.name);
      onNotify(
        'success',
        `Saved scenario "${data.scenario.name}". Live workspace remains unchanged.`,
      );
      await loadSavedScenarios();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to save scenario.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleLoadSavedScenario = (sc: SimulationScenario) => {
    setScenarioType(sc.scenarioType);
    if (sc.scenarioType === 'employee_unavailability') {
      if (sc.parameters.memberId) setMemberId(sc.parameters.memberId);
      if (sc.parameters.absenceDays) setAbsenceDays(sc.parameters.absenceDays);
      if (sc.parameters.absenceStartDate) setAbsenceStartDate(sc.parameters.absenceStartDate);
      setProposedReassignments(sc.parameters.proposedReassignments ?? {});
    } else if (sc.scenarioType === 'task_reassignment') {
      if (sc.parameters.taskId) setSelectedTaskId(sc.parameters.taskId);
      if (sc.parameters.proposedOwner) setProposedOwner(sc.parameters.proposedOwner);
    } else if (sc.scenarioType === 'deadline_change') {
      if (sc.parameters.taskId) setSelectedTaskId(sc.parameters.taskId);
      if (sc.parameters.proposedDue) setProposedDue(sc.parameters.proposedDue);
    } else if (sc.scenarioType === 'new_task') {
      setNewTaskTitle(sc.parameters.newTaskTitle ?? '');
      setEstimatedHours(sc.parameters.estimatedHours ?? 8);
      setNewTaskPriority(sc.parameters.priority ?? 3);
      setNewTaskDeadline(sc.parameters.deadline ?? 'Dec 18');
      setNewTaskOwner(sc.parameters.proposedOwner ?? 'Unassigned');
      setDependsOnTaskId(sc.parameters.dependsOnTaskId ?? '');
    } else if (sc.scenarioType === 'priority_change') {
      if (sc.parameters.taskId) setSelectedTaskId(sc.parameters.taskId);
      if (sc.parameters.proposedPriority) setProposedPriority(sc.parameters.proposedPriority);
    }
    setPreviewResult(sc.result);
    setPreviewParams(sc.parameters);
    setActiveLoadedScenarioName(sc.name);
    setSimError(null);
    void runPreview(sc.scenarioType, sc.parameters);
  };

  const handleDeleteScenario = async (sc: SimulationScenario) => {
    try {
      const res = await apiFetch(`/api/simulations/${encodeURIComponent(sc.id)}`, {
        method: 'DELETE',
      });
      const data = await parseJsonResponse<{ deletedId?: string; error?: string }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Failed to delete scenario.');
      }
      setCompareIds((prev) => prev.filter((id) => id !== sc.id));
      onNotify('info', `Deleted scenario "${sc.name}".`);
      await loadSavedScenarios();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to delete scenario.');
    }
  };

  const handleToggleCompareId = (id: string) => {
    setCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((v) => v !== id);
      if (prev.length >= 5) {
        onNotify('info', 'You can compare up to 5 saved scenarios at once.');
        return prev;
      }
      return [...prev, id];
    });
  };

  const handleCompareSelected = async () => {
    if (compareIds.length < 2) {
      onNotify('info', 'Select at least 2 saved scenarios to compare.');
      return;
    }
    setIsComparing(true);
    try {
      const res = await apiFetch('/api/simulations/compare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenarioIds: compareIds }),
      });
      const data = await parseJsonResponse<{ comparisons?: ComparisonRow[]; error?: string }>(res);
      if (!res.ok || !data.comparisons) {
        throw new Error(data.error || 'Unable to compare scenarios.');
      }
      setComparisons(data.comparisons);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to compare scenarios.');
    } finally {
      setIsComparing(false);
    }
  };

  const handleConfirmApply = async () => {
    if (!applyTarget || !applyAcknowledged) return;
    setIsApplying(true);
    try {
      const res = await apiFetch(`/api/simulations/${encodeURIComponent(applyTarget.id)}/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmed: true }),
      });
      const data = await parseJsonResponse<{
        applied?: boolean;
        changes?: string[];
        scenario?: SimulationScenario;
        error?: string;
      }>(res);
      if (!res.ok || !data.applied) {
        throw new Error(data.error || 'Failed to apply simulation changes.');
      }
      setApplyTarget(null);
      setApplyAcknowledged(false);
      onNotify(
        'success',
        `Applied "${applyTarget.name}" to live workspace (${(data.changes ?? []).length} change${(data.changes ?? []).length === 1 ? '' : 's'}).`,
      );
      await Promise.all([loadSavedScenarios(), Promise.resolve(onWorkspaceMutated())]);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to apply scenario.');
    } finally {
      setIsApplying(false);
    }
  };

  const selectedTaskTouchesExec = Boolean(
    selectedTask?.approval ||
      (scenarioType === 'new_task' && dependsOnTaskId && taskMap.get(dependsOnTaskId)?.approval) ||
      (scenarioType === 'employee_unavailability' &&
        Object.keys(proposedReassignments).some((tid) => taskMap.get(tid)?.approval)),
  );

  return (
    <div className="flex flex-col gap-[20px]">
      <header className="flex flex-wrap items-center justify-between gap-[16px] border-b border-outline-variant pb-[16px]">
        <div className="flex flex-col gap-[4px]">
          <h1 className="font-headline text-[24px] leading-[30px] tracking-[-0.25px] font-semibold text-on-surface text-balance">
            What-If Business Simulator
          </h1>
          <p className="text-[13px] leading-[18px] text-on-surface-variant">
            Model staffing absences, reassignments, schedule shifts, new work, and priority changes against live company data without modifying live records until explicitly confirmed.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadSavedScenarios()}
          className="inline-flex items-center gap-[6px] px-[12px] py-[8px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[13px] font-semibold hover:bg-surface-bright whitespace-nowrap shrink-0"
        >
          <RefreshCw
            className={`w-[14px] h-[14px] ${isLoadingSaved ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh Scenarios</span>
        </button>
      </header>

      {/* Scenario Type Selector */}
      <section
        aria-label="Simulation scenario types"
        className="bg-surface-container border border-outline-variant rounded-[8px] p-[12px] flex flex-col gap-[10px]"
      >
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-[8px]">
          {SCENARIO_OPTIONS.map((opt) => {
            const active = scenarioType === opt.type;
            return (
              <button
                key={opt.type}
                type="button"
                onClick={() => {
                  setScenarioType(opt.type);
                  setSimError(null);
                }}
                className={`px-[12px] py-[10px] rounded-[6px] border text-left transition-colors duration-100 flex flex-col gap-[2px] ${
                  active
                    ? 'bg-primary text-on-primary border-primary'
                    : 'bg-surface-container-lowest text-on-surface-variant border-outline-variant hover:text-on-surface hover:bg-surface-container-high'
                }`}
              >
                <span className="font-label text-[12px] font-semibold">{opt.label}</span>
                <span className={`text-[11px] leading-[14px] ${active ? 'opacity-85' : 'text-outline'}`}>
                  {opt.shortLabel} model
                </span>
              </button>
            );
          })}
        </div>
        <p className="text-[12px] text-outline px-[2px]">
          {SCENARIO_OPTIONS.find((o) => o.type === scenarioType)?.hint}
        </p>
      </section>

      {/* Builder (Left 5 cols) + Simulation Result Preview (Right 7 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-[16px] items-start">
        <section className="lg:col-span-5 bg-surface-container border border-outline-variant rounded-[8px] p-[16px] flex flex-col gap-[14px]">
          <header className="border-b border-outline-variant pb-[10px] flex items-center justify-between gap-[8px]">
            <div className="flex items-center gap-[8px]">
              <FlaskConical className="w-[16px] h-[16px] text-primary" aria-hidden="true" />
              <h2 className="font-headline text-[16px] font-semibold text-on-surface">
                Scenario Parameters
              </h2>
            </div>
            <span className="font-mono text-[11px] text-outline">Non-mutating dry run</span>
          </header>

          {!isCeo && selectedTaskTouchesExec ? (
            <div className="bg-secondary-container/40 border border-secondary/40 rounded-[6px] p-[10px] text-[12px] text-on-secondary-container flex items-start gap-[8px]">
              <ShieldAlert className="w-[15px] h-[15px] text-secondary shrink-0 mt-[1px]" aria-hidden="true" />
              <span>
                This selection touches an executive-approval task. You may preview the impact, but only the CEO can apply changes affecting executive approvals.
              </span>
            </div>
          ) : null}

          {scenarioType === 'employee_unavailability' ? (
            <div className="flex flex-col gap-[12px]">
              <div className="flex flex-col gap-[5px]">
                <label htmlFor="sim-member" className="font-label text-[12px] font-semibold text-on-surface-variant">
                  Team Member
                </label>
                <select
                  id="sim-member"
                  value={memberId}
                  onChange={(e) => {
                    setMemberId(e.target.value);
                    setProposedReassignments({});
                  }}
                  className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] focus:border-primary focus:outline-none"
                >
                  {team.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} · {m.role} ({m.capacity}h cap)
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-[10px]">
                <div className="flex flex-col gap-[5px]">
                  <label htmlFor="sim-days" className="font-label text-[12px] font-semibold text-on-surface-variant">
                    Absence Duration (Days)
                  </label>
                  <input
                    id="sim-days"
                    type="number"
                    min={1}
                    max={60}
                    value={absenceDays}
                    onChange={(e) => setAbsenceDays(Math.max(1, Math.min(60, Number(e.target.value) || 1)))}
                    className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] font-mono tabular-nums focus:border-primary focus:outline-none"
                  />
                </div>
                <div className="flex flex-col gap-[5px]">
                  <label htmlFor="sim-start" className="font-label text-[12px] font-semibold text-on-surface-variant">
                    Start Date
                  </label>
                  <input
                    id="sim-start"
                    type="date"
                    value={absenceStartDate}
                    onChange={(e) => setAbsenceStartDate(e.target.value)}
                    className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] font-mono focus:border-primary focus:outline-none"
                  />
                </div>
              </div>

              <div className="border-t border-outline-variant pt-[10px] flex flex-col gap-[8px]">
                <div className="flex items-center justify-between gap-[8px]">
                  <span className="font-label text-[12px] font-semibold text-on-surface-variant">
                    Optional Coverage Reassignments ({memberActiveTasks.length} active)
                  </span>
                  {Object.keys(proposedReassignments).length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setProposedReassignments({})}
                      className="text-[11px] text-primary hover:underline"
                    >
                      Clear overrides
                    </button>
                  ) : null}
                </div>

                {memberActiveTasks.length === 0 ? (
                  <p className="text-[12px] text-outline">
                    {selectedMember?.name ?? 'Selected member'} currently has no active tasks.
                  </p>
                ) : (
                  <div className="flex flex-col gap-[8px] max-h-[220px] overflow-y-auto pr-[2px]">
                    {memberActiveTasks.map((t) => (
                      <div
                        key={t.id}
                        className="bg-surface-container-lowest border border-outline-variant rounded-[6px] p-[8px] flex flex-col gap-[5px]"
                      >
                        <div className="flex items-center justify-between gap-[8px] text-[11px] font-mono text-outline">
                          <span>
                            {t.id} · {t.hours}h · Due {t.due}
                          </span>
                          {t.approval ? <span className="text-secondary">Exec Gate</span> : null}
                        </div>
                        <div className="text-[12px] font-medium text-on-surface truncate">
                          {t.title}
                        </div>
                        <select
                          aria-label={`Coverage for ${t.id}`}
                          value={proposedReassignments[t.id] ?? ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setProposedReassignments((prev) => {
                              const next = { ...prev };
                              if (!val) delete next[t.id];
                              else next[t.id] = val;
                              return next;
                            });
                          }}
                          className="rounded-[5px] bg-surface-container text-on-surface border border-outline-variant px-[8px] py-[5px] text-[12px] focus:border-primary focus:outline-none"
                        >
                          <option value="">Leave uncovered (simulate delivery risk)</option>
                          {team
                            .filter((m) => m.id !== memberId)
                            .map((m) => (
                              <option key={m.id} value={m.name}>
                                Reassign → {m.name} ({m.department})
                              </option>
                            ))}
                        </select>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}

          {scenarioType === 'task_reassignment' ? (
            <div className="flex flex-col gap-[12px]">
              <div className="flex flex-col gap-[5px]">
                <label htmlFor="sim-reassign-task" className="font-label text-[12px] font-semibold text-on-surface-variant">
                  Task to Reassign
                </label>
                <select
                  id="sim-reassign-task"
                  value={selectedTaskId}
                  onChange={(e) => handleSelectTaskChange(e.target.value)}
                  className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] focus:border-primary focus:outline-none"
                >
                  {tasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.id} · {t.title} ({t.owner || 'Unassigned'}, {t.hours}h)
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-[5px]">
                <label htmlFor="sim-reassign-owner" className="font-label text-[12px] font-semibold text-on-surface-variant">
                  Proposed New Owner
                </label>
                <select
                  id="sim-reassign-owner"
                  value={proposedOwner}
                  onChange={(e) => setProposedOwner(e.target.value)}
                  className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] focus:border-primary focus:outline-none"
                >
                  <option value="Unassigned">Unassigned</option>
                  {team.map((m) => (
                    <option key={m.id} value={m.name}>
                      {m.name} · {m.department} ({m.capacity}h cap)
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : null}

          {scenarioType === 'deadline_change' ? (
            <div className="flex flex-col gap-[12px]">
              <div className="flex flex-col gap-[5px]">
                <label htmlFor="sim-due-task" className="font-label text-[12px] font-semibold text-on-surface-variant">
                  Task to Reschedule
                </label>
                <select
                  id="sim-due-task"
                  value={selectedTaskId}
                  onChange={(e) => handleSelectTaskChange(e.target.value)}
                  className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] focus:border-primary focus:outline-none"
                >
                  {tasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.id} · {t.title} (Due {t.due})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-[6px]">
                <label htmlFor="sim-due-input" className="font-label text-[12px] font-semibold text-on-surface-variant">
                  Proposed Deadline (Current: {selectedTask?.due ?? '—'})
                </label>
                <input
                  id="sim-due-input"
                  type="text"
                  value={proposedDue}
                  onChange={(e) => setProposedDue(e.target.value)}
                  placeholder="e.g. 2026-12-20 or Dec 20"
                  className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] font-mono focus:border-primary focus:outline-none"
                />
                <div className="flex flex-wrap gap-[6px]">
                  <button
                    type="button"
                    onClick={() => handleShiftDeadline(-3)}
                    className="px-[8px] py-[4px] rounded-[5px] bg-surface-container-high text-on-surface-variant border border-outline-variant text-[11px] font-mono hover:text-on-surface"
                  >
                    -3 days
                  </button>
                  <button
                    type="button"
                    onClick={() => handleShiftDeadline(3)}
                    className="px-[8px] py-[4px] rounded-[5px] bg-surface-container-high text-on-surface-variant border border-outline-variant text-[11px] font-mono hover:text-on-surface"
                  >
                    +3 days
                  </button>
                  <button
                    type="button"
                    onClick={() => handleShiftDeadline(7)}
                    className="px-[8px] py-[4px] rounded-[5px] bg-surface-container-high text-on-surface-variant border border-outline-variant text-[11px] font-mono hover:text-on-surface"
                  >
                    +7 days
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {scenarioType === 'new_task' ? (
            <div className="flex flex-col gap-[12px]">
              <div className="flex flex-col gap-[5px]">
                <label htmlFor="sim-new-title" className="font-label text-[12px] font-semibold text-on-surface-variant">
                  Hypothetical Task Title
                </label>
                <input
                  id="sim-new-title"
                  type="text"
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  placeholder="e.g. Q1 Security Compliance Rollout"
                  className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] focus:border-primary focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-3 gap-[8px]">
                <div className="flex flex-col gap-[5px]">
                  <label htmlFor="sim-new-hours" className="font-label text-[12px] font-semibold text-on-surface-variant">
                    Hours
                  </label>
                  <input
                    id="sim-new-hours"
                    type="number"
                    min={0.5}
                    max={200}
                    step={0.5}
                    value={estimatedHours}
                    onChange={(e) => setEstimatedHours(Number(e.target.value) || 1)}
                    className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] font-mono tabular-nums focus:border-primary focus:outline-none"
                  />
                </div>
                <div className="flex flex-col gap-[5px]">
                  <label htmlFor="sim-new-priority" className="font-label text-[12px] font-semibold text-on-surface-variant">
                    Priority #
                  </label>
                  <input
                    id="sim-new-priority"
                    type="number"
                    min={1}
                    max={99}
                    value={newTaskPriority}
                    onChange={(e) => setNewTaskPriority(Number(e.target.value) || 1)}
                    className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] font-mono tabular-nums focus:border-primary focus:outline-none"
                  />
                </div>
                <div className="flex flex-col gap-[5px]">
                  <label htmlFor="sim-new-due" className="font-label text-[12px] font-semibold text-on-surface-variant">
                    Deadline
                  </label>
                  <input
                    id="sim-new-due"
                    type="text"
                    value={newTaskDeadline}
                    onChange={(e) => setNewTaskDeadline(e.target.value)}
                    placeholder="Dec 18"
                    className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] font-mono focus:border-primary focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-[5px]">
                <label htmlFor="sim-new-owner" className="font-label text-[12px] font-semibold text-on-surface-variant">
                  Proposed Owner
                </label>
                <select
                  id="sim-new-owner"
                  value={newTaskOwner}
                  onChange={(e) => setNewTaskOwner(e.target.value)}
                  className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] focus:border-primary focus:outline-none"
                >
                  <option value="Unassigned">Unassigned</option>
                  {team.map((m) => (
                    <option key={m.id} value={m.name}>
                      {m.name} · {m.department} ({m.capacity}h cap)
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-[5px]">
                <label htmlFor="sim-new-dep" className="font-label text-[12px] font-semibold text-on-surface-variant">
                  Optional Prerequisite Task
                </label>
                <select
                  id="sim-new-dep"
                  value={dependsOnTaskId}
                  onChange={(e) => setDependsOnTaskId(e.target.value)}
                  className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] focus:border-primary focus:outline-none"
                >
                  <option value="">None (independent task)</option>
                  {tasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.id} · {t.title} ({t.status})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : null}

          {scenarioType === 'priority_change' ? (
            <div className="flex flex-col gap-[12px]">
              <div className="flex flex-col gap-[5px]">
                <label htmlFor="sim-prio-task" className="font-label text-[12px] font-semibold text-on-surface-variant">
                  Task
                </label>
                <select
                  id="sim-prio-task"
                  value={selectedTaskId}
                  onChange={(e) => handleSelectTaskChange(e.target.value)}
                  className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] focus:border-primary focus:outline-none"
                >
                  {tasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.id} · {t.title} (Priority #{t.priority})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-[5px]">
                <label htmlFor="sim-prio-val" className="font-label text-[12px] font-semibold text-on-surface-variant">
                  Proposed Priority Rank (Current: #{selectedTask?.priority ?? '—'}; 1 = Highest)
                </label>
                <input
                  id="sim-prio-val"
                  type="number"
                  min={1}
                  max={99}
                  value={proposedPriority}
                  onChange={(e) => setProposedPriority(Math.max(1, Number(e.target.value) || 1))}
                  className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] font-mono tabular-nums focus:border-primary focus:outline-none"
                />
              </div>
            </div>
          ) : null}

          {simError ? (
            <div
              role="alert"
              className="bg-error-container text-on-error-container border border-error/30 rounded-[6px] p-[10px] text-[12px] flex items-center gap-[8px]"
            >
              <AlertCircle className="w-[14px] h-[14px] shrink-0" aria-hidden="true" />
              <span>{simError}</span>
            </div>
          ) : null}

          <div className="border-t border-outline-variant pt-[12px] flex flex-wrap items-center justify-between gap-[8px]">
            <button
              type="button"
              disabled={isSimulating}
              onClick={() => void runPreview()}
              className="inline-flex items-center gap-[6px] px-[14px] py-[8px] rounded-[6px] bg-primary text-on-primary font-label text-[13px] font-semibold hover:bg-primary-container hover:text-on-primary-container disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="w-[14px] h-[14px]" aria-hidden="true" />
              <span>{isSimulating ? 'Simulating...' : 'Run Simulation Preview'}</span>
            </button>

            <button
              type="button"
              disabled={isSimulating || !previewResult}
              onClick={openSaveDialog}
              className="inline-flex items-center gap-[6px] px-[12px] py-[8px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[13px] font-semibold hover:bg-surface-bright disabled:opacity-45 whitespace-nowrap"
            >
              <Save className="w-[14px] h-[14px]" aria-hidden="true" />
              <span>Save Scenario</span>
            </button>
          </div>
        </section>

        {/* Preview Panel (Right 7 cols) */}
        <section className="lg:col-span-7 bg-surface-container border border-outline-variant rounded-[8px] p-[16px] flex flex-col gap-[14px]">
          <header className="flex flex-wrap items-center justify-between gap-[8px] border-b border-outline-variant pb-[10px]">
            <div className="flex items-center gap-[8px]">
              <Sparkles className="w-[16px] h-[16px] text-secondary" aria-hidden="true" />
              <h2 className="font-headline text-[16px] font-semibold text-on-surface">
                {activeLoadedScenarioName
                  ? `Preview: ${activeLoadedScenarioName}`
                  : 'Simulated Impact Analysis'}
              </h2>
            </div>

            <span className="inline-flex items-center gap-[5px] px-[8px] py-[3px] rounded-[4px] bg-secondary-container/70 text-on-secondary-container font-label text-[11px] font-semibold uppercase tracking-[0.4px]">
              SIMULATED PREVIEW · LIVE DATA UNCHANGED
            </span>
          </header>

          {!previewResult ? (
            <div className="py-[48px] px-[16px] text-center flex flex-col items-center gap-[10px]">
              <FlaskConical className="w-[24px] h-[24px] text-outline" aria-hidden="true" />
              <p className="text-[13px] text-on-surface-variant max-w-[440px]">
                Configure any scenario parameter on the left and click <strong className="text-on-surface">Run Simulation Preview</strong> to inspect before/after workload shifts, dependency conflicts, and capacity risks.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-[16px]">
              {previewTouchesExec && !isCeo ? (
                <div className="bg-secondary-container/40 border border-secondary/40 rounded-[6px] p-[10px] text-[12px] text-on-secondary-container">
                  Preview includes an executive-approval task; saving is permitted for modeling, while applying requires CEO authorization.
                </div>
              ) : null}

              {/* Before vs Proposed Summary Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 bg-surface-container-lowest border border-outline-variant rounded-[8px] divide-y sm:divide-y-0 sm:divide-x divide-outline-variant">
                <div className="p-[12px] flex flex-col gap-[2px]">
                  <span className="font-label text-[11px] text-outline">Avg Utilization</span>
                  <div className="flex items-baseline gap-[6px] font-mono tabular-nums">
                    <span className="text-[14px] text-outline">
                      {previewResult.baselineSummary.averageUtilization}%
                    </span>
                    <ArrowRight className="w-[12px] h-[12px] text-outline" aria-hidden="true" />
                    <span className="text-[18px] font-semibold text-on-surface">
                      {previewResult.proposedSummary.averageUtilization}%
                    </span>
                  </div>
                </div>

                <div className="p-[12px] flex flex-col gap-[2px]">
                  <span className="font-label text-[11px] text-outline">Overloaded Members</span>
                  <div className="flex items-baseline gap-[6px] font-mono tabular-nums">
                    <span className="text-[14px] text-outline">
                      {previewResult.baselineSummary.overloadedCount}
                    </span>
                    <ArrowRight className="w-[12px] h-[12px] text-outline" aria-hidden="true" />
                    <span
                      className={`text-[18px] font-semibold ${
                        previewResult.proposedSummary.overloadedCount > 0
                          ? 'text-error'
                          : 'text-success'
                      }`}
                    >
                      {previewResult.proposedSummary.overloadedCount}
                    </span>
                  </div>
                </div>

                <div className="p-[12px] flex flex-col gap-[2px]">
                  <span className="font-label text-[11px] text-outline">Blocked Tasks</span>
                  <div className="flex items-baseline gap-[6px] font-mono tabular-nums">
                    <span className="text-[14px] text-outline">
                      {previewResult.baselineSummary.blockedCount}
                    </span>
                    <ArrowRight className="w-[12px] h-[12px] text-outline" aria-hidden="true" />
                    <span
                      className={`text-[18px] font-semibold ${
                        previewResult.proposedSummary.blockedCount >
                        previewResult.baselineSummary.blockedCount
                          ? 'text-secondary'
                          : 'text-on-surface'
                      }`}
                    >
                      {previewResult.proposedSummary.blockedCount}
                    </span>
                  </div>
                </div>

                <div className="p-[12px] flex flex-col gap-[2px]">
                  <span className="font-label text-[11px] text-outline">Schedule / Cap Risks</span>
                  <div className="font-mono tabular-nums text-[18px] font-semibold text-error">
                    {previewResult.deadlineConflicts.length}
                  </div>
                </div>
              </div>

              {/* Honest Feasibility Warning */}
              {previewResult.feasibilityWarning ? (
                <div
                  role="alert"
                  className="bg-error-container/70 text-on-error-container border border-error/40 rounded-[6px] p-[12px] flex items-start gap-[10px] text-[13px]"
                >
                  <AlertTriangle className="w-[16px] h-[16px] text-error shrink-0 mt-[2px]" aria-hidden="true" />
                  <div className="flex flex-col gap-[4px]">
                    <span className="font-semibold">Feasibility Risk Detected</span>
                    <span>{previewResult.feasibilityWarning}</span>
                  </div>
                </div>
              ) : (
                <div className="bg-success-container/40 text-on-success-container border border-success/30 rounded-[6px] p-[10px] flex items-center gap-[8px] text-[12px]">
                  <CheckCircle2 className="w-[15px] h-[15px] text-success shrink-0" aria-hidden="true" />
                  <span>No member overloads or dependency date conflicts detected in this simulated scenario.</span>
                </div>
              )}

              {/* Before vs After Team Workload Chart */}
              <div className="flex flex-col gap-[8px]">
                <div className="flex items-center justify-between gap-[8px]">
                  <span className="font-label text-[12px] font-semibold text-on-surface-variant flex items-center gap-[6px]">
                    <Users className="w-[14px] h-[14px] text-primary" aria-hidden="true" />
                    <span>Team Workload: Current vs Proposed</span>
                  </span>
                  <span className="text-[11px] text-outline font-mono">
                    Grey = current · Highlighted = simulated
                  </span>
                </div>

                <div className="flex flex-col gap-[8px] bg-surface-container-lowest border border-outline-variant rounded-[8px] p-[12px]">
                  {previewResult.memberDeltas.map((m) => {
                    const beforeBar = Math.min(100, m.beforeUtilization);
                    const afterBar =
                      m.statusAfter === 'unavailable' ? 0 : Math.min(100, m.afterUtilization);
                    const barColor =
                      m.statusAfter === 'overloaded'
                        ? 'bg-error'
                        : m.statusAfter === 'near_cap'
                        ? 'bg-secondary'
                        : 'bg-primary';
                    const statusLabel =
                      m.statusAfter === 'unavailable'
                        ? 'Unavailable'
                        : m.statusAfter === 'overloaded'
                        ? 'Overloaded'
                        : m.statusAfter === 'near_cap'
                        ? 'Near cap'
                        : 'Healthy';

                    return (
                      <div key={m.id} className="flex flex-col gap-[4px]">
                        <div className="flex flex-wrap items-center justify-between gap-[8px] text-[12px]">
                          <div className="flex items-center gap-[8px] min-w-0">
                            <span className="font-medium text-on-surface truncate">{m.name}</span>
                            <span className="text-[11px] text-outline truncate">
                              {m.department}
                            </span>
                            {m.statusAfter === 'unavailable' ? (
                              <span className="inline-flex items-center gap-[3px] text-[11px] font-semibold text-error">
                                <UserMinus className="w-[12px] h-[12px]" aria-hidden="true" />
                                {statusLabel}
                              </span>
                            ) : (
                              <span
                                className={`text-[11px] font-semibold ${
                                  m.statusAfter === 'overloaded'
                                    ? 'text-error'
                                    : m.statusAfter === 'near_cap'
                                    ? 'text-secondary'
                                    : 'text-success'
                                }`}
                              >
                                {statusLabel}
                              </span>
                            )}
                          </div>

                          <div className="font-mono text-[11px] text-on-surface-variant tabular-nums flex items-center gap-[8px]">
                            <span>
                              {m.beforeHours}h → {m.afterHours}h / {m.capacity}h
                            </span>
                            <span>
                              ({m.beforeUtilization}% →{' '}
                              {m.statusAfter === 'unavailable' && m.afterHours > 0
                                ? 'No Cap'
                                : `${m.afterUtilization}%`}
                              )
                            </span>
                            {m.deltaUtilization !== 0 && m.statusAfter !== 'unavailable' ? (
                              <span
                                className={
                                  m.deltaUtilization > 0 ? 'text-secondary' : 'text-success'
                                }
                              >
                                {m.deltaUtilization > 0 ? `+${m.deltaUtilization}%` : `${m.deltaUtilization}%`}
                              </span>
                            ) : null}
                            <span className="text-outline">
                              {m.availableCapacityAfter}h free
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-col gap-[3px]">
                          <div className="w-full h-[5px] bg-surface-container rounded-[3px] overflow-hidden">
                            <div
                              className="h-full bg-outline/50 transition-all"
                              style={{ width: `${beforeBar}%` }}
                            />
                          </div>
                          <div className="w-full h-[6px] bg-surface-container rounded-[3px] overflow-hidden">
                            <div
                              className={`h-full transition-all ${barColor}`}
                              style={{ width: `${afterBar}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Affected Tasks, Dependency Impacts & Conflicts */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-[12px]">
                <div className="bg-surface-container-lowest border border-outline-variant rounded-[8px] p-[12px] flex flex-col gap-[8px]">
                  <span className="font-label text-[12px] font-semibold text-on-surface-variant">
                    Affected Tasks ({previewResult.affectedTasks.length})
                  </span>
                  {previewResult.affectedTasks.length === 0 ? (
                    <p className="text-[12px] text-outline">No tasks directly modified.</p>
                  ) : (
                    <ul className="flex flex-col gap-[6px]">
                      {previewResult.affectedTasks.map((at, idx) => (
                        <li
                          key={`${at.taskId}-${idx}`}
                          className="border border-outline-variant rounded-[6px] p-[8px] bg-surface-container flex flex-col gap-[3px]"
                        >
                          <div className="flex items-center justify-between gap-[6px] font-mono text-[11px] text-outline">
                            <span>{at.taskId}</span>
                            <span>{at.hours}h</span>
                          </div>
                          <div className="text-[12px] font-medium text-on-surface">{at.title}</div>
                          <div className="text-[11px] text-on-surface-variant">{at.detail}</div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="bg-surface-container-lowest border border-outline-variant rounded-[8px] p-[12px] flex flex-col gap-[8px]">
                  <span className="font-label text-[12px] font-semibold text-on-surface-variant flex items-center gap-[5px]">
                    <CalendarClock className="w-[13px] h-[13px] text-secondary" aria-hidden="true" />
                    <span>
                      Conflicts &amp; Dependency Impact (
                      {previewResult.deadlineConflicts.length + previewResult.dependencyImpacts.length})
                    </span>
                  </span>
                  {previewResult.deadlineConflicts.length === 0 &&
                  previewResult.dependencyImpacts.length === 0 ? (
                    <p className="text-[12px] text-outline">
                      No deadline collisions or downstream dependency impacts detected.
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-[6px]">
                      {previewResult.deadlineConflicts.map((msg, i) => (
                        <li
                          key={`conf-${i}`}
                          className="border border-error/30 bg-error-container/30 rounded-[6px] p-[8px] text-[12px] text-on-error-container"
                        >
                          {msg}
                        </li>
                      ))}
                      {previewResult.dependencyImpacts.map((imp, i) => (
                        <li
                          key={`dep-${imp.taskId}-${i}`}
                          className="border border-secondary/35 bg-surface-container rounded-[6px] p-[8px] flex flex-col gap-[2px]"
                        >
                          <div className="font-mono text-[11px] text-secondary">
                            {imp.prerequisiteTaskId} → {imp.taskId} ({imp.severity})
                          </div>
                          <div className="text-[12px] text-on-surface-variant">{imp.detail}</div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {/* Alternatives */}
              {previewResult.alternatives.length > 0 ? (
                <div className="bg-surface-container-lowest border border-outline-variant rounded-[8px] p-[12px] flex flex-col gap-[8px]">
                  <span className="font-label text-[12px] font-semibold text-on-surface-variant">
                    Suggested Rebalancing Alternatives
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-[8px]">
                    {previewResult.alternatives.map((alt, i) => (
                      <div
                        key={`alt-${i}`}
                        className="border border-outline-variant rounded-[6px] p-[10px] bg-surface-container flex flex-col justify-between gap-[8px]"
                      >
                        <div className="flex flex-col gap-[3px]">
                          <span className="text-[12px] font-semibold text-on-surface">
                            {alt.label}
                          </span>
                          <span className="text-[11px] text-on-surface-variant">
                            {alt.rationale}
                          </span>
                        </div>
                        {alt.targetOwner ? (
                          <button
                            type="button"
                            onClick={() => handleTryAlternative(alt.targetOwner)}
                            className="self-start px-[8px] py-[4px] rounded-[5px] bg-primary text-on-primary font-label text-[11px] font-semibold hover:bg-primary-container"
                          >
                            Test in Preview
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </section>
      </div>

      {/* Saved Scenarios & Multi-Scenario Comparison */}
      <section className="bg-surface-container border border-outline-variant rounded-[8px] p-[16px] flex flex-col gap-[14px]">
        <header className="flex flex-wrap items-center justify-between gap-[12px] border-b border-outline-variant pb-[10px]">
          <div className="flex items-center gap-[8px]">
            <Layers className="w-[16px] h-[16px] text-primary" aria-hidden="true" />
            <h2 className="font-headline text-[16px] font-semibold text-on-surface">
              Saved Scenarios ({savedScenarios.length})
            </h2>
          </div>

          <div className="flex items-center gap-[8px]">
            {compareIds.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setCompareIds([]);
                  setComparisons(null);
                }}
                className="px-[10px] py-[6px] rounded-[6px] bg-surface-container-high text-on-surface-variant border border-outline-variant font-label text-[12px] font-semibold"
              >
                Clear ({compareIds.length})
              </button>
            ) : null}
            <button
              type="button"
              disabled={compareIds.length < 2 || isComparing}
              onClick={() => void handleCompareSelected()}
              className="inline-flex items-center gap-[6px] px-[12px] py-[7px] rounded-[6px] bg-primary text-on-primary font-label text-[12px] font-semibold disabled:opacity-45 hover:bg-primary-container"
            >
              <GitCompare className="w-[14px] h-[14px]" aria-hidden="true" />
              <span>
                {isComparing ? 'Comparing...' : `Compare Selected (${compareIds.length})`}
              </span>
            </button>
          </div>
        </header>

        {savedScenarios.length === 0 ? (
          <p className="text-[13px] text-on-surface-variant py-[12px]">
            No saved scenarios yet. Run a simulation preview above and click <strong className="text-on-surface">Save Scenario</strong> to store it for comparison or explicit approval.
          </p>
        ) : (
          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-outline-variant bg-surface-container-lowest">
                  <th className="px-[10px] py-[9px] font-label text-[11px] font-semibold text-outline">
                    Compare
                  </th>
                  <th className="px-[10px] py-[9px] font-label text-[11px] font-semibold text-outline">
                    Scenario
                  </th>
                  <th className="px-[10px] py-[9px] font-label text-[11px] font-semibold text-outline">
                    Type
                  </th>
                  <th className="px-[10px] py-[9px] font-label text-[11px] font-semibold text-outline">
                    Projected Impact
                  </th>
                  <th className="px-[10px] py-[9px] font-label text-[11px] font-semibold text-outline">
                    Status
                  </th>
                  <th className="px-[10px] py-[9px] font-label text-[11px] font-semibold text-outline text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant">
                {savedScenarios.map((sc) => {
                  const checked = compareIds.includes(sc.id);
                  const propSummary = sc.result?.proposedSummary;
                  return (
                    <tr key={sc.id} className="hover:bg-surface-container-low">
                      <td className="px-[10px] py-[10px]">
                        <input
                          type="checkbox"
                          aria-label={`Select ${sc.name} for comparison`}
                          checked={checked}
                          onChange={() => handleToggleCompareId(sc.id)}
                          className="accent-primary"
                        />
                      </td>
                      <td className="px-[10px] py-[10px]">
                        <div className="text-[13px] font-semibold text-on-surface">{sc.name}</div>
                        <div className="font-mono text-[11px] text-outline">
                          {sc.id} · by {sc.createdByName} ({sc.createdByRole.toUpperCase()})
                        </div>
                      </td>
                      <td className="px-[10px] py-[10px] text-[12px] text-on-surface-variant whitespace-nowrap">
                        {scenarioTypeLabel(sc.scenarioType)}
                      </td>
                      <td className="px-[10px] py-[10px] font-mono text-[12px] text-on-surface-variant tabular-nums">
                        {propSummary
                          ? `Avg ${propSummary.averageUtilization}% · ${propSummary.overloadedCount} overloaded · ${(sc.result?.deadlineConflicts ?? []).length} conflicts`
                          : '—'}
                      </td>
                      <td className="px-[10px] py-[10px] whitespace-nowrap">
                        {sc.status === 'applied' ? (
                          <span className="text-success font-label text-[12px] font-semibold">
                            Applied
                          </span>
                        ) : (
                          <span className="text-secondary font-label text-[12px] font-semibold">
                            Draft (Not applied)
                          </span>
                        )}
                      </td>
                      <td className="px-[10px] py-[10px] text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-[6px]">
                          <button
                            type="button"
                            onClick={() => handleLoadSavedScenario(sc)}
                            className="px-[9px] py-[5px] rounded-[5px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[11px] font-semibold hover:bg-surface-bright"
                          >
                            Preview
                          </button>

                          {sc.status === 'draft' ? (
                            <button
                              type="button"
                              onClick={() => {
                                setApplyTarget(sc);
                                setApplyAcknowledged(false);
                              }}
                              className="px-[9px] py-[5px] rounded-[5px] bg-success-container text-on-success-container border border-success/30 font-label text-[11px] font-semibold hover:opacity-90"
                            >
                              Apply...
                            </button>
                          ) : null}

                          <button
                            type="button"
                            aria-label={`Delete scenario ${sc.name}`}
                            onClick={() => void handleDeleteScenario(sc)}
                            className="p-[5px] rounded-[5px] bg-surface-container-high text-error border border-outline-variant hover:bg-error-container"
                          >
                            <Trash2 className="w-[13px] h-[13px]" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Comparison Results */}
        {comparisons && comparisons.length >= 2 ? (
          <div className="border-t border-outline-variant pt-[14px] flex flex-col gap-[12px]">
            <div className="flex items-center justify-between gap-[8px]">
              <h3 className="font-headline text-[15px] font-semibold text-on-surface">
                Side-by-Side Scenario Comparison (Re-evaluated Against Live Workspace)
              </h3>
              <button
                type="button"
                onClick={() => setComparisons(null)}
                className="text-[12px] text-outline hover:text-on-surface"
              >
                Hide comparison
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-[10px]">
              {comparisons.map((c) => (
                <div
                  key={c.scenarioId}
                  className="bg-surface-container-lowest border border-outline-variant rounded-[8px] p-[12px] flex flex-col gap-[8px]"
                >
                  <div className="flex items-start justify-between gap-[8px]">
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-on-surface truncate">
                        {c.name}
                      </div>
                      <div className="font-mono text-[11px] text-outline">
                        {scenarioTypeLabel(c.scenarioType)}
                      </div>
                    </div>
                    <span
                      className={`font-label text-[11px] font-semibold ${
                        c.deadlineConflictsCount > 0 || c.overloadedMembersCount > 0
                          ? 'text-error'
                          : 'text-success'
                      }`}
                    >
                      {c.deadlineConflictsCount > 0 || c.overloadedMembersCount > 0
                        ? 'At Risk'
                        : 'Feasible'}
                    </span>
                  </div>

                  <div className="flex flex-col gap-[4px] font-mono text-[11px] tabular-nums">
                    <div className="flex justify-between">
                      <span className="text-outline">Avg Utilization</span>
                      <span className="text-on-surface">{c.averageUtilizationAfter}%</span>
                    </div>
                    <div className="w-full h-[5px] bg-surface-container rounded-[3px] overflow-hidden">
                      <div
                        className="h-full bg-primary"
                        style={{ width: `${Math.min(100, c.averageUtilizationAfter)}%` }}
                      />
                    </div>
                    <div className="flex justify-between pt-[3px]">
                      <span className="text-outline">Peak Member Load</span>
                      <span className={c.peakUtilizationAfter >= 100 ? 'text-error' : 'text-on-surface'}>
                        {c.peakUtilizationAfter}%
                      </span>
                    </div>
                    <div className="w-full h-[5px] bg-surface-container rounded-[3px] overflow-hidden">
                      <div
                        className={`h-full ${c.peakUtilizationAfter >= 100 ? 'bg-error' : 'bg-secondary'}`}
                        style={{ width: `${Math.min(100, c.peakUtilizationAfter)}%` }}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-[6px] pt-[4px] border-t border-outline-variant text-[11px] font-mono tabular-nums text-on-surface-variant">
                    <span>Overloaded: {c.overloadedMembersCount}</span>
                    <span>Blocked: {c.blockedCountAfter}</span>
                    <span>Affected tasks: {c.affectedTasksCount}</span>
                    <span>Conflicts: {c.deadlineConflictsCount}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      {/* Save Scenario Modal */}
      {saveModalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="save-sim-title"
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-[16px]"
          onClick={() => setSaveModalOpen(false)}
        >
          <div
            className="w-full max-w-[460px] bg-surface-container border border-outline-variant rounded-[8px] p-[20px] flex flex-col gap-[14px]"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="flex items-center justify-between gap-[8px] border-b border-outline-variant pb-[10px]">
              <h2 id="save-sim-title" className="font-headline text-[18px] font-semibold text-on-surface">
                Save Simulation Scenario
              </h2>
              <button
                type="button"
                onClick={() => setSaveModalOpen(false)}
                aria-label="Close save modal"
                className="p-[4px] rounded-[4px] text-outline hover:text-on-surface"
              >
                <X className="w-[16px] h-[16px]" aria-hidden="true" />
              </button>
            </header>

            <form onSubmit={(e) => void handleSaveScenario(e)} className="flex flex-col gap-[12px]">
              <p className="text-[12px] text-on-surface-variant">
                Saving stores this scenario snapshot for comparison. Live workspace tasks and team records will not be altered.
              </p>

              <div className="flex flex-col gap-[5px]">
                <label htmlFor="save-sc-name" className="font-label text-[12px] font-semibold text-on-surface-variant">
                  Scenario Name
                </label>
                <input
                  id="save-sc-name"
                  type="text"
                  required
                  minLength={2}
                  value={scenarioName}
                  onChange={(e) => setScenarioName(e.target.value)}
                  className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] focus:border-primary focus:outline-none"
                />
              </div>

              <div className="flex flex-col gap-[5px]">
                <label htmlFor="save-sc-desc" className="font-label text-[12px] font-semibold text-on-surface-variant">
                  Notes / Assumptions (Optional)
                </label>
                <textarea
                  id="save-sc-desc"
                  rows={2}
                  value={scenarioDesc}
                  onChange={(e) => setScenarioDesc(e.target.value)}
                  className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] focus:border-primary focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-[8px] pt-[6px]">
                <button
                  type="button"
                  onClick={() => setSaveModalOpen(false)}
                  className="px-[12px] py-[7px] rounded-[6px] bg-surface-container-high text-on-surface-variant border border-outline-variant font-label text-[12px] font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-[14px] py-[7px] rounded-[6px] bg-primary text-on-primary font-label text-[12px] font-semibold disabled:opacity-50"
                >
                  {isSaving ? 'Saving...' : 'Save Scenario'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Explicit Confirmation Modal Before Applying Simulation */}
      {applyTarget ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="apply-sim-title"
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-[16px]"
          onClick={() => setApplyTarget(null)}
        >
          <div
            className="w-full max-w-[520px] bg-surface-container border border-outline-variant rounded-[8px] p-[20px] flex flex-col gap-[14px]"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="flex items-center justify-between gap-[8px] border-b border-outline-variant pb-[10px]">
              <h2 id="apply-sim-title" className="font-headline text-[18px] font-semibold text-on-surface">
                Confirm Live Workspace Update
              </h2>
              <button
                type="button"
                onClick={() => setApplyTarget(null)}
                aria-label="Close apply confirmation"
                className="p-[4px] rounded-[4px] text-outline hover:text-on-surface"
              >
                <X className="w-[16px] h-[16px]" aria-hidden="true" />
              </button>
            </header>

            <p className="text-[13px] text-on-surface-variant">
              Applying <strong className="text-on-surface">{applyTarget.name}</strong> will permanently update live workspace records and record activity &amp; audit log entries:
            </p>

            <ul className="bg-surface-container-lowest border border-outline-variant rounded-[6px] p-[12px] flex flex-col gap-[6px] text-[12px] text-on-surface-variant max-h-[200px] overflow-y-auto">
              {(applyTarget.result?.affectedTasks ?? []).length === 0 ? (
                <li>Updates absence tracker to {applyTarget.parameters.memberName ?? 'selected member'}.</li>
              ) : (
                applyTarget.result.affectedTasks.map((t, i) => (
                  <li key={`${t.taskId}-${i}`} className="flex items-start gap-[6px]">
                    <Plus className="w-[13px] h-[13px] text-primary shrink-0 mt-[2px]" aria-hidden="true" />
                    <span>
                      <strong className="font-mono text-on-surface">{t.taskId}</strong>: {t.detail}
                    </span>
                  </li>
                ))
              )}
            </ul>

            <label className="inline-flex items-start gap-[8px] text-[12px] text-on-surface cursor-pointer select-none">
              <input
                type="checkbox"
                checked={applyAcknowledged}
                onChange={(e) => setApplyAcknowledged(e.target.checked)}
                className="accent-primary mt-[2px]"
              />
              <span>
                I confirm these changes should be applied to the live workspace database.
              </span>
            </label>

            <div className="flex items-center justify-end gap-[8px] pt-[6px]">
              <button
                type="button"
                onClick={() => setApplyTarget(null)}
                className="px-[12px] py-[7px] rounded-[6px] bg-surface-container-high text-on-surface-variant border border-outline-variant font-label text-[12px] font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!applyAcknowledged || isApplying}
                onClick={() => void handleConfirmApply()}
                className="px-[14px] py-[7px] rounded-[6px] bg-success-container text-on-success-container border border-success/40 font-label text-[12px] font-semibold disabled:opacity-45"
              >
                {isApplying ? 'Applying...' : 'Confirm & Apply Changes'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
