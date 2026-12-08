import { useState, type FormEvent } from 'react';
import { ClipboardPlus, ListChecks, Trash2, UserPlus, Users } from 'lucide-react';
import type {
  MemberWorkload,
  TaskItem,
  TaskStatus,
  TeamMember,
  UnassignedSummary,
} from '../types/brief';

interface AdminOpsTriageCardProps {
  unassigned: UnassignedSummary;
  workloads: MemberWorkload[];
  onInspectTask: (taskId: string) => void;
  onShowCoverage: (memberName: string) => void;
}

export function AdminOpsTriageCard({
  unassigned,
  workloads,
  onInspectTask,
  onShowCoverage,
}: AdminOpsTriageCardProps) {
  const overloaded = workloads
    .filter((m) => m.utilization >= 100)
    .sort((a, b) => b.utilization - a.utilization);

  const issueCount = unassigned.tasks.length + overloaded.length;

  return (
    <section
      aria-labelledby="heading-ops-triage"
      className="lg:col-span-4 bg-surface-container border border-outline-variant rounded-[8px] p-[16px] flex flex-col gap-[12px] h-full"
    >
      <header className="flex items-center justify-between gap-[8px] border-b border-outline-variant pb-[12px]">
        <div className="flex items-center gap-[8px]">
          <ListChecks className="w-[17px] h-[17px] text-primary shrink-0" aria-hidden="true" />
          <h2
            id="heading-ops-triage"
            className="font-headline text-[18px] leading-[24px] tracking-[-0.1px] font-semibold text-on-surface"
          >
            Operations triage
          </h2>
        </div>
        <span
          role="status"
          className="inline-flex items-center justify-center px-[8px] py-[4px] rounded-[4px] bg-surface-container-high text-on-surface-variant border border-outline-variant font-mono tabular-nums"
        >
          <span className="text-[11px] leading-[16px] font-medium">{issueCount}</span>
        </span>
      </header>

      {issueCount === 0 ? (
        <div className="bg-surface-container-low border border-outline-variant rounded-[8px] p-[14px] text-[13px] leading-[18px] text-on-surface-variant">
          All tasks are assigned and every team member is operating below 100% capacity.
        </div>
      ) : (
        <div className="flex flex-col gap-[12px]">
          {unassigned.tasks.length > 0 ? (
            <div className="flex flex-col gap-[6px]">
              <span className="font-label text-[11px] leading-[16px] tracking-[0.4px] uppercase font-semibold text-secondary">
                Unassigned tasks ({unassigned.tasks.length})
              </span>
              <ul className="flex flex-col gap-[6px]">
                {unassigned.tasks.slice(0, 4).map((task) => (
                  <li
                    key={task.id}
                    className="bg-surface-container-low border border-outline-variant rounded-[8px] p-[10px] flex items-start justify-between gap-[8px]"
                  >
                    <div className="flex flex-col gap-[2px] min-w-0">
                      <span className="font-title text-[14px] leading-[18px] font-semibold text-on-surface truncate">
                        {task.title}
                      </span>
                      <span className="font-mono text-[11px] leading-[16px] text-outline tabular-nums">
                        Due {task.due} · {task.hours}h · {task.status}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onInspectTask(task.id)}
                      className="px-[8px] py-[4px] rounded-[6px] bg-primary text-on-primary font-label text-[11px] leading-[16px] font-semibold hover:bg-primary-container hover:text-on-primary-container whitespace-nowrap shrink-0"
                    >
                      Assign
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {overloaded.length > 0 ? (
            <div className="flex flex-col gap-[6px]">
              <span className="font-label text-[11px] leading-[16px] tracking-[0.4px] uppercase font-semibold text-error">
                Capacity bottlenecks ({overloaded.length})
              </span>
              <ul className="flex flex-col gap-[6px]">
                {overloaded.slice(0, 4).map((member) => (
                  <li
                    key={member.id}
                    className="bg-surface-container-low border border-outline-variant rounded-[8px] p-[10px] flex items-center justify-between gap-[8px]"
                  >
                    <div className="flex flex-col gap-[2px] min-w-0">
                      <span className="font-title text-[14px] leading-[18px] font-semibold text-on-surface truncate">
                        {member.name}
                      </span>
                      <span className="font-mono text-[11px] leading-[16px] text-error tabular-nums">
                        {member.utilization}% load · {member.assignedHours}/{member.capacity}h
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onShowCoverage(member.name)}
                      className="px-[8px] py-[4px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[11px] leading-[16px] font-semibold hover:bg-surface-bright whitespace-nowrap shrink-0"
                    >
                      Rebalance
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}

interface AdminRosterTaskCardProps {
  team: TeamMember[];
  onAddTeamMember: (member: Omit<TeamMember, 'id'>) => Promise<boolean>;
  onRemoveTeamMember: (memberId: string) => Promise<boolean>;
  onCreateTask: (task: {
    title: string;
    owner: string;
    due: string;
    hours: number;
    status: TaskStatus;
    risk: string;
  }) => Promise<boolean>;
}

export function AdminRosterTaskCard({
  team,
  onAddTeamMember,
  onRemoveTeamMember,
  onCreateTask,
}: AdminRosterTaskCardProps) {
  const [tab, setTab] = useState<'roster' | 'new-task'>('roster');
  const [isSaving, setIsSaving] = useState(false);

  const [memberName, setMemberName] = useState('');
  const [memberRole, setMemberRole] = useState('Operations Specialist');
  const [memberDepartment, setMemberDepartment] = useState('Operations');
  const [memberCapacity, setMemberCapacity] = useState('40');

  const [taskTitle, setTaskTitle] = useState('');
  const [taskOwner, setTaskOwner] = useState('');
  const [taskDue, setTaskDue] = useState('Dec 12');
  const [taskHours, setTaskHours] = useState('6');
  const [taskStatus, setTaskStatus] = useState<TaskStatus>('pending');
  const [taskRisk, setTaskRisk] = useState('');

  const handleAddMember = async (e: FormEvent) => {
    e.preventDefault();
    if (!memberName.trim()) return;
    setIsSaving(true);
    try {
      const ok = await onAddTeamMember({
        name: memberName.trim(),
        role: memberRole.trim() || 'Team Member',
        department: memberDepartment.trim() || 'General',
        capacity: Math.max(1, Math.min(168, Number(memberCapacity) || 40)),
      });
      if (ok) {
        setMemberName('');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleCreateTaskSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim()) return;
    setIsSaving(true);
    try {
      const ok = await onCreateTask({
        title: taskTitle.trim(),
        owner: taskOwner || 'Unassigned',
        due: taskDue.trim() || 'Dec 12',
        hours: Math.max(0.5, Math.min(500, Number(taskHours) || 4)),
        status: taskStatus,
        risk: taskRisk.trim(),
      });
      if (ok) {
        setTaskTitle('');
        setTaskRisk('');
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section
      aria-labelledby="heading-ops-roster"
      className="lg:col-span-4 bg-surface-container border border-outline-variant rounded-[8px] p-[16px] flex flex-col gap-[12px] h-full"
    >
      <header className="flex flex-wrap items-center justify-between gap-[8px] border-b border-outline-variant pb-[12px]">
        <div className="flex items-center gap-[8px]">
          {tab === 'roster' ? (
            <Users className="w-[17px] h-[17px] text-primary shrink-0" aria-hidden="true" />
          ) : (
            <ClipboardPlus className="w-[17px] h-[17px] text-primary shrink-0" aria-hidden="true" />
          )}
          <h2
            id="heading-ops-roster"
            className="font-headline text-[18px] leading-[24px] tracking-[-0.1px] font-semibold text-on-surface"
          >
            {tab === 'roster' ? `Team roster (${team.length})` : 'Create & assign task'}
          </h2>
        </div>

        <div className="inline-flex rounded-[6px] bg-surface-container-low border border-outline-variant p-[2px]">
          <button
            type="button"
            onClick={() => setTab('roster')}
            className={`px-[8px] py-[4px] rounded-[4px] font-label text-[11px] leading-[14px] font-semibold transition-colors ${
              tab === 'roster'
                ? 'bg-primary text-on-primary'
                : 'text-on-surface-variant hover:text-on-surface'
            }`}
          >
            Team ({team.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('new-task')}
            className={`px-[8px] py-[4px] rounded-[4px] font-label text-[11px] leading-[14px] font-semibold transition-colors ${
              tab === 'new-task'
                ? 'bg-primary text-on-primary'
                : 'text-on-surface-variant hover:text-on-surface'
            }`}
          >
            + Task
          </button>
        </div>
      </header>

      {tab === 'roster' ? (
        <div className="flex flex-col gap-[10px]">
          <form
            onSubmit={handleAddMember}
            className="bg-surface-container-low border border-outline-variant rounded-[8px] p-[10px] flex flex-col gap-[8px]"
          >
            <div className="grid grid-cols-2 gap-[8px]">
              <input
                type="text"
                required
                aria-label="New team member name"
                placeholder="Full name"
                value={memberName}
                onChange={(e) => setMemberName(e.target.value)}
                className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[9px] py-[6px] text-[12px] focus:border-primary focus:outline-none"
              />
              <input
                type="text"
                aria-label="New team member job title"
                placeholder="Role (e.g. Manager)"
                value={memberRole}
                onChange={(e) => setMemberRole(e.target.value)}
                className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[9px] py-[6px] text-[12px] focus:border-primary focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-3 gap-[8px]">
              <input
                type="text"
                aria-label="New team member department"
                placeholder="Department"
                value={memberDepartment}
                onChange={(e) => setMemberDepartment(e.target.value)}
                className="col-span-1 rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[9px] py-[6px] text-[12px] focus:border-primary focus:outline-none"
              />
              <input
                type="number"
                min={1}
                max={168}
                aria-label="Weekly hour capacity"
                placeholder="40h"
                value={memberCapacity}
                onChange={(e) => setMemberCapacity(e.target.value)}
                className="col-span-1 rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[9px] py-[6px] text-[12px] tabular-nums focus:border-primary focus:outline-none"
              />
              <button
                type="submit"
                disabled={isSaving}
                className="col-span-1 inline-flex items-center justify-center gap-[4px] px-[8px] py-[6px] rounded-[6px] bg-primary text-on-primary font-label text-[11px] font-semibold hover:bg-primary-container hover:text-on-primary-container disabled:opacity-60"
              >
                <UserPlus className="w-[13px] h-[13px]" aria-hidden="true" />
                <span>Add</span>
              </button>
            </div>
          </form>

          <ul className="flex flex-col gap-[6px] max-h-[220px] overflow-y-auto pr-[2px]">
            {team.map((member) => (
              <li
                key={member.id}
                className="bg-surface-container-low border border-outline-variant rounded-[6px] px-[10px] py-[8px] flex items-center justify-between gap-[8px]"
              >
                <div className="flex flex-col min-w-0">
                  <span className="text-[13px] font-semibold text-on-surface truncate">
                    {member.name}
                  </span>
                  <span className="font-mono text-[11px] text-outline truncate">
                    {member.role} · {member.department} · {member.capacity}h/wk
                  </span>
                </div>
                <button
                  type="button"
                  disabled={isSaving || team.length <= 1}
                  aria-label={`Remove ${member.name}`}
                  onClick={() => {
                    setIsSaving(true);
                    void onRemoveTeamMember(member.id).finally(() => setIsSaving(false));
                  }}
                  className="p-[5px] rounded-[6px] text-outline hover:text-error hover:bg-error-container/40 disabled:opacity-30"
                >
                  <Trash2 className="w-[13px] h-[13px]" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <form onSubmit={handleCreateTaskSubmit} className="flex flex-col gap-[10px]">
          <label className="flex flex-col gap-[4px]">
            <span className="font-label text-[11px] font-semibold text-on-surface-variant">
              Task title
            </span>
            <input
              type="text"
              required
              placeholder="Update Q4 onboarding checklist"
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
              className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[7px] text-[13px] focus:border-primary focus:outline-none"
            />
          </label>

          <div className="grid grid-cols-2 gap-[8px]">
            <label className="flex flex-col gap-[4px]">
              <span className="font-label text-[11px] font-semibold text-on-surface-variant">
                Assign to
              </span>
              <select
                value={taskOwner}
                onChange={(e) => setTaskOwner(e.target.value)}
                className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[9px] py-[7px] text-[12px] focus:border-primary focus:outline-none"
              >
                <option value="">Unassigned</option>
                {team.map((m) => (
                  <option key={m.id} value={m.name}>
                    {m.name} ({m.role})
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-[4px]">
              <span className="font-label text-[11px] font-semibold text-on-surface-variant">
                Status
              </span>
              <select
                value={taskStatus}
                onChange={(e) => setTaskStatus(e.target.value as TaskStatus)}
                className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[9px] py-[7px] text-[12px] focus:border-primary focus:outline-none"
              >
                <option value="pending">Pending</option>
                <option value="on-track">On track</option>
                <option value="at-risk">At risk</option>
                <option value="overdue">Overdue</option>
                <option value="on-hold">On hold</option>
                <option value="completed">Completed</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-[8px]">
            <label className="flex flex-col gap-[4px]">
              <span className="font-label text-[11px] font-semibold text-on-surface-variant">
                Due label
              </span>
              <input
                type="text"
                value={taskDue}
                onChange={(e) => setTaskDue(e.target.value)}
                placeholder="Dec 12"
                className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[7px] text-[12px] focus:border-primary focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-[4px]">
              <span className="font-label text-[11px] font-semibold text-on-surface-variant">
                Est. hours
              </span>
              <input
                type="number"
                min={0.5}
                max={500}
                step={0.5}
                value={taskHours}
                onChange={(e) => setTaskHours(e.target.value)}
                className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[7px] text-[12px] tabular-nums focus:border-primary focus:outline-none"
              />
            </label>
          </div>

          <label className="flex flex-col gap-[4px]">
            <span className="font-label text-[11px] font-semibold text-on-surface-variant">
              Operational note (optional)
            </span>
            <input
              type="text"
              value={taskRisk}
              onChange={(e) => setTaskRisk(e.target.value)}
              placeholder="Dependencies or handoff notes"
              className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[7px] text-[12px] focus:border-primary focus:outline-none"
            />
          </label>

          <button
            type="submit"
            disabled={isSaving}
            className="w-full mt-[2px] inline-flex items-center justify-center gap-[6px] px-[12px] py-[8px] rounded-[6px] bg-primary text-on-primary font-label text-[12px] leading-[18px] font-semibold hover:bg-primary-container hover:text-on-primary-container disabled:opacity-60"
          >
            <ClipboardPlus className="w-[14px] h-[14px]" aria-hidden="true" />
            <span>{isSaving ? 'Saving task...' : 'Create & assign task'}</span>
          </button>
        </form>
      )}
    </section>
  );
}
