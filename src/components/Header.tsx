import { useRef, type ChangeEvent } from 'react';
import { FileText, FileUp, UserPlus, Zap } from 'lucide-react';
import type { UserRole } from '../types/brief';

interface HeaderProps {
  companyName: string;
  dateLabel: string;
  teamCount: number;
  taskCount: number;
  pendingApprovalsCount: number;
  unassignedCount: number;
  documentsCount: number;
  userRole: UserRole;
  isDemo?: boolean;
  onUploadTeamCsv: (file: File) => void;
  onUploadTasksCsv: (file: File) => void;
  onLoadSample: () => void;
  onOpenDocuments: () => void;
}

export function Header({
  companyName,
  dateLabel,
  teamCount,
  taskCount,
  pendingApprovalsCount,
  unassignedCount,
  documentsCount,
  userRole,
  isDemo,
  onUploadTeamCsv,
  onUploadTasksCsv,
  onLoadSample,
  onOpenDocuments,
}: HeaderProps) {
  const teamInputRef = useRef<HTMLInputElement>(null);
  const tasksInputRef = useRef<HTMLInputElement>(null);
  const isCeo = userRole === 'ceo';
  const canManageWorkspaceData = isCeo || userRole === 'admin';

  const handleTeamFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadTeamCsv(file);
      e.target.value = '';
    }
  };

  const handleTasksFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadTasksCsv(file);
      e.target.value = '';
    }
  };

  return (
    <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-[16px] border-b border-outline-variant pb-[16px]">
      <div className="flex flex-col gap-[4px]">
        <div className="flex flex-wrap items-center gap-[10px]">
          <h1 className="font-headline text-[24px] leading-[30px] tracking-[-0.25px] font-semibold text-on-surface">
            {isCeo ? 'CEO Daily Brief' : 'Operations Console'}
          </h1>
          <span
            id="company-badge"
            role="status"
            className="inline-flex items-center px-[8px] py-[4px] rounded-[4px] bg-surface-container-high text-on-surface-variant border border-outline-variant font-mono tabular-nums"
          >
            <span className="text-[11px] leading-[16px] font-medium">{companyName}</span>
          </span>
          {!isCeo ? (
            <span className="inline-flex items-center px-[8px] py-[4px] rounded-[4px] bg-surface-container-highest text-primary border border-outline-variant font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold uppercase">
              OPERATIONAL CONTROL
            </span>
          ) : null}
          {isDemo ? (
            <span className="inline-flex items-center px-[8px] py-[4px] rounded-[4px] bg-secondary-container text-on-secondary-container font-label text-[11px] leading-[16px] tracking-[0.4px] font-semibold uppercase">
              DEMO SANDBOX
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-[12px] text-on-surface-variant">
          <span className="font-mono text-[11px] leading-[16px] font-medium tabular-nums text-outline">
            {dateLabel}
          </span>
          <span className="text-outline-variant" aria-hidden="true">
            |
          </span>
          <span className="text-[13px] leading-[18px] text-on-surface-variant tabular-nums">
            {isCeo
              ? `${teamCount} team members · ${taskCount} active tasks · ${pendingApprovalsCount} approvals waiting`
              : `${teamCount} team members · ${taskCount} active tasks · ${unassignedCount} unassigned`}
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-[8px]">
        {canManageWorkspaceData ? (
          <>
            <input
              ref={teamInputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              aria-label="Upload team CSV file"
              onChange={handleTeamFileChange}
            />
            <input
              ref={tasksInputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              aria-label="Upload tasks CSV file"
              onChange={handleTasksFileChange}
            />

            <button
              type="button"
              onClick={() => teamInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-[8px] px-[12px] py-[8px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[13px] leading-[18px] tracking-[0.1px] font-semibold hover:bg-surface-bright focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-100 ease-out whitespace-nowrap shrink-0"
            >
              <UserPlus className="w-[15px] h-[15px] text-primary shrink-0" aria-hidden="true" />
              <span>Upload team CSV</span>
            </button>

            <button
              type="button"
              onClick={() => tasksInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-[8px] px-[12px] py-[8px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[13px] leading-[18px] tracking-[0.1px] font-semibold hover:bg-surface-bright focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-100 ease-out whitespace-nowrap shrink-0"
            >
              <FileUp className="w-[15px] h-[15px] text-primary shrink-0" aria-hidden="true" />
              <span>Upload tasks CSV</span>
            </button>
          </>
        ) : null}

        <button
          type="button"
          onClick={onOpenDocuments}
          className="inline-flex items-center justify-center gap-[8px] px-[12px] py-[8px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[13px] leading-[18px] tracking-[0.1px] font-semibold hover:bg-surface-bright focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-100 ease-out whitespace-nowrap shrink-0 tabular-nums"
        >
          <FileText className="w-[15px] h-[15px] text-primary shrink-0" aria-hidden="true" />
          <span>{isCeo ? `Docs (${documentsCount})` : `Ops Docs (${documentsCount})`}</span>
        </button>

        {canManageWorkspaceData ? (
          <button
            type="button"
            onClick={onLoadSample}
            className="inline-flex items-center justify-center gap-[8px] px-[16px] py-[8px] rounded-[6px] bg-primary text-on-primary font-label text-[13px] leading-[18px] tracking-[0.1px] font-semibold hover:bg-primary-container hover:text-on-primary-container focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-100 ease-out whitespace-nowrap shrink-0"
          >
            <Zap className="w-[15px] h-[15px] shrink-0" aria-hidden="true" />
            <span>Load sample company</span>
          </button>
        ) : null}
      </div>
    </header>
  );
}
