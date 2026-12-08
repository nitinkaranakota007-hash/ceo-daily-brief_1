import { BarChart2 } from 'lucide-react';
import type { MemberWorkload, UnassignedSummary } from '../types/brief';
import { normalizeOwnerName } from '../utils/briefLogic';

interface WorkloadTableCardProps {
  workloads: MemberWorkload[];
  unassigned: UnassignedSummary;
  averageUtilization: number;
  absentMemberName: string;
  onSelectMember: (memberName: string) => void;
  onInspectUnassigned: (taskId: string) => void;
}

export function WorkloadTableCard({
  workloads,
  unassigned,
  averageUtilization,
  absentMemberName,
  onSelectMember,
  onInspectUnassigned,
}: WorkloadTableCardProps) {
  const normalizedAbsent = normalizeOwnerName(absentMemberName);

  return (
    <section
      aria-labelledby="heading-workload"
      className="lg:col-span-8 bg-surface-container border border-outline-variant rounded-[8px] p-[16px] flex flex-col gap-[12px]"
    >
      <header className="flex flex-wrap items-center justify-between gap-[8px] border-b border-outline-variant pb-[12px]">
        <div className="flex items-center gap-[8px]">
          <BarChart2 className="w-[17px] h-[17px] text-primary shrink-0" aria-hidden="true" />
          <h2
            id="heading-workload"
            className="font-headline text-[18px] leading-[24px] tracking-[-0.1px] font-semibold text-on-surface"
          >
            Workload per person
          </h2>
        </div>
        <span className="font-mono text-[11px] leading-[16px] font-medium text-outline tabular-nums">
          Avg load: {averageUtilization}%
        </span>
      </header>

      <div className="w-full overflow-x-auto bg-surface-container-low border border-outline-variant rounded-[8px]">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-outline-variant bg-surface-container-lowest">
              <th
                scope="col"
                className="px-[16px] py-[12px] font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold uppercase text-outline"
              >
                Team Member
              </th>
              <th
                scope="col"
                className="px-[12px] py-[12px] font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold uppercase text-outline text-right"
              >
                Tasks
              </th>
              <th
                scope="col"
                className="px-[12px] py-[12px] font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold uppercase text-outline text-right"
              >
                Hours
              </th>
              <th
                scope="col"
                className="px-[12px] py-[12px] font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold uppercase text-outline"
              >
                Utilization
              </th>
              <th
                scope="col"
                className="px-[12px] py-[12px] font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold uppercase text-outline text-right"
              >
                Overdue
              </th>
              <th
                scope="col"
                className="px-[16px] py-[12px] font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold uppercase text-outline text-right"
              >
                Status
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-outline-variant">
            {workloads.length === 0 && unassigned.activeTasks === 0 ? (
              <tr>
                <td
                  colSpan={6}
                  className="px-[16px] py-[24px] text-center text-[13px] leading-[18px] text-on-surface-variant"
                >
                  No team members loaded. Upload a team CSV or load the sample company.
                </td>
              </tr>
            ) : (
              <>
                {workloads.map((person) => {
                  const isAbsent = Boolean(
                    normalizedAbsent && normalizeOwnerName(person.name) === normalizedAbsent,
                  );
                  let statusBadgeClass = 'bg-success-container text-on-success-container';
                  let statusLabel = 'Healthy';
                  let barColor = 'bg-primary';
                  let utilColor = 'text-on-surface';

                  if (isAbsent) {
                    statusBadgeClass =
                      'bg-surface-container-highest text-tertiary border border-outline-variant';
                    statusLabel = 'Absent';
                    barColor = 'bg-tertiary';
                  } else if (person.utilization >= 100) {
                    statusBadgeClass = 'bg-error-container text-on-error-container';
                    statusLabel = 'Overloaded';
                    barColor = 'bg-error';
                    utilColor = 'text-error';
                  } else if (person.utilization >= 85) {
                    statusBadgeClass = 'bg-secondary-container text-on-secondary-container';
                    statusLabel = 'Near cap';
                    barColor = 'bg-secondary';
                    utilColor = 'text-secondary';
                  }

                  const barWidth = Math.min(person.utilization, 100);

                  return (
                    <tr
                      key={person.id}
                      onClick={() => onSelectMember(person.name)}
                      className="hover:bg-surface-container-high transition-colors duration-100 ease-out cursor-pointer"
                      title={`Inspect absence coverage for ${person.name}`}
                    >
                      <td className="px-[16px] py-[12px]">
                        <div className="flex flex-col">
                          <span className="text-[14px] leading-[20px] text-on-surface font-semibold">
                            {person.name}
                          </span>
                          <span className="text-[13px] leading-[18px] text-outline">
                            {person.role}
                          </span>
                        </div>
                      </td>
                      <td className="px-[12px] py-[12px] text-right">
                        <span className="font-mono text-[13px] leading-[18px] font-medium text-on-surface tabular-nums">
                          {person.activeTasks}
                        </span>
                      </td>
                      <td className="px-[12px] py-[12px] text-right">
                        <span className="font-mono text-[13px] leading-[18px] font-medium text-on-surface-variant tabular-nums whitespace-nowrap">
                          {person.assignedHours}h / {person.capacity}h
                        </span>
                      </td>
                      <td className="px-[12px] py-[12px]">
                        <div className="flex items-center gap-[8px] min-w-[120px]">
                          <div className="flex-1 h-[8px] rounded-full bg-surface-container-highest overflow-hidden">
                            <div
                              className={`h-full rounded-full ${barColor} transition-all duration-150`}
                              style={{ width: `${barWidth}%` }}
                            />
                          </div>
                          <span
                            className={`font-mono text-[11px] leading-[16px] font-medium ${utilColor} tabular-nums w-[40px] text-right`}
                          >
                            {person.utilization}%
                          </span>
                        </div>
                      </td>
                      <td className="px-[12px] py-[12px] text-right">
                        <span
                          className={`font-mono text-[13px] leading-[18px] font-medium ${
                            person.overdueCount > 0 ? 'text-error' : 'text-outline'
                          } tabular-nums`}
                        >
                          {person.overdueCount}
                        </span>
                      </td>
                      <td className="px-[16px] py-[12px] text-right">
                        <span
                          className={`inline-flex items-center px-[8px] py-[4px] rounded-[4px] ${statusBadgeClass} font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold whitespace-nowrap`}
                        >
                          {statusLabel}
                        </span>
                      </td>
                    </tr>
                  );
                })}

                {unassigned.activeTasks > 0 ? (
                  <tr
                    onClick={() => {
                      const first = unassigned.tasks[0];
                      if (first) onInspectUnassigned(first.id);
                    }}
                    className="bg-surface-container-lowest/60 hover:bg-surface-container-high transition-colors duration-100 ease-out cursor-pointer"
                    title="Click to assign unmatched or unassigned tasks"
                  >
                    <td className="px-[16px] py-[12px]">
                      <div className="flex flex-col">
                        <span className="text-[14px] leading-[20px] text-secondary font-semibold">
                          Unassigned
                        </span>
                        <span className="text-[13px] leading-[18px] text-outline">
                          Owner missing or unmatched
                        </span>
                      </div>
                    </td>
                    <td className="px-[12px] py-[12px] text-right">
                      <span className="font-mono text-[13px] leading-[18px] font-medium text-on-surface tabular-nums">
                        {unassigned.activeTasks}
                      </span>
                    </td>
                    <td className="px-[12px] py-[12px] text-right">
                      <span className="font-mono text-[13px] leading-[18px] font-medium text-on-surface-variant tabular-nums whitespace-nowrap">
                        {unassigned.assignedHours}h
                      </span>
                    </td>
                    <td className="px-[12px] py-[12px]">
                      <span className="font-mono text-[11px] leading-[16px] font-medium text-outline">
                        Needs owner
                      </span>
                    </td>
                    <td className="px-[12px] py-[12px] text-right">
                      <span
                        className={`font-mono text-[13px] leading-[18px] font-medium ${
                          unassigned.overdueCount > 0 ? 'text-error' : 'text-outline'
                        } tabular-nums`}
                      >
                        {unassigned.overdueCount}
                      </span>
                    </td>
                    <td className="px-[16px] py-[12px] text-right">
                      <span className="inline-flex items-center px-[8px] py-[4px] rounded-[4px] bg-secondary-container text-on-secondary-container font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold whitespace-nowrap">
                        Unassigned
                      </span>
                    </td>
                  </tr>
                ) : null}
              </>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
