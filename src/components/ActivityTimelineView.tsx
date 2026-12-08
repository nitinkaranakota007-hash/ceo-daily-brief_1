import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckSquare,
  FileText,
  GitCommitHorizontal,
  RefreshCw,
  Search,
  ShieldAlert,
  Users,
} from 'lucide-react';
import type { ActivityCategory, ActivityEvent, AuthUser, TeamMember } from '../types/brief';
import { apiFetch, parseJsonResponse } from '../utils/api';

interface ActivityTimelineViewProps {
  currentUser: AuthUser;
  team: TeamMember[];
}

const CATEGORIES: ActivityCategory[] = ['Task', 'Decision', 'Team', 'Document', 'Administration'];

function formatDateGroupLabel(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return 'Recent Activity';

  const now = new Date();
  const todayKey = now.toISOString().slice(0, 10);
  const yesterday = new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
  const entryKey = date.toISOString().slice(0, 10);

  const formatted = date.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: '2-digit',
    year: 'numeric',
  });

  if (entryKey === todayKey) return `TODAY · ${formatted.toUpperCase()}`;
  if (entryKey === yesterday) return `YESTERDAY · ${formatted.toUpperCase()}`;
  return formatted.toUpperCase();
}

function getCategoryIcon(category: ActivityCategory) {
  if (category === 'Decision') return <GitCommitHorizontal className="w-[15px] h-[15px] text-secondary" aria-hidden="true" />;
  if (category === 'Task') return <CheckSquare className="w-[15px] h-[15px] text-primary" aria-hidden="true" />;
  if (category === 'Team') return <Users className="w-[15px] h-[15px] text-success" aria-hidden="true" />;
  if (category === 'Document') return <FileText className="w-[15px] h-[15px] text-on-surface-variant" aria-hidden="true" />;
  return <ShieldAlert className="w-[15px] h-[15px] text-error" aria-hidden="true" />;
}

