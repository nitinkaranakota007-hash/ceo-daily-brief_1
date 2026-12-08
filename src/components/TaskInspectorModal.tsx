import { useEffect } from 'react';
import { X } from 'lucide-react';
import type { ApprovalDecision, AuthUser, TaskItem, TaskStatus, TeamMember } from '../types/brief';
import { normalizeOwnerName } from '../utils/briefLogic';

interface TaskInspectorModalProps {
  task: TaskItem | null;
  team: TeamMember[];
  decision: ApprovalDecision | undefined;
  currentUser: AuthUser;
  onClose: () => void;
  onReassign: (taskId: string, newOwner: string) => void;
  onUpdateStatus: (taskId: string, status: TaskStatus) => void;
  onApprove: (taskId: string) => void;
  onResetDecision: (taskId: string) => void;
}

export function TaskInspectorModal({
  task,
  team,
  decision,
  currentUser,
  onClose,
  onReassign,
  onUpdateStatus,
  onApprove,
  onResetDecision,
}: TaskInspectorModalProps) {
  useEffect(() => {
    if (!task) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [task, onClose]);

  if (!task) return null;

  const matchedMember = team.find(
    (m) => normalizeOwnerName(m.name) === normalizeOwnerName(task.owner),
  );
  const selectOwnerValue = matchedMember ? matchedMember.name : '';
  const decisionState = decision?.state ?? 'pending';

  const canReassign = currentUser.role === 'ceo' || currentUser.role === 'admin';
  const canApprove = currentUser.role === 'ceo';
  const canUpdateStatus = canReassign;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-[16px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="inspector-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[520px] bg-surface-container border border-outline-variant rounded-[8px] p-[20px] flex flex-col gap-[16px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-[12px] border-b border-outline-variant pb-[12px]">
          <div className="flex flex-col gap-[4px]">
            <span className="font-mono text-[11px] leading-[16px] font-medium text-outline tabular-nums">
              {task.id} · Due {task.due} · {task.hours}h
            </span>
            <h3
              id="inspector-title"
              className="font-headline text-[18px] leading-[24px] font-semibold text-on-surface"
            >
              {task.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close task inspector"
            className="p-[6px] rounded-[6px] bg-surface-container-high text-on-surface-variant border border-outline-variant hover:text-on-surface focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-100"
          >
            <X className="w-[16px] h-[16px]" aria-hidden="true" />
          </button>
        </div>

        {!matchedMember ? (
          <div className="bg-surface-container-low border border-outline-variant rounded-[6px] p-[12px] flex flex-col gap-[4px]">
            <span className="font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold uppercase text-secondary">
              Unassigned Task
            </span>
            <p className="text-[13px] leading-[18px] text-on-surface-variant">
              {task.owner && task.owner.toLowerCase() !== 'unassigned'
                ? `Current owner "${task.owner}" does not match an active team member. Select a team member below.`
                : 'No owner is assigned yet. Choose a team member below to include this task in workload capacity.'}
            </p>
          </div>
        ) : null}

        {task.risk ? (
          <div className="bg-surface-container-low border border-outline-variant rounded-[6px] p-[12px] flex flex-col gap-[4px]">
            <span className="font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold uppercase text-error">
              Risk Note
            </span>
            <p className="text-[13px] leading-[18px] text-on-surface-variant">{task.risk}</p>
          </div>
        ) : null}

        {canApprove && task.approval ? (
          <div className="bg-surface-container-low border border-outline-variant rounded-[6px] p-[12px] flex flex-col gap-[4px]">
            <span className="font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold uppercase text-secondary">
              Executive Sign-off
            </span>
            <p className="text-[13px] leading-[18px] text-on-surface-variant">
              {task.approvalImpact || 'Executive sign-off required'} ·{' '}
              {decisionState === 'approved'
                ? 'Approved'
                : decisionState === 'held'
                ? 'On hold'
                : decisionState === 'rejected'
                ? 'Rejected'
                : 'Awaiting sign-off'}
            </p>
          </div>
        ) : null}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-[12px]">
          <label className="flex flex-col gap-[4px]">
            <span className="font-label text-[12px] leading-[16px] font-semibold text-on-surface-variant">
              Assigned Owner
            </span>
            <select
              disabled={!canReassign}
              value={selectOwnerValue}
              onChange={(e) => onReassign(task.id, e.target.value || 'Unassigned')}
              className="w-full rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[12px] py-[8px] text-[14px] leading-[20px] disabled:opacity-60 focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
            >
              <option value="">Unassigned</option>
              {team.map((member) => (
                <option key={member.id} value={member.name}>
                  {member.name} ({member.role})
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-[4px]">
            <span className="font-label text-[12px] leading-[16px] font-semibold text-on-surface-variant">
              Status
            </span>
            <select
              disabled={!canUpdateStatus}
              value={task.status}
              onChange={(e) => onUpdateStatus(task.id, e.target.value as TaskStatus)}
              className="w-full rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[12px] py-[8px] text-[14px] leading-[20px] disabled:opacity-60 focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
            >
              <option value="overdue">Overdue</option>
              <option value="at-risk">At risk</option>
              <option value="pending">Pending</option>
              <option value="on-track">On track</option>
              <option value="on-hold">On hold</option>
              <option value="completed">Completed</option>
            </select>
          </label>
        </div>

        <div className="flex items-center justify-end gap-[8px] pt-[8px] border-t border-outline-variant">
          {canApprove && task.approval && decisionState !== 'pending' ? (
            <button
              type="button"
              onClick={() => onResetDecision(task.id)}
              className="px-[12px] py-[8px] rounded-[6px] bg-surface-container-high text-on-surface-variant border border-outline-variant font-label text-[13px] leading-[18px] font-semibold hover:text-on-surface focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-100 whitespace-nowrap"
            >
              Reopen sign-off
            </button>
          ) : null}

          {decisionState !== 'approved' &&
          ((task.approval && canApprove) ||
            (!task.approval &&
              canUpdateStatus &&
              (task.status === 'overdue' || task.status === 'at-risk'))) ? (
            <button
              type="button"
              onClick={() => {
                if (task.approval) {
                  onApprove(task.id);
                } else {
                  onUpdateStatus(task.id, 'on-track');
                }
                onClose();
              }}
              className="px-[12px] py-[8px] rounded-[6px] bg-primary text-on-primary font-label text-[13px] leading-[18px] font-semibold hover:bg-primary-container hover:text-on-primary-container focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-100 whitespace-nowrap"
            >
              {task.approval ? 'Approve task' : 'Mark on track'}
            </button>
          ) : null}

          <button
            type="button"
            onClick={onClose}
            className="px-[12px] py-[8px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[13px] leading-[18px] font-semibold hover:bg-surface-bright focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-100 whitespace-nowrap"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
