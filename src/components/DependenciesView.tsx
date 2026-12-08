import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Edit3,
  GitBranch,
  Link2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  DependencyGraphSummary,
  ProjectRiskItem,
  TaskDependency,
  TaskDependencyState,
  TaskItem,
  TaskStatus,
} from '../types/brief';
import { apiFetch, parseJsonResponse } from '../utils/api';

interface DependenciesViewProps {
  currentUser: AuthUser;
  syncRevision?: number;
  onNotify: (tone: 'info' | 'success' | 'error', message: string) => void;
  onTaskMutated: () => Promise<void> | void;
  onInspectTask?: (taskId: string) => void;
}

interface DependenciesApiResponse {
  dependencies: TaskDependency[];
  tasks: TaskItem[];
  taskStates: Record<string, TaskDependencyState>;
  risks: ProjectRiskItem[];
  clusters: Array<{ id: string; taskIds: string[]; blockedTaskIds: string[] }>;
  summary: DependencyGraphSummary;
  error?: string;
}

function renderTaskStatusText(task: TaskItem, state?: TaskDependencyState) {
  if (task.status === 'completed') {
    return (
      <span className="inline-flex items-center gap-[4px] text-success font-label text-[11px] font-semibold whitespace-nowrap">
        <CheckCircle2 className="w-[13px] h-[13px] shrink-0" aria-hidden="true" />
        <span>Completed</span>
      </span>
    );
  }
  if (state?.isBlocked) {
    return (
      <span className="inline-flex items-center gap-[4px] text-secondary font-label text-[11px] font-semibold whitespace-nowrap">
        <Lock className="w-[13px] h-[13px] shrink-0" aria-hidden="true" />
        <span>Blocked ({state.incompletePredecessorIds.length})</span>
      </span>
    );
  }
  if (task.status === 'overdue') {
    return (
      <span className="inline-flex items-center gap-[4px] text-error font-label text-[11px] font-semibold whitespace-nowrap">
        <AlertTriangle className="w-[13px] h-[13px] shrink-0" aria-hidden="true" />
        <span>Overdue</span>
      </span>
    );
  }
  if (task.status === 'at-risk') {
    return (
      <span className="inline-flex items-center gap-[4px] text-secondary font-label text-[11px] font-semibold whitespace-nowrap">
        <AlertCircle className="w-[13px] h-[13px] shrink-0" aria-hidden="true" />
        <span>At risk</span>
      </span>
    );
  }
  if (task.status === 'on-hold') {
    return (
      <span className="font-label text-[11px] font-semibold text-outline whitespace-nowrap">
        On hold
      </span>
    );
  }
  if (task.status === 'pending') {
    return (
      <span className="font-label text-[11px] font-semibold text-primary whitespace-nowrap">
        Pending
      </span>
    );
  }
  return (
    <span className="font-label text-[11px] font-semibold text-on-surface-variant whitespace-nowrap">
      On track
    </span>
  );
}

