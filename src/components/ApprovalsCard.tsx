import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import type { ApprovalDecision, TaskItem, UserRole } from '../types/brief';

interface ApprovalsCardProps {
  approvals: TaskItem[];
  decisions: Record<string, ApprovalDecision>;
  userRole: UserRole;
  onApprove: (taskId: string) => void;
  onHold: (taskId: string) => void;
  onUnhold: (taskId: string) => void;
  onReject: (taskId: string, note: string) => void;
  onResetDecision: (taskId: string) => void;
  onInspectTask: (taskId: string) => void;
}

export function ApprovalsCard({
  approvals,
  decisions,
  userRole,
  onApprove,
  onHold,
  onUnhold,
  onReject,
  onResetDecision,
  onInspectTask,
}: ApprovalsCardProps) {
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectNote, setRejectNote] = useState<string>('');

  const canApproveOrReject = userRole === 'ceo';
  const canHoldOrUnhold = userRole === 'ceo';

  const pendingCount = approvals.filter((t) => {
    const state = decisions[t.id]?.state ?? 'pending';
    return state === 'pending';
  }).length;

  const submitReject = (taskId: string) => {
    onReject(taskId, rejectNote.trim());
    setRejectingId(null);
    setRejectNote('');
  };

  return (
    <section
      aria-labelledby="heading-approvals"
      className="lg:col-span-4 bg-surface-container border border-outline-variant rounded-[8px] p-[16px] flex flex-col gap-[12px] h-full"
    >
      <header className="flex items-center justify-between gap-[8px] border-b border-outline-variant pb-[12px]">
        <div className="flex items-center gap-[8px]">
          <ShieldCheck className="w-[17px] h-[17px] text-secondary shrink-0" aria-hidden="true" />
          <h2
            id="heading-approvals"
            className="font-headline text-[18px] leading-[24px] tracking-[-0.1px] font-semibold text-on-surface"
          >
            Approvals waiting
          </h2>
        </div>
        <span
          role="status"
          className="inline-flex items-center justify-center px-[8px] py-[4px] rounded-[4px] bg-secondary-container text-on-secondary-container font-mono tabular-nums"
        >
          <span className="text-[11px] leading-[16px] font-medium">{pendingCount}</span>
        </span>
      </header>

      <ul className="flex flex-col gap-[8px]">
        {approvals.length === 0 ? (
          <li className="text-[13px] leading-[18px] text-on-surface-variant py-[12px]">
            No approvals waiting.
          </li>
        ) : (
          approvals.map((item) => {
            const decision = decisions[item.id];
            const state = decision?.state ?? 'pending';
            const isRejecting = rejectingId === item.id && canApproveOrReject;

            return (
              <li
                key={item.id}
                className="bg-surface-container-low border border-outline-variant rounded-[8px] p-[12px] flex flex-col gap-[8px]"
              >
                <div className="flex items-start justify-between gap-[8px]">
                  <div className="flex flex-col gap-[4px]">
                    <button
                      type="button"
                      onClick={() => onInspectTask(item.id)}
                      className="text-left font-title text-[15px] leading-[20px] font-semibold text-on-surface hover:text-primary transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-primary rounded-[4px]"
                    >
                      {item.title}
                    </button>
                    <span className="text-[13px] leading-[18px] text-on-surface-variant">
                      {item.owner || 'Unassigned'} · {item.approvalImpact || 'Executive sign-off'}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] leading-[16px] font-medium text-outline tabular-nums shrink-0">
                    {item.due}
                  </span>
                </div>

                {state === 'rejected' && decision?.note ? (
                  <p className="text-[12px] leading-[16px] text-error bg-surface-container-lowest border border-outline-variant rounded-[4px] px-[8px] py-[6px]">
                    Reason: {decision.note}
                  </p>
                ) : null}

                {isRejecting ? (
                  <div className="flex flex-col gap-[8px] pt-[6px] border-t border-outline-variant">
                    <input
                      type="text"
                      value={rejectNote}
                      onChange={(e) => setRejectNote(e.target.value)}
                      placeholder="Optional rejection reason..."
                      aria-label="Rejection reason"
                      className="w-full rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[6px] text-[13px] leading-[18px] focus:border-primary focus:outline-none"
                    />
                    <div className="flex items-center justify-end gap-[6px]">
                      <button
                        type="button"
                        onClick={() => {
                          setRejectingId(null);
                          setRejectNote('');
                        }}
                        className="px-[8px] py-[4px] rounded-[6px] bg-surface-container-high text-on-surface-variant border border-outline-variant font-label text-[11px] leading-[16px] font-semibold hover:text-on-surface whitespace-nowrap"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => submitReject(item.id)}
                        className="px-[8px] py-[4px] rounded-[6px] bg-error-container text-on-error-container font-label text-[11px] leading-[16px] font-semibold hover:opacity-90 whitespace-nowrap"
                      >
                        Confirm reject
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-[8px] pt-[4px] border-t border-outline-variant">
                    <div className="flex flex-col gap-[2px]">
                      {state === 'approved' ? (
                        <span className="inline-flex w-fit items-center px-[8px] py-[4px] rounded-[4px] bg-success-container text-on-success-container font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold">
                          Approved
                        </span>
                      ) : state === 'held' ? (
                        <span className="inline-flex w-fit items-center px-[8px] py-[4px] rounded-[4px] bg-secondary-container text-on-secondary-container font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold">
                          On hold
                        </span>
                      ) : state === 'rejected' ? (
                        <span className="inline-flex w-fit items-center px-[8px] py-[4px] rounded-[4px] bg-error-container text-on-error-container font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold">
                          Rejected
                        </span>
                      ) : (
                        <span className="font-mono text-[11px] leading-[16px] font-medium text-secondary">
                          Awaiting sign-off
                        </span>
                      )}
                      {decision?.decidedBy ? (
                        <span className="font-mono text-[10px] leading-[14px] text-outline">
                          by {decision.decidedBy}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-[4px]">
                      {state === 'pending' ? (
                        <>
                          {canApproveOrReject ? (
                            <button
                              type="button"
                              onClick={() => onApprove(item.id)}
                              className="px-[8px] py-[4px] rounded-[6px] bg-primary text-on-primary font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold hover:bg-primary-container hover:text-on-primary-container focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-100 ease-out whitespace-nowrap shrink-0"
                            >
                              Approve
                            </button>
                          ) : null}
                          {canHoldOrUnhold ? (
                            <button
                              type="button"
                              onClick={() => onHold(item.id)}
                              className="px-[8px] py-[4px] rounded-[6px] bg-surface-container-high text-on-surface-variant border border-outline-variant font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold hover:text-on-surface focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-100 ease-out whitespace-nowrap shrink-0"
                            >
                              Hold
                            </button>
                          ) : null}
                          {canApproveOrReject ? (
                            <button
                              type="button"
                              onClick={() => {
                                setRejectingId(item.id);
                                setRejectNote('');
                              }}
                              className="px-[8px] py-[4px] rounded-[6px] bg-surface-container-high text-error border border-outline-variant font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold hover:bg-error-container hover:text-on-error-container focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-100 ease-out whitespace-nowrap shrink-0"
                            >
                              Reject
                            </button>
                          ) : null}
                        </>
                      ) : state === 'held' ? (
                        <>
                          {canApproveOrReject ? (
                            <button
                              type="button"
                              onClick={() => onApprove(item.id)}
                              className="px-[8px] py-[4px] rounded-[6px] bg-primary text-on-primary font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold hover:bg-primary-container hover:text-on-primary-container focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-100 ease-out whitespace-nowrap shrink-0"
                            >
                              Approve
                            </button>
                          ) : null}
                          {canHoldOrUnhold ? (
                            <button
                              type="button"
                              onClick={() => onUnhold(item.id)}
                              className="px-[8px] py-[4px] rounded-[6px] bg-surface-container-high text-on-surface-variant border border-outline-variant font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold hover:text-on-surface focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-100 ease-out whitespace-nowrap shrink-0"
                            >
                              Unhold
                            </button>
                          ) : null}
                          {canApproveOrReject ? (
                            <button
                              type="button"
                              onClick={() => {
                                setRejectingId(item.id);
                                setRejectNote('');
                              }}
                              className="px-[8px] py-[4px] rounded-[6px] bg-surface-container-high text-error border border-outline-variant font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold hover:bg-error-container hover:text-on-error-container focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-100 ease-out whitespace-nowrap shrink-0"
                            >
                              Reject
                            </button>
                          ) : null}
                        </>
                      ) : canApproveOrReject ? (
                        <button
                          type="button"
                          onClick={() => onResetDecision(item.id)}
                          className="px-[8px] py-[4px] rounded-[6px] bg-surface-container-high text-on-surface-variant border border-outline-variant font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold hover:text-on-surface focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-100 ease-out whitespace-nowrap shrink-0"
                        >
                          Undo
                        </button>
                      ) : null}
                    </div>
                  </div>
                )}
              </li>
            );
          })
        )}
      </ul>
    </section>
  );
}
