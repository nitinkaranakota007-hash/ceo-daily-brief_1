import { Target } from 'lucide-react';
import type { TopActionItem } from '../types/brief';

interface TopActionsCardProps {
  actions: TopActionItem[];
  canApprove: boolean;
  onApproveTask: (taskId: string) => void;
  onShowCoverage: (memberName: string) => void;
  onInspectTask: (taskId: string) => void;
}

export function TopActionsCard({
  actions,
  canApprove,
  onApproveTask,
  onShowCoverage,
  onInspectTask,
}: TopActionsCardProps) {
  const handleActionClick = (action: TopActionItem) => {
    if (action.type === 'approve' && action.taskId) {
      if (canApprove) {
        onApproveTask(action.taskId);
      } else {
        onInspectTask(action.taskId);
      }
    } else if (action.type === 'coverage' && action.memberName) {
      onShowCoverage(action.memberName);
    } else if (action.taskId) {
      onInspectTask(action.taskId);
    }
  };

  return (
    <section
      aria-labelledby="heading-top-actions"
      className="lg:col-span-4 bg-surface-container border border-outline-variant rounded-[8px] p-[16px] flex flex-col gap-[12px] h-full"
    >
      <header className="flex items-center justify-between gap-[8px] border-b border-outline-variant pb-[12px]">
        <div className="flex items-center gap-[8px]">
          <Target className="w-[17px] h-[17px] text-primary shrink-0" aria-hidden="true" />
          <h2
            id="heading-top-actions"
            className="font-headline text-[18px] leading-[24px] tracking-[-0.1px] font-semibold text-on-surface"
          >
            Top 3 actions today
          </h2>
        </div>
        <span className="font-mono text-[11px] leading-[16px] font-medium text-outline tabular-nums">
          Priority
        </span>
      </header>

      <div className="flex flex-col gap-[12px]">
        {actions.length === 0 ? (
          <p className="text-[13px] leading-[18px] text-on-surface-variant py-[12px]">
            All urgent actions cleared for today.
          </p>
        ) : (
          actions.map((act) => {
            const label = act.type === 'approve' && !canApprove ? 'Inspect' : act.cta;
            return (
              <div
                key={act.id}
                className="bg-surface-container-low border border-outline-variant rounded-[8px] p-[12px] flex flex-col gap-[8px]"
              >
                <div className="flex items-center justify-between gap-[8px]">
                  <span className="font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold uppercase text-primary">
                    {act.tag}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleActionClick(act)}
                    className="px-[8px] py-[4px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold hover:bg-primary hover:text-on-primary hover:border-primary focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-100 ease-out whitespace-nowrap shrink-0"
                  >
                    {label}
                  </button>
                </div>
                <p className="font-title text-[15px] leading-[20px] font-semibold text-on-surface text-pretty">
                  {act.title}
                </p>
                <p className="text-[13px] leading-[18px] text-on-surface-variant">{act.meta}</p>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
