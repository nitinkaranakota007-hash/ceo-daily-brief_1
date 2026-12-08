import { AlertTriangle } from 'lucide-react';
import type { ApprovalDecision, TaskItem } from '../types/brief';
import { isTaskDecisionCleared } from '../utils/briefLogic';

interface OverdueRiskCardProps {
  tasks: TaskItem[];
  decisions: Record<string, ApprovalDecision>;
  onInspectTask: (taskId: string) => void;
}

export function OverdueRiskCard({ tasks, decisions, onInspectTask }: OverdueRiskCardProps) {
  const flagged = tasks.filter(
    (t) =>
      (t.status === 'overdue' || t.status === 'at-risk') &&
      !isTaskDecisionCleared(t, decisions),
  );

  return (
    <section
      aria-labelledby="heading-overdue"
      className="lg:col-span-4 bg-surface-container border border-outline-variant rounded-[8px] p-[16px] flex flex-col gap-[12px] h-full"
    >
      <header className="flex items-center justify-between gap-[8px] border-b border-outline-variant pb-[12px]">
        <div className="flex items-center gap-[8px]">
          <AlertTriangle className="w-[17px] h-[17px] text-error shrink-0" aria-hidden="true" />
          <h2
            id="heading-overdue"
            className="font-headline text-[18px] leading-[24px] tracking-[-0.1px] font-semibold text-on-surface"
          >
            Overdue and at risk
          </h2>
        </div>
        <span
          role="status"
          className="inline-flex items-center justify-center px-[8px] py-[4px] rounded-[4px] bg-error-container text-on-error-container font-mono tabular-nums"
        >
          <span className="text-[11px] leading-[16px] font-medium">{flagged.length}</span>
        </span>
      </header>

      <ul className="flex flex-col gap-[8px]">
        {flagged.length === 0 ? (
          <li className="text-[13px] leading-[18px] text-on-surface-variant py-[12px]">
            No overdue or at-risk items.
          </li>
        ) : (
          flagged.map((item) => {
            const isOverdue = item.status === 'overdue';
            const badgeClass = isOverdue
              ? 'bg-error-container text-on-error-container'
              : 'bg-secondary-container text-on-secondary-container';
            const badgeText = isOverdue ? 'Overdue' : 'At risk';

            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onInspectTask(item.id)}
                  className="w-full text-left bg-surface-container-low border border-outline-variant rounded-[8px] p-[12px] flex flex-col gap-[4px] hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-100 ease-out"
                >
                  <div className="flex items-start justify-between gap-[8px]">
                    <span className="font-title text-[15px] leading-[20px] font-semibold text-on-surface">
                      {item.title}
                    </span>
                    <span
                      className={`inline-flex items-center px-[8px] py-[4px] rounded-[4px] ${badgeClass} font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold shrink-0 whitespace-nowrap`}
                    >
                      {badgeText}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-[8px] text-[13px] leading-[18px] text-on-surface-variant">
                    <span>{item.owner || 'Unassigned'}</span>
                    <span className="font-mono text-[11px] leading-[16px] font-medium text-outline tabular-nums">
                      {item.due}
                    </span>
                  </div>
                  {item.risk ? (
                    <p className="text-[13px] leading-[18px] text-outline">{item.risk}</p>
                  ) : null}
                </button>
              </li>
            );
          })
        )}
      </ul>
    </section>
  );
}