export function ActivityTimelineView({ currentUser, team }: ActivityTimelineViewProps) {
  const isCeo = currentUser.role === 'ceo';

  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [availableTypes, setAvailableTypes] = useState<string[]>([]);
  const [availableMembers, setAvailableMembers] = useState<string[]>([]);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [memberFilter, setMemberFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const limit = 25;

  const loadActivity = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        limit: String(limit),
        offset: String(offset),
      });
      if (search.trim()) params.set('search', search.trim());
      if (categoryFilter) params.set('category', categoryFilter);
      if (typeFilter) params.set('type', typeFilter);
      if (memberFilter) params.set('member', memberFilter);
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);

      const res = await apiFetch(`/api/activity?${params.toString()}`);
      const data = await parseJsonResponse<{
        events?: ActivityEvent[];
        total?: number;
        hasMore?: boolean;
        filterOptions?: { types?: string[]; members?: string[] };
        error?: string;
      }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load activity timeline.');
      }
      setEvents(data.events ?? []);
      setTotal(data.total ?? 0);
      setHasMore(Boolean(data.hasMore));
      if (data.filterOptions?.types) setAvailableTypes(data.filterOptions.types);
      if (data.filterOptions?.members) setAvailableMembers(data.filterOptions.members);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load activity timeline.');
    } finally {
      setIsLoading(false);
    }
  }, [offset, search, categoryFilter, typeFilter, memberFilter, fromDate, toDate]);

  useEffect(() => {
    void loadActivity();
  }, [loadActivity]);

  const groupedEvents = useMemo(() => {
    const groups: Array<{ label: string; items: ActivityEvent[] }> = [];
    for (const ev of events) {
      const label = formatDateGroupLabel(ev.createdAt);
      const existing = groups.find((g) => g.label === label);
      if (existing) {
        existing.items.push(ev);
      } else {
        groups.push({ label, items: [ev] });
      }
    }
    return groups;
  }, [events]);

  const memberOptions = useMemo(() => {
    const set = new Set<string>(availableMembers);
    team.forEach((m) => set.add(m.name));
    return Array.from(set).sort();
  }, [availableMembers, team]);

  const hasFilters = Boolean(
    search.trim() || categoryFilter || typeFilter || memberFilter || fromDate || toDate,
  );

  const clearFilters = () => {
    setOffset(0);
    setSearch('');
    setCategoryFilter('');
    setTypeFilter('');
    setMemberFilter('');
    setFromDate('');
    setToDate('');
  };

  return (
    <div className="flex flex-col gap-[20px]">
      <header className="flex flex-wrap items-center justify-between gap-[16px] border-b border-outline-variant pb-[16px]">
        <div className="flex flex-col gap-[4px]">
          <h1 className="font-headline text-[24px] leading-[30px] tracking-[-0.25px] font-semibold text-on-surface text-balance">
            Organisation Activity Timeline
          </h1>
          <p className="text-[13px] leading-[18px] text-on-surface-variant">
            {isCeo
              ? 'Chronological record of all task, decision, document, and governance activity across the company.'
              : 'Chronological record of operational tasks, assignments, proposals, and team updates.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadActivity()}
          className="inline-flex items-center gap-[6px] px-[12px] py-[8px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[13px] leading-[18px] font-semibold hover:bg-surface-bright whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-[14px] h-[14px] ${isLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </header>

      {/* Filter Bar */}
      <section className="bg-surface-container border border-outline-variant rounded-[8px] p-[12px] flex flex-col gap-[10px]">
        <div className="flex flex-wrap items-center gap-[8px]">
          <div className="relative flex-1 min-w-[200px] max-w-[280px]">
            <Search
              className="w-[14px] h-[14px] text-outline absolute left-[10px] top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setOffset(0);
                setSearch(e.target.value);
              }}
              placeholder="Search activity, task, decision..."
              aria-label="Search activity timeline"
              className="w-full rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant pl-[30px] pr-[10px] py-[7px] text-[13px] focus:border-primary focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by activity category"
            value={categoryFilter}
            onChange={(e) => {
              setOffset(0);
              setCategoryFilter(e.target.value);
            }}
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
            aria-label="Filter by activity type"
            value={typeFilter}
            onChange={(e) => {
              setOffset(0);
              setTypeFilter(e.target.value);
            }}
            className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[7px] text-[13px] focus:border-primary focus:outline-none"
          >
            <option value="">All Activity Types</option>
            {availableTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by team member"
            value={memberFilter}
            onChange={(e) => {
              setOffset(0);
              setMemberFilter(e.target.value);
            }}
            className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[7px] text-[13px] focus:border-primary focus:outline-none"
          >
            <option value="">All Team Members</option>
            {memberOptions.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-[10px] border-t border-outline-variant pt-[10px]">
          <div className="flex flex-wrap items-center gap-[8px]">
            <label className="inline-flex items-center gap-[6px] text-[12px] text-on-surface-variant">
              <span>From</span>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setOffset(0);
                  setFromDate(e.target.value);
                }}
                className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[8px] py-[5px] text-[12px] tabular-nums focus:border-primary focus:outline-none"
              />
            </label>
            <label className="inline-flex items-center gap-[6px] text-[12px] text-on-surface-variant">
              <span>To</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => {
                  setOffset(0);
                  setToDate(e.target.value);
                }}
                className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[8px] py-[5px] text-[12px] tabular-nums focus:border-primary focus:outline-none"
              />
            </label>
            {hasFilters ? (
              <button
                type="button"
                onClick={clearFilters}
                className="px-[10px] py-[5px] rounded-[6px] bg-surface-container-high text-on-surface-variant border border-outline-variant font-label text-[12px] font-semibold hover:text-on-surface"
              >
                Clear filters
              </button>
            ) : null}
          </div>

          <span className="font-mono text-[12px] text-outline tabular-nums">
            {total} total event{total === 1 ? '' : 's'}
          </span>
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

      {/* Chronological Feed */}
      <section className="bg-surface-container border border-outline-variant rounded-[8px] p-[16px] flex flex-col gap-[20px]">
        {isLoading ? (
          <div className="font-mono text-[13px] text-outline py-[16px]">
            Loading activity events...
          </div>
        ) : groupedEvents.length === 0 ? (
          <div className="py-[24px] text-center flex flex-col items-center gap-[8px]">
            <Activity className="w-[20px] h-[20px] text-outline" aria-hidden="true" />
            <p className="text-[13px] text-on-surface-variant">
              {hasFilters
                ? 'No activity events matched your filters.'
                : 'No persisted activity events recorded yet.'}
            </p>
            {hasFilters ? (
              <button
                type="button"
                onClick={clearFilters}
                className="px-[12px] py-[6px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[12px] font-semibold hover:bg-surface-bright"
              >
                Reset filters
              </button>
            ) : null}
          </div>
        ) : (
          groupedEvents.map((group) => (
            <div key={group.label} className="flex flex-col gap-[10px]">
              <h2 className="font-mono text-[11px] leading-[16px] font-semibold text-outline tracking-[0.4px] border-b border-outline-variant pb-[6px]">
                {group.label}
              </h2>

              <ul className="flex flex-col divide-y divide-outline-variant">
                {group.items.map((ev) => {
                  const prevStatus =
                    typeof ev.metadata.previousStatus === 'string' ? ev.metadata.previousStatus : null;
                  const newStatus =
                    typeof ev.metadata.newStatus === 'string' ? ev.metadata.newStatus : null;
                  const note = typeof ev.metadata.note === 'string' ? ev.metadata.note : null;

                  return (
                    <li
                      key={ev.id}
                      className="py-[12px] flex items-start justify-between gap-[12px]"
                    >
                      <div className="flex items-start gap-[12px] min-w-0">
                        <div className="w-[32px] h-[32px] rounded-full bg-surface-container-low border border-outline-variant flex items-center justify-center shrink-0 mt-[1px]">
                          {getCategoryIcon(ev.category)}
                        </div>

                        <div className="flex flex-col gap-[4px] min-w-0">
                          <div className="text-[13px] leading-[19px] text-on-surface">
                            <span className="font-semibold">{ev.actorName}</span>{' '}
                            <span className="text-on-surface-variant">{ev.description}</span>
                          </div>

                          <div className="flex flex-wrap items-center gap-[6px] text-[12px] text-outline">
                            <span>{ev.category}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-[11px]">{ev.activityType}</span>
                            {ev.relatedMemberName ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>Team: {ev.relatedMemberName}</span>
                              </>
                            ) : null}
                            {ev.relatedTaskId ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono text-[11px]">{ev.relatedTaskId}</span>
                              </>
                            ) : null}
                            {ev.relatedDecisionId ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono text-[11px]">{ev.relatedDecisionId}</span>
                              </>
                            ) : null}
                            {isCeo && ev.visibility === 'executive' ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-secondary">Executive only</span>
                              </>
                            ) : null}
                          </div>

                          {prevStatus || newStatus || note ? (
                            <div className="mt-[2px] bg-surface-container-low border border-outline-variant rounded-[6px] px-[10px] py-[7px] text-[12px] text-on-surface-variant">
                              {newStatus ? (
                                <span>
                                  {prevStatus ? `${prevStatus} → ` : ''}
                                  <strong className="font-semibold text-on-surface">
                                    {newStatus}
                                  </strong>
                                </span>
                              ) : null}
                              {newStatus && note ? ' · ' : ''}
                              {note ? <span>{note}</span> : null}
                            </div>
                          ) : null}
                        </div>
                      </div>

                      <span className="font-mono text-[11px] leading-[16px] text-outline tabular-nums whitespace-nowrap shrink-0 mt-[2px]">
                        {new Date(ev.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}

        <div className="flex items-center justify-between gap-[8px] border-t border-outline-variant pt-[12px]">
          <span className="font-mono text-[11px] text-outline tabular-nums">
            Showing {total === 0 ? 0 : offset + 1}–{Math.min(offset + events.length, total)} of{' '}
            {total}
          </span>
          <div className="flex items-center gap-[8px]">
            <button
              type="button"
              disabled={offset === 0}
              onClick={() => setOffset((o) => Math.max(0, o - limit))}
              className="px-[10px] py-[6px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[12px] font-semibold hover:bg-surface-bright disabled:opacity-40"
            >
              Newer
            </button>
            <button
              type="button"
              disabled={!hasMore}
              onClick={() => setOffset((o) => o + limit)}
              className="px-[10px] py-[6px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[12px] font-semibold hover:bg-surface-bright disabled:opacity-40"
            >
              Older
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
