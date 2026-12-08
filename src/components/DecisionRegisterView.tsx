import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Edit3,
  FileCheck2,
  History,
  PauseCircle,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AuthUser,
  DecisionCategory,
  DecisionHistoryEntry,
  DecisionPriority,
  DecisionStatus,
  DecisionSummaryCounts,
  DecisionVisibility,
  ExecutiveDecision,
  TeamMember,
} from '../types/brief';
import { apiFetch, parseJsonResponse } from '../utils/api';

interface DecisionRegisterViewProps {
  currentUser: AuthUser;
  team: TeamMember[];
  onNotify: (tone: 'info' | 'success' | 'error', message: string) => void;
}

const CATEGORIES: DecisionCategory[] = [
  'Operational',
  'Personnel',
  'Product',
  'Strategic',
  'Financial',
  'Legal',
];

const PRIORITIES: DecisionPriority[] = ['Low', 'Medium', 'High', 'Critical'];

const STATUSES: DecisionStatus[] = [
  'Proposed',
  'Under Review',
  'Approved',
  'Rejected',
  'On Hold',
  'Completed',
];

function renderStatusLabel(status: DecisionStatus) {
  if (status === 'Approved') {
    return (
      <span className="inline-flex items-center gap-[5px] text-success font-label text-[12px] font-semibold whitespace-nowrap">
        <CheckCircle2 className="w-[14px] h-[14px] shrink-0" aria-hidden="true" />
        <span>Approved</span>
      </span>
    );
  }
  if (status === 'Completed') {
    return (
      <span className="inline-flex items-center gap-[5px] text-success font-label text-[12px] font-semibold whitespace-nowrap">
        <FileCheck2 className="w-[14px] h-[14px] shrink-0" aria-hidden="true" />
        <span>Completed</span>
      </span>
    );
  }
  if (status === 'Rejected') {
    return (
      <span className="inline-flex items-center gap-[5px] text-error font-label text-[12px] font-semibold whitespace-nowrap">
        <XCircle className="w-[14px] h-[14px] shrink-0" aria-hidden="true" />
        <span>Rejected</span>
      </span>
    );
  }
  if (status === 'On Hold') {
    return (
      <span className="inline-flex items-center gap-[5px] text-secondary font-label text-[12px] font-semibold whitespace-nowrap">
        <PauseCircle className="w-[14px] h-[14px] shrink-0" aria-hidden="true" />
        <span>On Hold</span>
      </span>
    );
  }
  if (status === 'Under Review') {
    return (
      <span className="inline-flex items-center gap-[5px] text-primary font-label text-[12px] font-semibold whitespace-nowrap">
        <Clock className="w-[14px] h-[14px] shrink-0" aria-hidden="true" />
        <span>Under Review</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-[5px] text-on-surface-variant font-label text-[12px] font-semibold whitespace-nowrap">
      <Clock className="w-[14px] h-[14px] shrink-0" aria-hidden="true" />
      <span>Proposed</span>
    </span>
  );
}

function renderPriorityText(priority: DecisionPriority) {
  const cls =
    priority === 'Critical'
      ? 'text-error font-semibold'
      : priority === 'High'
      ? 'text-secondary font-semibold'
      : priority === 'Medium'
      ? 'text-primary font-medium'
      : 'text-outline font-medium';
  return <span className={`font-label text-[12px] whitespace-nowrap ${cls}`}>{priority}</span>;
}

export function DecisionRegisterView({
  currentUser,
  team,
  onNotify,
}: DecisionRegisterViewProps) {
  const isCeo = currentUser.role === 'ceo';

  const [decisions, setDecisions] = useState<ExecutiveDecision[]>([]);
  const [summary, setSummary] = useState<DecisionSummaryCounts>({
    total: 0,
    proposed: 0,
    underReview: 0,
    approved: 0,
    rejected: 0,
    onHold: 0,
    completed: 0,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');

  // Create/Edit Modal State
  const [formOpen, setFormOpen] = useState(false);
  const [editingDecision, setEditingDecision] = useState<ExecutiveDecision | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formCategory, setFormCategory] = useState<DecisionCategory>('Operational');
  const [formOwnerId, setFormOwnerId] = useState(team[0]?.id ?? '');
  const [formPriority, setFormPriority] = useState<DecisionPriority>('Medium');
  const [formDeadline, setFormDeadline] = useState('2026-12-15');
  const [formNotes, setFormNotes] = useState('');
  const [formVisibility, setFormVisibility] = useState<DecisionVisibility>('operational');
  const [isSavingForm, setIsSavingForm] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Detail & History Modal State
  const [selectedDecision, setSelectedDecision] = useState<ExecutiveDecision | null>(null);
  const [history, setHistory] = useState<DecisionHistoryEntry[]>([]);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [actionNote, setActionNote] = useState('');
  const [notesDraft, setNotesDraft] = useState('');
  const [detailError, setDetailError] = useState<string | null>(null);

  const loadDecisions = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (statusFilter) params.set('status', statusFilter);
      if (priorityFilter) params.set('priority', priorityFilter);
      if (ownerFilter) params.set('owner', ownerFilter);
      if (categoryFilter) params.set('category', categoryFilter);

      const query = params.toString();
      const res = await apiFetch(`/api/decisions${query ? `?${query}` : ''}`);
      const data = await parseJsonResponse<{
        decisions?: ExecutiveDecision[];
        summary?: DecisionSummaryCounts;
        error?: string;
      }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load decisions.');
      }
      setDecisions(data.decisions ?? []);
      if (data.summary) setSummary(data.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Decision Register.');
    } finally {
      setIsLoading(false);
    }
  }, [search, statusFilter, priorityFilter, ownerFilter, categoryFilter]);

  useEffect(() => {
    void loadDecisions();
  }, [loadDecisions]);

  const openCreateModal = () => {
    setEditingDecision(null);
    setFormTitle('');
    setFormDescription('');
    setFormCategory('Operational');
    setFormOwnerId(team[0]?.id ?? '');
    setFormPriority('Medium');
    setFormDeadline('2026-12-15');
    setFormNotes('');
    setFormVisibility('operational');
    setFormError(null);
    setFormOpen(true);
  };

  const openEditModal = (decision: ExecutiveDecision) => {
    setEditingDecision(decision);
    setFormTitle(decision.title);
    setFormDescription(decision.description);
    setFormCategory(decision.category);
    const matchedOwner =
      team.find((m) => m.id === decision.ownerMemberId) ??
      team.find((m) => m.name.toLowerCase() === decision.ownerName.toLowerCase());
    setFormOwnerId(matchedOwner?.id ?? team[0]?.id ?? '');
    setFormPriority(decision.priority);
    setFormDeadline(decision.deadline);
    setFormNotes(decision.supportingNotes);
    setFormVisibility(decision.visibility);
    setFormError(null);
    setFormOpen(true);
  };

  const openDetailModal = async (decision: ExecutiveDecision) => {
    setSelectedDecision(decision);
    setNotesDraft(decision.supportingNotes);
    setActionNote('');
    setDetailError(null);
    setIsLoadingDetail(true);
    try {
      const res = await apiFetch(`/api/decisions/${encodeURIComponent(decision.id)}`);
      const data = await parseJsonResponse<{
        decision?: ExecutiveDecision;
        history?: DecisionHistoryEntry[];
        error?: string;
      }>(res);
      if (!res.ok || !data.decision) {
        throw new Error(data.error || 'Failed to load decision details.');
      }
      setSelectedDecision(data.decision);
      setNotesDraft(data.decision.supportingNotes);
      setHistory(data.history ?? []);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'Unable to load decision history.');
    } finally {
      setIsLoadingDetail(false);
    }
  };

  const handleSaveForm = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setIsSavingForm(true);

    try {
      const selectedOwner = team.find((m) => m.id === formOwnerId);
      if (!selectedOwner) {
        throw new Error('Please choose a linked team member as the owner.');
      }

      const payload: Record<string, unknown> = {
        title: formTitle.trim(),
        description: formDescription.trim(),
        category: formCategory,
        ownerMemberId: selectedOwner.id,
        ownerName: selectedOwner.name,
        priority: formPriority,
        deadline: formDeadline,
        supportingNotes: formNotes.trim(),
      };
      if (isCeo) {
        payload.visibility = formVisibility;
      }

      const url = editingDecision
        ? `/api/decisions/${encodeURIComponent(editingDecision.id)}`
        : '/api/decisions';
      const method = editingDecision ? 'PATCH' : 'POST';

      const res = await apiFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await parseJsonResponse<{
        decision?: ExecutiveDecision;
        history?: DecisionHistoryEntry[];
        error?: string;
      }>(res);
      if (!res.ok || !data.decision) {
        throw new Error(data.error || 'Failed to save decision.');
      }

      setFormOpen(false);
      onNotify(
        'success',
        editingDecision
          ? `Updated decision "${data.decision.title}".`
          : `Proposed decision "${data.decision.title}".`,
      );
      await loadDecisions();

      if (selectedDecision && editingDecision && selectedDecision.id === data.decision.id) {
        setSelectedDecision(data.decision);
        setNotesDraft(data.decision.supportingNotes);
        if (data.history) setHistory(data.history);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save decision.');
    } finally {
      setIsSavingForm(false);
    }
  };

  const handleTransition = async (nextStatus: DecisionStatus) => {
    if (!selectedDecision) return;
    setDetailError(null);
    setIsTransitioning(true);
    try {
      const res = await apiFetch(
        `/api/decisions/${encodeURIComponent(selectedDecision.id)}/transition`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            status: nextStatus,
            note: actionNote.trim(),
          }),
        },
      );
      const data = await parseJsonResponse<{
        decision?: ExecutiveDecision;
        history?: DecisionHistoryEntry[];
        error?: string;
      }>(res);
      if (!res.ok || !data.decision) {
        throw new Error(data.error || 'Failed to update decision status.');
      }
      setSelectedDecision(data.decision);
      setHistory(data.history ?? []);
      setActionNote('');
      onNotify('success', `Decision "${data.decision.title}" moved to ${data.decision.status}.`);
      await loadDecisions();
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'Unable to update decision status.');
    } finally {
      setIsTransitioning(false);
    }
  };

  const handleSaveNotesOnly = async () => {
    if (!selectedDecision) return;
    setDetailError(null);
    setIsTransitioning(true);
    try {
      const res = await apiFetch(
        `/api/decisions/${encodeURIComponent(selectedDecision.id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            supportingNotes: notesDraft.trim(),
            note: 'Updated supporting justification.',
          }),
        },
      );
      const data = await parseJsonResponse<{
        decision?: ExecutiveDecision;
        history?: DecisionHistoryEntry[];
        error?: string;
      }>(res);
      if (!res.ok || !data.decision) {
        throw new Error(data.error || 'Failed to update supporting notes.');
      }
      setSelectedDecision(data.decision);
      setNotesDraft(data.decision.supportingNotes);
      setHistory(data.history ?? []);
      onNotify('success', 'Saved supporting justification.');
      await loadDecisions();
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'Unable to update supporting notes.');
    } finally {
      setIsTransitioning(false);
    }
  };

  const canAdminEditSelected = (d: ExecutiveDecision) =>
    d.visibility === 'operational' && (d.status === 'Proposed' || d.status === 'Under Review');

  const canUpdateNotesOnSelected = (d: ExecutiveDecision) =>
    isCeo ||
    (d.visibility === 'operational' &&
      d.status !== 'Approved' &&
      d.status !== 'Rejected' &&
      d.status !== 'Completed');

  const clearFilters = () => {
    setSearch('');
    setStatusFilter('');
    setPriorityFilter('');
    setOwnerFilter('');
    setCategoryFilter('');
  };

  const hasActiveFilters = Boolean(
    search.trim() || statusFilter || priorityFilter || ownerFilter || categoryFilter,
  );

  return (
    <div className="flex flex-col gap-[20px]">
      <header className="flex flex-wrap items-center justify-between gap-[16px] border-b border-outline-variant pb-[16px]">
        <div className="flex flex-col gap-[4px]">
          <h1 className="font-headline text-[24px] leading-[30px] tracking-[-0.25px] font-semibold text-on-surface text-balance">
            Executive Decision Register
          </h1>
          <p className="text-[13px] leading-[18px] text-on-surface-variant">
            {isCeo
              ? 'View, approve, reject, hold, and audit strategic and operational decisions.'
              : 'Propose operational decisions, link owners, and update supporting documentation.'}
          </p>
        </div>

        <div className="flex items-center gap-[8px]">
          <button
            type="button"
            onClick={() => void loadDecisions()}
            className="inline-flex items-center gap-[6px] px-[12px] py-[8px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[13px] leading-[18px] font-semibold hover:bg-surface-bright whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-[14px] h-[14px] ${isLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            disabled={team.length === 0}
            onClick={openCreateModal}
            className="inline-flex items-center gap-[6px] px-[16px] py-[8px] rounded-[6px] bg-primary text-on-primary font-label text-[13px] leading-[18px] font-semibold hover:bg-primary-container hover:text-on-primary-container disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Plus className="w-[15px] h-[15px]" aria-hidden="true" />
            <span>{isCeo ? 'Create Decision' : 'Propose Decision'}</span>
          </button>
        </div>
      </header>

      {/* Summary Strip */}
      <section
        aria-label="Decision summary metrics"
        className="grid grid-cols-2 sm:grid-cols-5 bg-surface-container border border-outline-variant rounded-[8px] divide-y sm:divide-y-0 sm:divide-x divide-outline-variant"
      >
        <div className="p-[14px] flex flex-col gap-[2px]">
          <span className="font-label text-[12px] text-outline">Total Visible</span>
          <span className="font-mono text-[22px] leading-[28px] font-semibold text-on-surface tabular-nums">
            {summary.total}
          </span>
        </div>
        <div className="p-[14px] flex flex-col gap-[2px]">
          <span className="font-label text-[12px] text-outline">Pending / Review</span>
          <span className="font-mono text-[22px] leading-[28px] font-semibold text-primary tabular-nums">
            {summary.proposed + summary.underReview}
          </span>
        </div>
        <div className="p-[14px] flex flex-col gap-[2px]">
          <span className="font-label text-[12px] text-outline">Approved</span>
          <span className="font-mono text-[22px] leading-[28px] font-semibold text-success tabular-nums">
            {summary.approved}
          </span>
        </div>
        <div className="p-[14px] flex flex-col gap-[2px]">
          <span className="font-label text-[12px] text-outline">Hold / Rejected</span>
          <span className="font-mono text-[22px] leading-[28px] font-semibold text-secondary tabular-nums">
            {summary.onHold + summary.rejected}
          </span>
        </div>
        <div className="p-[14px] flex flex-col gap-[2px]">
          <span className="font-label text-[12px] text-outline">Completed</span>
          <span className="font-mono text-[22px] leading-[28px] font-semibold text-on-surface tabular-nums">
            {summary.completed}
          </span>
        </div>
      </section>

      {/* Filter Bar */}
      <section className="bg-surface-container border border-outline-variant rounded-[8px] p-[12px] flex flex-wrap items-center justify-between gap-[10px]">
        <div className="flex flex-wrap items-center gap-[8px] flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[200px] max-w-[280px]">
            <Search
              className="w-[14px] h-[14px] text-outline absolute left-[10px] top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title, ID, owner..."
              aria-label="Search decisions"
              className="w-full rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant pl-[30px] pr-[10px] py-[7px] text-[13px] focus:border-primary focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[7px] text-[13px] focus:border-primary focus:outline-none"
          >
            <option value="">All Statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[7px] text-[13px] focus:border-primary focus:outline-none"
          >
            <option value="">All Priorities</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[7px] text-[13px] focus:border-primary focus:outline-none"
          >
            <option value="">All Categories</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by assigned owner"
            value={ownerFilter}
            onChange={(e) => setOwnerFilter(e.target.value)}
            className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[7px] text-[13px] focus:border-primary focus:outline-none"
          >
            <option value="">All Owners</option>
            {team.map((m) => (
              <option key={m.id} value={m.name}>
                {m.name}
              </option>
            ))}
          </select>

          {hasActiveFilters ? (
            <button
              type="button"
              onClick={clearFilters}
              className="px-[10px] py-[7px] rounded-[6px] bg-surface-container-high text-on-surface-variant border border-outline-variant font-label text-[12px] font-semibold hover:text-on-surface whitespace-nowrap"
            >
              Reset
            </button>
          ) : null}
        </div>

        <span className="font-mono text-[12px] text-outline tabular-nums whitespace-nowrap">
          {decisions.length} of {summary.total} decisions
        </span>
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

      {/* Decisions Table */}
      <section className="bg-surface-container border border-outline-variant rounded-[8px] overflow-hidden">
        <div className="w-full overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-outline-variant bg-surface-container-lowest">
                <th className="px-[16px] py-[11px] font-label text-[11px] font-semibold text-outline tracking-[0.2px]">
                  Title
                </th>
                <th className="px-[14px] py-[11px] font-label text-[11px] font-semibold text-outline tracking-[0.2px]">
                  Status
                </th>
                <th className="px-[14px] py-[11px] font-label text-[11px] font-semibold text-outline tracking-[0.2px]">
                  Priority
                </th>
                <th className="px-[14px] py-[11px] font-label text-[11px] font-semibold text-outline tracking-[0.2px]">
                  Category
                </th>
                <th className="px-[14px] py-[11px] font-label text-[11px] font-semibold text-outline tracking-[0.2px]">
                  Owner
                </th>
                <th className="px-[14px] py-[11px] font-label text-[11px] font-semibold text-outline tracking-[0.2px] text-right">
                  Deadline
                </th>
                <th className="px-[16px] py-[11px] font-label text-[11px] font-semibold text-outline tracking-[0.2px] text-right">
                  Updated
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="px-[16px] py-[28px] font-mono text-[13px] text-outline">
                    Loading decision register...
                  </td>
                </tr>
              ) : decisions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-[16px] py-[32px] text-center">
                    <div className="flex flex-col items-center gap-[10px]">
                      <p className="text-[14px] text-on-surface-variant">
                        {hasActiveFilters
                          ? 'No decisions match your active filters.'
                          : 'No decisions logged yet.'}
                      </p>
                      <button
                        type="button"
                        onClick={hasActiveFilters ? clearFilters : openCreateModal}
                        className="px-[14px] py-[7px] rounded-[6px] bg-primary text-on-primary font-label text-[12px] font-semibold hover:bg-primary-container hover:text-on-primary-container"
                      >
                        {hasActiveFilters ? 'Clear filters' : 'Log First Decision'}
                      </button>
                    </div>
                  </td>
                </tr>
              ) : (
                decisions.map((item) => (
                  <tr
                    key={item.id}
                    onClick={() => void openDetailModal(item)}
                    className="hover:bg-surface-container-low cursor-pointer transition-colors duration-100"
                  >
                    <td className="px-[16px] py-[12px] max-w-[380px]">
                      <div className="flex flex-col gap-[3px]">
                        <div className="flex items-center gap-[8px]">
                          <span className="font-title text-[14px] leading-[19px] font-semibold text-on-surface truncate">
                            {item.title}
                          </span>
                        </div>
                        <div className="flex items-center gap-[6px] text-[12px] text-outline truncate">
                          <span className="font-mono text-[11px] tabular-nums shrink-0">
                            {item.id}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">
                            {item.description || 'No additional description'}
                          </span>
                          {isCeo && item.visibility === 'executive' ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-secondary shrink-0">Executive only</span>
                            </>
                          ) : null}
                        </div>
                      </div>
                    </td>
                    <td className="px-[14px] py-[12px]">{renderStatusLabel(item.status)}</td>
                    <td className="px-[14px] py-[12px]">{renderPriorityText(item.priority)}</td>
                    <td className="px-[14px] py-[12px] text-[13px] text-on-surface-variant whitespace-nowrap">
                      {item.category}
                    </td>
                    <td className="px-[14px] py-[12px] text-[13px] text-on-surface whitespace-nowrap">
                      {item.ownerName}
                    </td>
                    <td className="px-[14px] py-[12px] text-right font-mono text-[12px] text-on-surface-variant tabular-nums whitespace-nowrap">
                      {item.deadline}
                    </td>
                    <td className="px-[16px] py-[12px] text-right font-mono text-[12px] text-outline tabular-nums whitespace-nowrap">
                      {new Date(item.updatedAt).toLocaleDateString([], {
                        month: 'short',
                        day: '2-digit',
                      })}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Create / Edit Modal */}
      {formOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-[16px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="decision-form-title"
          onClick={() => setFormOpen(false)}
        >
          <div
            className="w-full max-w-[600px] max-h-[90vh] overflow-y-auto bg-surface-container border border-outline-variant rounded-[8px] p-[20px] flex flex-col gap-[16px]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-[12px] border-b border-outline-variant pb-[12px]">
              <div className="flex flex-col gap-[2px]">
                <h2
                  id="decision-form-title"
                  className="font-headline text-[18px] leading-[24px] font-semibold text-on-surface"
                >
                  {editingDecision ? `Edit ${editingDecision.id}` : 'New Decision Proposal'}
                </h2>
                <p className="text-[12px] text-on-surface-variant">
                  {isCeo
                    ? 'All changes record an immutable entry in Decision History and Activity Timeline.'
                    : 'Proposals enter "Proposed" status for executive review.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                aria-label="Close decision form"
                className="p-[6px] rounded-[6px] bg-surface-container-high text-on-surface-variant border border-outline-variant hover:text-on-surface"
              >
                <X className="w-[16px] h-[16px]" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSaveForm} className="flex flex-col gap-[12px]">
              <label className="flex flex-col gap-[5px]">
                <span className="font-label text-[12px] font-semibold text-on-surface-variant">
                  Decision Title
                </span>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={200}
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="Consolidate Q1 vendor contracts"
                  className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[11px] py-[8px] text-[13px] focus:border-primary focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-[5px]">
                <span className="font-label text-[12px] font-semibold text-on-surface-variant">
                  Description
                </span>
                <textarea
                  rows={3}
                  maxLength={2000}
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  placeholder="Summarize scope, impact, and options..."
                  className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[11px] py-[8px] text-[13px] focus:border-primary focus:outline-none"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-[10px]">
                <label className="flex flex-col gap-[5px]">
                  <span className="font-label text-[12px] font-semibold text-on-surface-variant">
                    Category
                  </span>
                  <select
                    value={formCategory}
                    onChange={(e) => setFormCategory(e.target.value as DecisionCategory)}
                    className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] focus:border-primary focus:outline-none"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-[5px]">
                  <span className="font-label text-[12px] font-semibold text-on-surface-variant">
                    Assigned Owner (Team Member)
                  </span>
                  <select
                    required
                    value={formOwnerId}
                    onChange={(e) => setFormOwnerId(e.target.value)}
                    className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] focus:border-primary focus:outline-none"
                  >
                    {team.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.role})
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-[10px]">
                <label className="flex flex-col gap-[5px]">
                  <span className="font-label text-[12px] font-semibold text-on-surface-variant">
                    Priority
                  </span>
                  <select
                    value={formPriority}
                    onChange={(e) => setFormPriority(e.target.value as DecisionPriority)}
                    className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] focus:border-primary focus:outline-none"
                  >
                    {PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-[5px]">
                  <span className="font-label text-[12px] font-semibold text-on-surface-variant">
                    Deadline
                  </span>
                  <input
                    type="date"
                    required
                    value={formDeadline}
                    onChange={(e) => setFormDeadline(e.target.value)}
                    className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] tabular-nums focus:border-primary focus:outline-none"
                  />
                </label>
              </div>

              {isCeo ? (
                <label className="flex flex-col gap-[5px]">
                  <span className="font-label text-[12px] font-semibold text-on-surface-variant">
                    Visibility Scope
                  </span>
                  <select
                    value={formVisibility}
                    onChange={(e) => setFormVisibility(e.target.value as DecisionVisibility)}
                    className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] focus:border-primary focus:outline-none"
                  >
                    <option value="operational">Operational (Shared with Admin)</option>
                    <option value="executive">Executive Only (CEO Confidential)</option>
                  </select>
                </label>
              ) : null}

              <label className="flex flex-col gap-[5px]">
                <span className="font-label text-[12px] font-semibold text-on-surface-variant">
                  Supporting Notes / Justification
                </span>
                <textarea
                  rows={3}
                  maxLength={4000}
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder="Financial figures, operational capacity context, or risk trade-offs..."
                  className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[11px] py-[8px] text-[13px] focus:border-primary focus:outline-none"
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
                  onClick={() => setFormOpen(false)}
                  className="px-[14px] py-[8px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[13px] font-semibold hover:bg-surface-bright"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingForm}
                  className="px-[16px] py-[8px] rounded-[6px] bg-primary text-on-primary font-label text-[13px] font-semibold hover:bg-primary-container hover:text-on-primary-container disabled:opacity-60"
                >
                  {isSavingForm
                    ? 'Saving...'
                    : editingDecision
                    ? 'Save Changes'
                    : 'Submit Proposal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Detail & History Modal */}
      {selectedDecision ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-[16px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="decision-detail-title"
          onClick={() => setSelectedDecision(null)}
        >
          <div
            className="w-full max-w-[720px] max-h-[90vh] overflow-y-auto bg-surface-container border border-outline-variant rounded-[8px] p-[20px] flex flex-col gap-[16px]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-[12px] border-b border-outline-variant pb-[12px]">
              <div className="flex flex-col gap-[4px] min-w-0">
                <div className="flex flex-wrap items-center gap-[8px] font-mono text-[11px] text-outline tabular-nums">
                  <span>{selectedDecision.id}</span>
                  <span aria-hidden="true">·</span>
                  <span>{selectedDecision.category}</span>
                  <span aria-hidden="true">·</span>
                  <span>Due {selectedDecision.deadline}</span>
                  {selectedDecision.visibility === 'executive' ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-secondary">Executive only</span>
                    </>
                  ) : null}
                </div>
                <h2
                  id="decision-detail-title"
                  className="font-headline text-[20px] leading-[26px] font-semibold text-on-surface"
                >
                  {selectedDecision.title}
                </h2>
              </div>

              <div className="flex items-center gap-[8px] shrink-0">
                {isCeo || canAdminEditSelected(selectedDecision) ? (
                  <button
                    type="button"
                    onClick={() => openEditModal(selectedDecision)}
                    className="inline-flex items-center gap-[5px] px-[10px] py-[6px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[12px] font-semibold hover:bg-surface-bright"
                  >
                    <Edit3 className="w-[13px] h-[13px]" aria-hidden="true" />
                    <span>Edit</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setSelectedDecision(null)}
                  aria-label="Close decision details"
                  className="p-[6px] rounded-[6px] bg-surface-container-high text-on-surface-variant border border-outline-variant hover:text-on-surface"
                >
                  <X className="w-[16px] h-[16px]" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Metadata Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-[12px] border-b border-outline-variant pb-[14px]">
              <div className="flex flex-col gap-[2px]">
                <span className="font-label text-[11px] text-outline">Status</span>
                {renderStatusLabel(selectedDecision.status)}
              </div>
              <div className="flex flex-col gap-[2px]">
                <span className="font-label text-[11px] text-outline">Priority</span>
                {renderPriorityText(selectedDecision.priority)}
              </div>
              <div className="flex flex-col gap-[2px]">
                <span className="font-label text-[11px] text-outline">Assigned Owner</span>
                <span className="text-[13px] font-medium text-on-surface">
                  {selectedDecision.ownerName}
                </span>
              </div>
              <div className="flex flex-col gap-[2px]">
                <span className="font-label text-[11px] text-outline">Proposed By</span>
                <span className="text-[13px] text-on-surface-variant">
                  {selectedDecision.proposedBy}
                </span>
              </div>
            </div>

            {/* Description */}
            <div className="flex flex-col gap-[4px]">
              <span className="font-label text-[12px] font-semibold text-on-surface-variant">
                Description
              </span>
              <p className="text-[13px] leading-[19px] text-on-surface">
                {selectedDecision.description || 'No description provided.'}
              </p>
            </div>

            {/* Supporting Notes */}
            <div className="flex flex-col gap-[6px]">
              <span className="font-label text-[12px] font-semibold text-on-surface-variant">
                Supporting Justification &amp; Notes
              </span>
              {canUpdateNotesOnSelected(selectedDecision) ? (
                <div className="flex flex-col gap-[8px]">
                  <textarea
                    rows={2}
                    maxLength={4000}
                    value={notesDraft}
                    onChange={(e) => setNotesDraft(e.target.value)}
                    className="w-full rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[8px] text-[13px] focus:border-primary focus:outline-none"
                  />
                  {notesDraft.trim() !== selectedDecision.supportingNotes ? (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={isTransitioning}
                        onClick={() => void handleSaveNotesOnly()}
                        className="px-[12px] py-[6px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[12px] font-semibold hover:bg-surface-bright disabled:opacity-50"
                      >
                        Save supporting notes
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : (
                <p className="text-[13px] leading-[19px] text-on-surface-variant bg-surface-container-low border border-outline-variant rounded-[6px] p-[10px]">
                  {selectedDecision.supportingNotes || 'No supporting notes recorded.'}
                </p>
              )}
            </div>

            {/* Role-Gated Action Controls */}
            {isCeo ? (
              <div className="bg-surface-container-low border border-outline-variant rounded-[8px] p-[12px] flex flex-col gap-[10px]">
                <div className="flex items-center justify-between gap-[8px]">
                  <span className="inline-flex items-center gap-[6px] font-label text-[12px] font-semibold text-primary">
                    <ShieldCheck className="w-[14px] h-[14px]" aria-hidden="true" />
                    <span>Executive Decision Controls</span>
                  </span>
                </div>

                <input
                  type="text"
                  value={actionNote}
                  onChange={(e) => setActionNote(e.target.value)}
                  placeholder="Optional decision note or rationale recorded in audit history..."
                  aria-label="Decision transition note"
                  className="w-full rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[7px] text-[13px] focus:border-primary focus:outline-none"
                />

                <div className="flex flex-wrap items-center gap-[8px]">
                  {selectedDecision.status === 'Proposed' ? (
                    <button
                      type="button"
                      disabled={isTransitioning}
                      onClick={() => void handleTransition('Under Review')}
                      className="px-[12px] py-[7px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[12px] font-semibold hover:bg-surface-bright disabled:opacity-50 whitespace-nowrap"
                    >
                      Move to Review
                    </button>
                  ) : null}

                  {selectedDecision.status === 'Proposed' ||
                  selectedDecision.status === 'Under Review' ||
                  selectedDecision.status === 'On Hold' ? (
                    <>
                      <button
                        type="button"
                        disabled={isTransitioning}
                        onClick={() => void handleTransition('Approved')}
                        className="px-[14px] py-[7px] rounded-[6px] bg-primary text-on-primary font-label text-[12px] font-semibold hover:bg-primary-container hover:text-on-primary-container disabled:opacity-50 whitespace-nowrap"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={isTransitioning}
                        onClick={() => void handleTransition('Rejected')}
                        className="px-[12px] py-[7px] rounded-[6px] bg-error-container text-on-error-container font-label text-[12px] font-semibold hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
                      >
                        Reject
                      </button>
                    </>
                  ) : null}

                  {selectedDecision.status === 'Proposed' ||
                  selectedDecision.status === 'Under Review' ||
                  selectedDecision.status === 'Approved' ? (
                    <button
                      type="button"
                      disabled={isTransitioning}
                      onClick={() => void handleTransition('On Hold')}
                      className="px-[12px] py-[7px] rounded-[6px] bg-secondary-container text-on-secondary-container font-label text-[12px] font-semibold hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
                    >
                      Put On Hold
                    </button>
                  ) : null}

                  {selectedDecision.status === 'On Hold' ? (
                    <button
                      type="button"
                      disabled={isTransitioning}
                      onClick={() => void handleTransition('Under Review')}
                      className="px-[12px] py-[7px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[12px] font-semibold hover:bg-surface-bright disabled:opacity-50 whitespace-nowrap"
                    >
                      Resume Review
                    </button>
                  ) : null}

                  {selectedDecision.status === 'Approved' ? (
                    <button
                      type="button"
                      disabled={isTransitioning}
                      onClick={() => void handleTransition('Completed')}
                      className="px-[14px] py-[7px] rounded-[6px] bg-success-container text-on-success-container font-label text-[12px] font-semibold hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
                    >
                      Mark Completed
                    </button>
                  ) : null}

                  {selectedDecision.status === 'Rejected' ||
                  selectedDecision.status === 'Completed' ? (
                    <button
                      type="button"
                      disabled={isTransitioning}
                      onClick={() => void handleTransition('Under Review')}
                      className="px-[12px] py-[7px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[12px] font-semibold hover:bg-surface-bright disabled:opacity-50 whitespace-nowrap"
                    >
                      Reopen Under Review
                    </button>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="bg-surface-container-low border border-outline-variant rounded-[8px] p-[12px] flex flex-wrap items-center justify-between gap-[10px]">
                <span className="text-[12px] text-on-surface-variant">
                  Executive approval, rejection, hold, and completion actions are restricted to the CEO.
                </span>
                {selectedDecision.status === 'Proposed' ? (
                  <button
                    type="button"
                    disabled={isTransitioning}
                    onClick={() => void handleTransition('Under Review')}
                    className="px-[12px] py-[7px] rounded-[6px] bg-primary text-on-primary font-label text-[12px] font-semibold hover:bg-primary-container hover:text-on-primary-container disabled:opacity-50 whitespace-nowrap"
                  >
                    Submit for Review
                  </button>
                ) : null}
              </div>
            )}

            {detailError ? (
              <div
                role="alert"
                className="bg-error-container text-on-error-container border border-error/30 rounded-[6px] p-[10px] text-[12px]"
              >
                {detailError}
              </div>
            ) : null}

            {/* Immutable Decision History */}
            <div className="flex flex-col gap-[8px] border-t border-outline-variant pt-[12px]">
              <div className="flex items-center gap-[6px]">
                <History className="w-[15px] h-[15px] text-primary" aria-hidden="true" />
                <h3 className="font-headline text-[15px] font-semibold text-on-surface">
                  Decision History ({history.length})
                </h3>
              </div>

              {isLoadingDetail ? (
                <p className="font-mono text-[12px] text-outline">Loading history...</p>
              ) : history.length === 0 ? (
                <p className="text-[12px] text-outline">No history records found.</p>
              ) : (
                <ul className="flex flex-col divide-y divide-outline-variant bg-surface-container-low border border-outline-variant rounded-[8px]">
                  {history.map((entry) => (
                    <li key={entry.id} className="px-[12px] py-[10px] flex flex-col gap-[3px]">
                      <div className="flex flex-wrap items-center justify-between gap-[8px]">
                        <span className="text-[13px] font-semibold text-on-surface">
                          {entry.actorName}{' '}
                          <span className="font-mono text-[11px] font-normal text-outline uppercase">
                            ({entry.actorRole})
                          </span>{' '}
                          <span className="font-normal text-on-surface-variant">
                            · {entry.action.replace(/_/g, ' ')}
                          </span>
                        </span>
                        <span className="font-mono text-[11px] text-outline tabular-nums">
                          {new Date(entry.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <div className="text-[12px] text-on-surface-variant">
                        {entry.previousStatus ? `${entry.previousStatus} → ` : ''}
                        <span className="text-primary font-medium">{entry.newStatus}</span>
                        {entry.note ? ` · ${entry.note}` : ''}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