export function DependenciesView({
  currentUser,
  syncRevision = 0,
  onNotify,
  onTaskMutated,
  onInspectTask,
}: DependenciesViewProps) {
  const isCeo = currentUser.role === 'ceo';

  const [dependencies, setDependencies] = useState<TaskDependency[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [taskStates, setTaskStates] = useState<Record<string, TaskDependencyState>>({});
  const [risks, setRisks] = useState<ProjectRiskItem[]>([]);
  const [clusters, setClusters] = useState<
    Array<{ id: string; taskIds: string[]; blockedTaskIds: string[] }>
  >([]);
  const [summary, setSummary] = useState<DependencyGraphSummary>({
    totalDependencies: 0,
    blockedTasksCount: 0,
    overduePrerequisitesCount: 0,
    downstreamAffectedCount: 0,
    multiBlockedClustersCount: 0,
    completedTasksCount: 0,
  });

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<'graph' | 'table'>('graph');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'blocked' | TaskStatus>('all');
  const [connectedOnly, setConnectedOnly] = useState(true);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  // Add / Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingDep, setEditingDep] = useState<TaskDependency | null>(null);
  const [predId, setPredId] = useState('');
  const [succId, setSuccId] = useState('');
  const [depNotes, setDepNotes] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const loadDependencies = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/dependencies');
      const data = await parseJsonResponse<DependenciesApiResponse>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load project dependencies.');
      }
      setDependencies(data.dependencies ?? []);
      setTasks(data.tasks ?? []);
      setTaskStates(data.taskStates ?? {});
      setRisks(data.risks ?? []);
      setClusters(data.clusters ?? []);
      if (data.summary) setSummary(data.summary);

      setSelectedTaskId((prev) => {
        if (prev && (data.tasks ?? []).some((t) => t.id === prev)) return prev;
        const firstConnected = (data.tasks ?? []).find(
          (t) =>
            (data.taskStates?.[t.id]?.directPredecessorIds.length ?? 0) > 0 ||
            (data.taskStates?.[t.id]?.directSuccessorIds.length ?? 0) > 0,
        );
        return firstConnected?.id ?? data.tasks?.[0]?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dependencies.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDependencies();
  }, [loadDependencies, syncRevision]);

  const taskMap = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      const st = taskStates[t.id];
      const isConnected =
        (st?.directPredecessorIds.length ?? 0) > 0 || (st?.directSuccessorIds.length ?? 0) > 0;

      if (connectedOnly && dependencies.length > 0 && !isConnected) return false;
      if (statusFilter === 'blocked' && !st?.isBlocked) return false;
      if (statusFilter !== 'all' && statusFilter !== 'blocked' && t.status !== statusFilter) {
        return false;
      }
      if (q) {
        const hay = `${t.id} ${t.title} ${t.owner}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tasks, taskStates, dependencies.length, connectedOnly, statusFilter, search]);

  // Build deterministic layered DAG layout coordinates for SVG connections
  const dagLayout = useMemo(() => {
    const nodeWidth = 248;
    const nodeHeight = 104;
    const colGap = 76;
    const rowGap = 20;

    const visibleIds = new Set(filteredTasks.map((t) => t.id));
    const layerBuckets = new Map<number, TaskItem[]>();

    for (const t of filteredTasks) {
      const layer = taskStates[t.id]?.layer ?? 0;
      const arr = layerBuckets.get(layer) ?? [];
      arr.push(t);
      layerBuckets.set(layer, arr);
    }

    const sortedLayers = Array.from(layerBuckets.keys()).sort((a, b) => a - b);
    const positions = new Map<string, { x: number; y: number; layer: number }>();
    let maxRows = 1;

    sortedLayers.forEach((layerNum, colIdx) => {
      const items = layerBuckets.get(layerNum) ?? [];
      items.sort((a, b) => a.priority - b.priority);
      maxRows = Math.max(maxRows, items.length);
      items.forEach((t, rowIdx) => {
        positions.set(t.id, {
          x: colIdx * (nodeWidth + colGap) + 16,
          y: rowIdx * (nodeHeight + rowGap) + 38,
          layer: layerNum,
        });
      });
    });

    const visibleEdges = dependencies.filter(
      (d) => visibleIds.has(d.predecessorTaskId) && visibleIds.has(d.successorTaskId),
    );

    const width = Math.max(540, sortedLayers.length * (nodeWidth + colGap) - colGap + 32);
    const height = Math.max(220, maxRows * (nodeHeight + rowGap) + 40);

    return {
      nodeWidth,
      nodeHeight,
      sortedLayers,
      positions,
      visibleEdges,
      width,
      height,
    };
  }, [filteredTasks, taskStates, dependencies]);

  const openCreateModal = (presetPredId?: string, presetSuccId?: string) => {
    setEditingDep(null);
    const defaultPred = presetPredId || tasks[0]?.id || '';
    const defaultSucc =
      presetSuccId || tasks.find((t) => t.id !== defaultPred)?.id || tasks[0]?.id || '';
    setPredId(defaultPred);
    setSuccId(defaultSucc);
    setDepNotes('');
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (dep: TaskDependency) => {
    setEditingDep(dep);
    setPredId(dep.predecessorTaskId);
    setSuccId(dep.successorTaskId);
    setDepNotes(dep.notes);
    setFormError(null);
    setModalOpen(true);
  };

  const handleSaveDependency = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setIsSaving(true);
    try {
      const url = editingDep
        ? `/api/dependencies/${encodeURIComponent(editingDep.id)}`
        : '/api/dependencies';
      const method = editingDep ? 'PATCH' : 'POST';

      const res = await apiFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          predecessorTaskId: predId,
          successorTaskId: succId,
          dependencyType: 'finish_to_start',
          notes: depNotes.trim(),
        }),
      });
      const data = await parseJsonResponse<{ dependency?: TaskDependency; error?: string }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save dependency.');
      }

      setModalOpen(false);
      onNotify(
        'success',
        editingDep
          ? `Updated dependency ${predId} → ${succId}.`
          : `Linked ${predId} → ${succId} (Finish-to-Start).`,
      );
      await loadDependencies();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save dependency.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemoveDependency = async (dep: TaskDependency) => {
    try {
      const res = await apiFetch(`/api/dependencies/${encodeURIComponent(dep.id)}`, {
        method: 'DELETE',
      });
      const data = await parseJsonResponse<{ deletedId?: string; error?: string }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Failed to remove dependency.');
      }
      onNotify(
        'info',
        `Removed dependency ${dep.predecessorTaskId} → ${dep.successorTaskId}.`,
      );
      await loadDependencies();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to remove dependency.');
    }
  };

  const handleToggleCompleteTask = async (task: TaskItem) => {
    const nextStatus: TaskStatus = task.status === 'completed' ? 'on-track' : 'completed';
    try {
      const res = await apiFetch(`/api/tasks/${encodeURIComponent(task.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await parseJsonResponse<{ task?: TaskItem; error?: string }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Failed to update task status.');
      }
      onNotify(
        'success',
        nextStatus === 'completed'
          ? `Marked ${task.id} completed; dependent task blocks recalculated.`
          : `Reopened ${task.id} (${nextStatus}).`,
      );
      await Promise.all([loadDependencies(), Promise.resolve(onTaskMutated())]);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to update task status.');
    }
  };

  const selectedTask = selectedTaskId ? taskMap.get(selectedTaskId) ?? null : null;
  const selectedState = selectedTask ? taskStates[selectedTask.id] : undefined;
  const selectedIncomingDeps = selectedTask
    ? dependencies.filter((d) => d.successorTaskId === selectedTask.id)
    : [];
  const selectedOutgoingDeps = selectedTask
    ? dependencies.filter((d) => d.predecessorTaskId === selectedTask.id)
    : [];

  return (
    <div className="flex flex-col gap-[20px]">
      <header className="flex flex-wrap items-center justify-between gap-[16px] border-b border-outline-variant pb-[16px]">
        <div className="flex flex-col gap-[4px]">
          <h1 className="font-headline text-[24px] leading-[30px] tracking-[-0.25px] font-semibold text-on-surface text-balance">
            Project Dependency Tracker
          </h1>
          <p className="text-[13px] leading-[18px] text-on-surface-variant">
            {isCeo
              ? 'Inspect Finish-to-Start task chains, blocked deliverables, and organisation-wide delay cascades.'
              : 'Manage operational task dependencies and track upstream blockers without modifying executive approvals.'}
          </p>
        </div>

        <div className="flex items-center gap-[8px]">
          <button
            type="button"
            onClick={() => void loadDependencies()}
            className="inline-flex items-center gap-[6px] px-[12px] py-[8px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[13px] leading-[18px] font-semibold hover:bg-surface-bright whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`w-[14px] h-[14px] ${isLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            disabled={tasks.length < 2}
            onClick={() => openCreateModal(selectedTask?.id)}
            className="inline-flex items-center gap-[6px] px-[16px] py-[8px] rounded-[6px] bg-primary text-on-primary font-label text-[13px] leading-[18px] font-semibold hover:bg-primary-container hover:text-on-primary-container disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Plus className="w-[15px] h-[15px]" aria-hidden="true" />
            <span>Add Dependency</span>
          </button>
        </div>
      </header>

      {/* Summary Strip */}
      <section
        aria-label="Dependency risk metrics"
        className="grid grid-cols-2 sm:grid-cols-5 bg-surface-container border border-outline-variant rounded-[8px] divide-y sm:divide-y-0 sm:divide-x divide-outline-variant"
      >
        <div className="p-[14px] flex flex-col gap-[2px]">
          <span className="font-label text-[12px] text-outline">Dependencies</span>
          <span className="font-mono text-[22px] leading-[28px] font-semibold text-on-surface tabular-nums">
            {summary.totalDependencies}
          </span>
        </div>
        <div className="p-[14px] flex flex-col gap-[2px]">
          <span className="font-label text-[12px] text-outline">Blocked Tasks</span>
          <span className="font-mono text-[22px] leading-[28px] font-semibold text-secondary tabular-nums">
            {summary.blockedTasksCount}
          </span>
        </div>
        <div className="p-[14px] flex flex-col gap-[2px]">
          <span className="font-label text-[12px] text-outline">Overdue Prerequisites</span>
          <span className="font-mono text-[22px] leading-[28px] font-semibold text-error tabular-nums">
            {summary.overduePrerequisitesCount}
          </span>
        </div>
        <div className="p-[14px] flex flex-col gap-[2px]">
          <span className="font-label text-[12px] text-outline">Downstream Impacted</span>
          <span className="font-mono text-[22px] leading-[28px] font-semibold text-primary tabular-nums">
            {summary.downstreamAffectedCount}
          </span>
        </div>
        <div className="p-[14px] flex flex-col gap-[2px]">
          <span className="font-label text-[12px] text-outline">Completed Tasks</span>
          <span className="font-mono text-[22px] leading-[28px] font-semibold text-success tabular-nums">
            {summary.completedTasksCount}
          </span>
        </div>
      </section>

      {/* Filter Toolbar */}
      <section className="bg-surface-container border border-outline-variant rounded-[8px] p-[12px] flex flex-wrap items-center justify-between gap-[10px]">
        <div className="flex flex-wrap items-center gap-[8px] flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[200px] max-w-[260px]">
            <Search
              className="w-[14px] h-[14px] text-outline absolute left-[10px] top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search task ID, title, owner..."
              aria-label="Search tasks in dependency tracker"
              className="w-full rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant pl-[30px] pr-[10px] py-[7px] text-[13px] focus:border-primary focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter tasks by state"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'blocked' | TaskStatus)}
            className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[7px] text-[13px] focus:border-primary focus:outline-none"
          >
            <option value="all">All States</option>
            <option value="blocked">Blocked Only</option>
            <option value="overdue">Overdue</option>
            <option value="at-risk">At risk</option>
            <option value="pending">Pending</option>
            <option value="on-track">On track</option>
            <option value="on-hold">On hold</option>
            <option value="completed">Completed</option>
          </select>

          <label className="inline-flex items-center gap-[6px] px-[10px] py-[6px] rounded-[6px] bg-surface-container-lowest border border-outline-variant text-[12px] text-on-surface-variant cursor-pointer">
            <input
              type="checkbox"
              checked={connectedOnly}
              onChange={(e) => setConnectedOnly(e.target.checked)}
              className="accent-primary"
            />
            <span>Linked tasks only</span>
          </label>
        </div>

        <div className="inline-flex items-center p-[2px] rounded-[6px] bg-surface-container-lowest border border-outline-variant">
          <button
            type="button"
            onClick={() => setViewMode('graph')}
            className={`px-[10px] py-[5px] rounded-[4px] font-label text-[12px] font-semibold transition-colors whitespace-nowrap ${
              viewMode === 'graph'
                ? 'bg-primary text-on-primary'
                : 'text-on-surface-variant hover:text-on-surface'
            }`}
          >
            Dependency Graph
          </button>
          <button
            type="button"
            onClick={() => setViewMode('table')}
            className={`px-[10px] py-[5px] rounded-[4px] font-label text-[12px] font-semibold transition-colors whitespace-nowrap ${
              viewMode === 'table'
                ? 'bg-primary text-on-primary'
                : 'text-on-surface-variant hover:text-on-surface'
            }`}
          >
            Links ({dependencies.length})
          </button>
        </div>
      </section>

      {error ? (
        <div
          role="alert"
          className="bg-error-container text-on-error-container border border-error/30 rounded-[8px] p-[12px] flex items-center gap-[8px] text-[13px]"
        >
          <AlertCircle className="w-[16px] h-[16px] shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      {/* Main Split: Graph/Table (Left 8 cols) + Inspector (Right 4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-[16px] items-start">
        <section className="lg:col-span-8 bg-surface-container border border-outline-variant rounded-[8px] p-[16px] flex flex-col gap-[12px] min-w-0">
          {viewMode === 'graph' ? (
            <>
              <header className="flex flex-wrap items-center justify-between gap-[8px] border-b border-outline-variant pb-[10px]">
                <div className="flex items-center gap-[8px]">
                  <GitBranch className="w-[16px] h-[16px] text-primary" aria-hidden="true" />
                  <h2 className="font-headline text-[16px] font-semibold text-on-surface">
                    Finish-to-Start Execution Flow
                  </h2>
                </div>
                <span className="text-[12px] text-outline">
                  Select a task node to inspect blockers or link dependencies
                </span>
              </header>

              {isLoading ? (
                <div className="py-[48px] font-mono text-[13px] text-outline">
                  Loading dependency graph...
                </div>
              ) : filteredTasks.length === 0 ? (
                <div className="py-[40px] text-center flex flex-col items-center gap-[10px]">
                  <p className="text-[13px] text-on-surface-variant">
                    {dependencies.length === 0
                      ? 'No task dependencies have been linked yet.'
                      : 'No tasks match your active dependency filters.'}
                  </p>
                  {dependencies.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => openCreateModal()}
                      className="px-[14px] py-[7px] rounded-[6px] bg-primary text-on-primary font-label text-[12px] font-semibold"
                    >
                      Link First Dependency
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setSearch('');
                        setStatusFilter('all');
                        setConnectedOnly(false);
                      }}
                      className="px-[12px] py-[6px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[12px] font-semibold"
                    >
                      Show all tasks
                    </button>
                  )}
                </div>
              ) : (
                <div className="w-full overflow-x-auto bg-surface-container-lowest border border-outline-variant rounded-[8px]">
                  <div
                    className="relative"
                    style={{
                      width: `${dagLayout.width}px`,
                      height: `${dagLayout.height}px`,
                    }}
                  >
                    {/* Column Stage Headers */}
                    {dagLayout.sortedLayers.map((layerNum, idx) => (
                      <div
                        key={layerNum}
                        className="absolute top-[10px] font-mono text-[11px] text-outline"
                        style={{ left: `${idx * (dagLayout.nodeWidth + 76) + 16}px` }}
                      >
                        Stage {layerNum + 1}
                      </div>
                    ))}

                    {/* SVG Directed Edges */}
                    <svg
                      width={dagLayout.width}
                      height={dagLayout.height}
                      className="absolute inset-0 pointer-events-none"
                      aria-hidden="true"
                    >
                      <defs>
                        <marker
                          id="arrow-active"
                          viewBox="0 0 10 10"
                          refX="8"
                          refY="5"
                          markerWidth="6"
                          markerHeight="6"
                          orient="auto-start-reverse"
                        >
                          <path d="M 0 1 L 10 5 L 0 9 z" fill="#FFCA45" />
                        </marker>
                        <marker
                          id="arrow-error"
                          viewBox="0 0 10 10"
                          refX="8"
                          refY="5"
                          markerWidth="6"
                          markerHeight="6"
                          orient="auto-start-reverse"
                        >
                          <path d="M 0 1 L 10 5 L 0 9 z" fill="#FFB4AB" />
                        </marker>
                        <marker
                          id="arrow-done"
                          viewBox="0 0 10 10"
                          refX="8"
                          refY="5"
                          markerWidth="6"
                          markerHeight="6"
                          orient="auto-start-reverse"
                        >
                          <path d="M 0 1 L 10 5 L 0 9 z" fill="#6EE7B7" />
                        </marker>
                      </defs>

                      {dagLayout.visibleEdges.map((edge) => {
                        const fromPos = dagLayout.positions.get(edge.predecessorTaskId);
                        const toPos = dagLayout.positions.get(edge.successorTaskId);
                        if (!fromPos || !toPos) return null;

                        const predTask = taskMap.get(edge.predecessorTaskId);
                        const isPredDone = predTask?.status === 'completed';
                        const isPredOverdue = predTask?.status === 'overdue';

                        const x1 = fromPos.x + dagLayout.nodeWidth;
                        const y1 = fromPos.y + dagLayout.nodeHeight / 2;
                        const x2 = toPos.x;
                        const y2 = toPos.y + dagLayout.nodeHeight / 2;
                        const dx = Math.max(32, Math.abs(x2 - x1) * 0.45);
                        const pathD = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;

                        const stroke = isPredDone
                          ? '#6EE7B7'
                          : isPredOverdue
                          ? '#FFB4AB'
                          : '#FFCA45';
                        const markerEnd = isPredDone
                          ? 'url(#arrow-done)'
                          : isPredOverdue
                          ? 'url(#arrow-error)'
                          : 'url(#arrow-active)';

                        return (
                          <path
                            key={edge.id}
                            d={pathD}
                            fill="none"
                            stroke={stroke}
                            strokeWidth={
                              selectedTaskId === edge.predecessorTaskId ||
                              selectedTaskId === edge.successorTaskId
                                ? 2.4
                                : 1.6
                            }
                            strokeDasharray={isPredDone ? undefined : '5 3'}
                            markerEnd={markerEnd}
                            opacity={0.9}
                          />
                        );
                      })}
                    </svg>

                    {/* Task Nodes */}
                    {filteredTasks.map((task) => {
                      const pos = dagLayout.positions.get(task.id);
                      if (!pos) return null;
                      const st = taskStates[task.id];
                      const isSelected = selectedTaskId === task.id;
                      const borderClass = isSelected
                        ? 'border-primary ring-1 ring-primary bg-surface-container-high'
                        : st?.isBlocked
                        ? 'border-secondary/60 bg-surface-container'
                        : task.status === 'overdue'
                        ? 'border-error/60 bg-surface-container'
                        : task.status === 'completed'
                        ? 'border-success/50 bg-surface-container'
                        : 'border-outline-variant bg-surface-container';

                      return (
                        <button
                          key={task.id}
                          type="button"
                          onClick={() => setSelectedTaskId(task.id)}
                          style={{
                            left: `${pos.x}px`,
                            top: `${pos.y}px`,
                            width: `${dagLayout.nodeWidth}px`,
                            height: `${dagLayout.nodeHeight}px`,
                          }}
                          className={`absolute rounded-[8px] border p-[10px] text-left flex flex-col justify-between transition-colors duration-100 hover:bg-surface-container-high ${borderClass}`}
                        >
                          <div className="flex items-center justify-between gap-[6px] w-full">
                            <span className="font-mono text-[11px] text-outline tabular-nums">
                              {task.id}
                            </span>
                            {renderTaskStatusText(task, st)}
                          </div>

                          <p className="font-title text-[13px] leading-[17px] font-semibold text-on-surface line-clamp-2">
                            {task.title}
                          </p>

                          <div className="flex items-center justify-between gap-[6px] text-[11px] text-outline w-full">
                            <span className="truncate">{task.owner || 'Unassigned'}</span>
                            <span className="font-mono tabular-nums shrink-0">
                              Due {task.due}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <header className="flex items-center justify-between gap-[8px] border-b border-outline-variant pb-[10px]">
                <div className="flex items-center gap-[8px]">
                  <Link2 className="w-[16px] h-[16px] text-primary" aria-hidden="true" />
                  <h2 className="font-headline text-[16px] font-semibold text-on-surface">
                    Registered Finish-to-Start Links
                  </h2>
                </div>
              </header>

              {dependencies.length === 0 ? (
                <div className="py-[32px] text-center text-[13px] text-on-surface-variant">
                  No task dependencies registered yet.
                </div>
              ) : (
                <div className="w-full overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-outline-variant bg-surface-container-lowest">
                        <th className="px-[12px] py-[10px] font-label text-[11px] font-semibold text-outline">
                          Prerequisite Task
                        </th>
                        <th className="px-[12px] py-[10px] font-label text-[11px] font-semibold text-outline">
                          Dependent Task
                        </th>
                        <th className="px-[12px] py-[10px] font-label text-[11px] font-semibold text-outline">
                          Blocking Status
                        </th>
                        <th className="px-[12px] py-[10px] font-label text-[11px] font-semibold text-outline text-right">
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-outline-variant">
                      {dependencies.map((dep) => {
                        const pred = taskMap.get(dep.predecessorTaskId);
                        const succ = taskMap.get(dep.successorTaskId);
                        const cleared = pred?.status === 'completed';

                        return (
                          <tr key={dep.id} className="hover:bg-surface-container-low">
                            <td className="px-[12px] py-[10px]">
                              <button
                                type="button"
                                onClick={() => setSelectedTaskId(dep.predecessorTaskId)}
                                className="text-left hover:underline"
                              >
                                <div className="font-mono text-[11px] text-outline">
                                  {dep.predecessorTaskId} · {pred?.status ?? 'unknown'}
                                </div>
                                <div className="text-[13px] font-medium text-on-surface">
                                  {pred?.title ?? dep.predecessorTaskId}
                                </div>
                              </button>
                            </td>
                            <td className="px-[12px] py-[10px]">
                              <button
                                type="button"
                                onClick={() => setSelectedTaskId(dep.successorTaskId)}
                                className="text-left hover:underline"
                              >
                                <div className="font-mono text-[11px] text-outline">
                                  {dep.successorTaskId} · {succ?.status ?? 'unknown'}
                                </div>
                                <div className="text-[13px] font-medium text-on-surface">
                                  {succ?.title ?? dep.successorTaskId}
                                </div>
                              </button>
                            </td>
                            <td className="px-[12px] py-[10px]">
                              {cleared ? (
                                <span className="text-success font-label text-[12px] font-semibold">
                                  Prerequisite cleared
                                </span>
                              ) : (
                                <span className="text-secondary font-label text-[12px] font-semibold">
                                  Blocking successor
                                </span>
                              )}
                            </td>
                            <td className="px-[12px] py-[10px] text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-[6px]">
                                <button
                                  type="button"
                                  aria-label={`Edit dependency ${dep.id}`}
                                  onClick={() => openEditModal(dep)}
                                  className="p-[6px] rounded-[6px] bg-surface-container-high text-on-surface-variant border border-outline-variant hover:text-on-surface"
                                >
                                  <Edit3 className="w-[13px] h-[13px]" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Remove dependency ${dep.id}`}
                                  onClick={() => void handleRemoveDependency(dep)}
                                  className="p-[6px] rounded-[6px] bg-surface-container-high text-error border border-outline-variant hover:bg-error-container"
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
            </>
          )}
        </section>

        {/* Right Panel: Selected Task Dependency Inspector */}
        <aside className="lg:col-span-4 bg-surface-container border border-outline-variant rounded-[8px] p-[16px] flex flex-col gap-[14px]">
          <header className="border-b border-outline-variant pb-[10px] flex items-center justify-between gap-[8px]">
            <h2 className="font-headline text-[16px] font-semibold text-on-surface">
              Task Dependency Inspector
            </h2>
            {selectedTask ? (
              <span className="font-mono text-[11px] text-outline tabular-nums">
                {selectedTask.id}
              </span>
            ) : null}
          </header>

          {!selectedTask ? (
            <p className="text-[13px] text-on-surface-variant py-[16px]">
              Select any task node in the dependency flow to view prerequisites, downstream tasks, and blocking status.
            </p>
          ) : (
            <div className="flex flex-col gap-[14px]">
              <div className="flex flex-col gap-[6px]">
                <div className="flex items-center justify-between gap-[8px]">
                  {renderTaskStatusText(selectedTask, selectedState)}
                  <span className="font-mono text-[11px] text-outline tabular-nums">
                    {selectedTask.hours}h · Priority #{selectedTask.priority}
                  </span>
                </div>
                <h3 className="font-title text-[16px] leading-[21px] font-semibold text-on-surface">
                  {selectedTask.title}
                </h3>
                <div className="text-[12px] text-on-surface-variant flex flex-wrap items-center gap-[6px]">
                  <span>{selectedTask.owner || 'Unassigned'}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">Due {selectedTask.due}</span>
                  {selectedTask.approval ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-secondary">Executive approval gate</span>
                    </>
                  ) : null}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-[8px]">
                <button
                  type="button"
                  onClick={() => void handleToggleCompleteTask(selectedTask)}
                  className={`px-[10px] py-[6px] rounded-[6px] font-label text-[12px] font-semibold border whitespace-nowrap ${
                    selectedTask.status === 'completed'
                      ? 'bg-surface-container-high text-on-surface border-outline-variant hover:bg-surface-bright'
                      : 'bg-success-container text-on-success-container border-success/30 hover:opacity-90'
                  }`}
                >
                  {selectedTask.status === 'completed'
                    ? 'Reopen Task'
                    : 'Mark Completed'}
                </button>

                <button
                  type="button"
                  onClick={() => openCreateModal(selectedTask.id)}
                  className="px-[10px] py-[6px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[12px] font-semibold hover:bg-surface-bright whitespace-nowrap"
                >
                  + Link Successor
                </button>

                {onInspectTask ? (
                  <button
                    type="button"
                    onClick={() => onInspectTask(selectedTask.id)}
                    className="px-[10px] py-[6px] rounded-[6px] bg-surface-container-high text-on-surface-variant border border-outline-variant font-label text-[12px] font-semibold hover:text-on-surface whitespace-nowrap"
                  >
                    Edit Task
                  </button>
                ) : null}
              </div>

              {/* Prerequisites */}
              <div className="border-t border-outline-variant pt-[12px] flex flex-col gap-[8px]">
                <span className="font-label text-[12px] font-semibold text-on-surface-variant">
                  Prerequisites ({selectedIncomingDeps.length})
                </span>
                {selectedIncomingDeps.length === 0 ? (
                  <p className="text-[12px] text-outline">No upstream prerequisites.</p>
                ) : (
                  <ul className="flex flex-col gap-[6px]">
                    {selectedIncomingDeps.map((dep) => {
                      const pred = taskMap.get(dep.predecessorTaskId);
                      const isIncomplete = pred && pred.status !== 'completed';
                      return (
                        <li
                          key={dep.id}
                          className="bg-surface-container-low border border-outline-variant rounded-[6px] p-[9px] flex items-start justify-between gap-[8px]"
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedTaskId(dep.predecessorTaskId)}
                            className="text-left min-w-0 flex-1"
                          >
                            <div className="font-mono text-[11px] text-outline">
                              {dep.predecessorTaskId} ·{' '}
                              <span className={isIncomplete ? 'text-secondary' : 'text-success'}>
                                {isIncomplete ? `Incomplete (${pred?.status})` : 'Completed'}
                              </span>
                            </div>
                            <div className="text-[12px] font-medium text-on-surface truncate">
                              {pred?.title ?? dep.predecessorTaskId}
                            </div>
                          </button>
                          <div className="flex items-center gap-[4px] shrink-0">
                            <button
                              type="button"
                              aria-label={`Edit dependency ${dep.id}`}
                              onClick={() => openEditModal(dep)}
                              className="p-[4px] rounded-[4px] text-outline hover:text-on-surface"
                            >
                              <Edit3 className="w-[12px] h-[12px]" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Remove dependency ${dep.id}`}
                              onClick={() => void handleRemoveDependency(dep)}
                              className="p-[4px] rounded-[4px] text-error hover:bg-error-container"
                            >
                              <Trash2 className="w-[12px] h-[12px]" aria-hidden="true" />
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {/* Downstream Dependents */}
              <div className="border-t border-outline-variant pt-[12px] flex flex-col gap-[8px]">
                <span className="font-label text-[12px] font-semibold text-on-surface-variant">
                  Downstream Tasks ({selectedOutgoingDeps.length} direct ·{' '}
                  {selectedState?.downstreamTaskIds.length ?? 0} total)
                </span>
                {selectedOutgoingDeps.length === 0 ? (
                  <p className="text-[12px] text-outline">No tasks waiting on this deliverable.</p>
                ) : (
                  <ul className="flex flex-col gap-[6px]">
                    {selectedOutgoingDeps.map((dep) => {
                      const succ = taskMap.get(dep.successorTaskId);
                      return (
                        <li
                          key={dep.id}
                          className="bg-surface-container-low border border-outline-variant rounded-[6px] p-[9px] flex items-start justify-between gap-[8px]"
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedTaskId(dep.successorTaskId)}
                            className="text-left min-w-0 flex-1"
                          >
                            <div className="font-mono text-[11px] text-outline flex items-center gap-[4px]">
                              <ArrowRight className="w-[11px] h-[11px]" aria-hidden="true" />
                              <span>
                                {dep.successorTaskId} · Due {succ?.due ?? '—'}
                              </span>
                            </div>
                            <div className="text-[12px] font-medium text-on-surface truncate">
                              {succ?.title ?? dep.successorTaskId}
                            </div>
                          </button>
                          <div className="flex items-center gap-[4px] shrink-0">
                            <button
                              type="button"
                              aria-label={`Edit dependency ${dep.id}`}
                              onClick={() => openEditModal(dep)}
                              className="p-[4px] rounded-[4px] text-outline hover:text-on-surface"
                            >
                              <Edit3 className="w-[12px] h-[12px]" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Remove dependency ${dep.id}`}
                              onClick={() => void handleRemoveDependency(dep)}
                              className="p-[4px] rounded-[4px] text-error hover:bg-error-container"
                            >
                              <Trash2 className="w-[12px] h-[12px]" aria-hidden="true" />
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* Project Risk Identification Panel */}
      <section className="bg-surface-container border border-outline-variant rounded-[8px] p-[16px] flex flex-col gap-[12px]">
        <header className="flex flex-wrap items-center justify-between gap-[8px] border-b border-outline-variant pb-[10px]">
          <div className="flex items-center gap-[8px]">
            <AlertTriangle className="w-[16px] h-[16px] text-error" aria-hidden="true" />
            <h2 className="font-headline text-[16px] font-semibold text-on-surface">
              {isCeo ? 'Organisation-Wide Project Risks' : 'Operational Dependency Risks'}
            </h2>
          </div>
          <span className="font-mono text-[11px] text-outline tabular-nums">
            {risks.length} risk flag{risks.length === 1 ? '' : 's'} · {clusters.length} project stream
            {clusters.length === 1 ? '' : 's'}
          </span>
        </header>

        {risks.length === 0 ? (
          <p className="text-[13px] text-on-surface-variant py-[8px]">
            No blocked tasks, overdue prerequisites, or multi-blocked project chains detected.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-[10px]">
            {risks.map((risk) => (
              <button
                key={risk.id}
                type="button"
                onClick={() => setSelectedTaskId(risk.primaryTaskId)}
                className="text-left bg-surface-container-low border border-outline-variant rounded-[8px] p-[12px] flex flex-col gap-[4px] hover:bg-surface-container-high transition-colors"
              >
                <div className="flex items-center justify-between gap-[8px] w-full">
                  <span
                    className={`font-label text-[11px] font-semibold uppercase ${
                      risk.severity === 'critical'
                        ? 'text-error'
                        : risk.severity === 'high'
                        ? 'text-secondary'
                        : 'text-primary'
                    }`}
                  >
                    {risk.severity} · {risk.riskType.replace(/_/g, ' ')}
                  </span>
                  <span className="font-mono text-[11px] text-outline">{risk.ownerName}</span>
                </div>
                <p className="font-title text-[14px] font-semibold text-on-surface">{risk.title}</p>
                <p className="text-[12px] leading-[17px] text-on-surface-variant">
                  {risk.description}
                </p>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Add / Edit Dependency Modal */}
      {modalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-[16px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="dep-modal-title"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="w-full max-w-[540px] bg-surface-container border border-outline-variant rounded-[8px] p-[20px] flex flex-col gap-[14px]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-[12px] border-b border-outline-variant pb-[12px]">
              <div className="flex flex-col gap-[2px]">
                <h2
                  id="dep-modal-title"
                  className="font-headline text-[18px] font-semibold text-on-surface"
                >
                  {editingDep ? 'Edit Finish-to-Start Dependency' : 'Link Task Dependency'}
                </h2>
                <p className="text-[12px] text-on-surface-variant">
                  Dependent task stays identified as blocked until its prerequisite task is completed.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close dependency dialog"
                className="p-[6px] rounded-[6px] bg-surface-container-high text-on-surface-variant border border-outline-variant hover:text-on-surface"
              >
                <X className="w-[16px] h-[16px]" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSaveDependency} className="flex flex-col gap-[12px]">
              <label className="flex flex-col gap-[5px]">
                <span className="font-label text-[12px] font-semibold text-on-surface-variant">
                  Prerequisite Task (Must Finish First)
                </span>
                <select
                  required
                  value={predId}
                  onChange={(e) => setPredId(e.target.value)}
                  className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] focus:border-primary focus:outline-none"
                >
                  {tasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.id} — {t.title} ({t.status})
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-[5px]">
                <span className="font-label text-[12px] font-semibold text-on-surface-variant">
                  Dependent Task (Starts After Prerequisite)
                </span>
                <select
                  required
                  value={succId}
                  onChange={(e) => setSuccId(e.target.value)}
                  className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] focus:border-primary focus:outline-none"
                >
                  {tasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.id} — {t.title} ({t.status})
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex flex-col gap-[4px]">
                <span className="font-label text-[12px] font-semibold text-on-surface-variant">
                  Dependency Type
                </span>
                <div className="rounded-[6px] bg-surface-container-low border border-outline-variant px-[10px] py-[7px] text-[13px] text-on-surface-variant">
                  Finish-to-Start (FS) — Dependent task requires prerequisite completion
                </div>
              </div>

              <label className="flex flex-col gap-[5px]">
                <span className="font-label text-[12px] font-semibold text-on-surface-variant">
                  Dependency Note (Optional)
                </span>
                <textarea
                  rows={2}
                  maxLength={500}
                  value={depNotes}
                  onChange={(e) => setDepNotes(e.target.value)}
                  placeholder="Explain handoff gate or sequencing rationale..."
                  className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] focus:border-primary focus:outline-none"
                />
              </label>

              {formError ? (
                <div
                  role="alert"
                  className="bg-error-container text-on-error-container border border-error/30 rounded-[6px] p-[10px] text-[12px]"
                >
                  {formError}
                </div>
              ) : null}

              <div className="flex items-center justify-end gap-[8px] pt-[8px] border-t border-outline-variant">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-[14px] py-[8px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[13px] font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-[16px] py-[8px] rounded-[6px] bg-primary text-on-primary font-label text-[13px] font-semibold hover:bg-primary-container hover:text-on-primary-container disabled:opacity-60"
                >
                  {isSaving ? 'Validating...' : editingDep ? 'Save Link' : 'Create Dependency'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
