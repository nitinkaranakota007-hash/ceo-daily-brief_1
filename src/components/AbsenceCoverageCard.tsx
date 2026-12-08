import type { RefObject } from 'react';
import { UserX } from 'lucide-react';
import type { ReassignmentSuggestion, TeamMember } from '../types/brief';

interface AbsenceCoverageCardProps {
  team: TeamMember[];
  absentMemberName: string;
  suggestions: ReassignmentSuggestion[];
  canReassign: boolean;
  selectRef: RefObject<HTMLSelectElement | null>;
  onSelectAbsentMember: (name: string) => void;
  onApplyReassignment: (taskId: string, toMemberName: string) => void;
}

export function AbsenceCoverageCard({
  team,
  absentMemberName,
  suggestions,
  canReassign,
  selectRef,
  onSelectAbsentMember,
  onApplyReassignment,
}: AbsenceCoverageCardProps) {
  return (
    <section
      aria-labelledby="heading-absent"
      className="lg:col-span-4 bg-surface-container border border-outline-variant rounded-[8px] p-[16px] flex flex-col gap-[12px]"
    >
      <header className="flex items-center justify-between gap-[8px] border-b border-outline-variant pb-[12px]">
        <div className="flex items-center gap-[8px]">
          <UserX className="w-[17px] h-[17px] text-tertiary shrink-0" aria-hidden="true" />
          <h2
            id="heading-absent"
            className="font-headline text-[18px] leading-[24px] tracking-[-0.1px] font-semibold text-on-surface"
          >
            Who is absent?
          </h2>
        </div>
        <span className="font-mono text-[11px] leading-[16px] font-medium text-outline">
          Coverage
        </span>
      </header>

      <label className="flex flex-col gap-[4px] w-full">
        <span className="font-label text-[13px] leading-[18px] tracking-[0.1px] font-semibold text-on-surface-variant">
          Select absent team member
        </span>
        <select
          ref={selectRef}
          id="absent-select"
          value={absentMemberName}
          onChange={(e) => onSelectAbsentMember(e.target.value)}
          className="w-full rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[12px] py-[8px] font-body text-[14px] leading-[20px] focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
        >
          <option value="">None (full team present)</option>
          {team.map((member) => (
            <option key={member.id} value={member.name}>
              {member.name} ({member.role})
            </option>
          ))}
        </select>
      </label>

      <div className="flex flex-col gap-[8px]">
        {!absentMemberName ? (
          <div className="bg-surface-container-low border border-outline-variant rounded-[8px] p-[12px] text-[13px] leading-[18px] text-on-surface-variant">
            Select a team member above to generate workload-aware reassignment suggestions for their
            active tasks.
          </div>
        ) : suggestions.length === 0 ? (
          <div className="bg-surface-container-low border border-outline-variant rounded-[8px] p-[12px] text-[13px] leading-[18px] text-on-surface-variant">
            {absentMemberName} has no active tasks requiring reassignment today.
          </div>
        ) : (
          suggestions.map(({ task, target, currentUtilization, projectedUtilization }) => (
            <div
              key={task.id}
              className="bg-surface-container-low border border-outline-variant rounded-[8px] p-[12px] flex flex-col gap-[8px]"
            >
              <div className="flex items-start justify-between gap-[8px]">
                <span className="font-title text-[15px] leading-[20px] font-semibold text-on-surface">
                  {task.title}
                </span>
                <span className="font-mono text-[11px] leading-[16px] font-medium text-outline tabular-nums shrink-0">
                  {task.hours}h
                </span>
              </div>

              <div className="flex items-center justify-between gap-[8px] pt-[4px] border-t border-outline-variant">
                <div className="flex flex-col">
                  <span
                    className={`text-[13px] leading-[18px] ${
                      projectedUtilization >= 100 ? 'text-secondary' : 'text-success'
                    }`}
                  >
                    Suggest: {target.name}
                  </span>
                  <span className="font-mono text-[11px] leading-[16px] font-medium text-outline tabular-nums">
                    {currentUtilization}% → {projectedUtilization}% load
                  </span>
                </div>
                {canReassign ? (
                  <button
                    type="button"
                    onClick={() => onApplyReassignment(task.id, target.name)}
                    className="px-[8px] py-[4px] rounded-[6px] bg-primary text-on-primary font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold hover:bg-primary-container hover:text-on-primary-container focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-100 ease-out shrink-0 whitespace-nowrap"
                  >
                    Apply
                  </button>
                ) : null}
              </div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
