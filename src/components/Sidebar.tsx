import {
  Activity,
  FileText,
  FlaskConical,
  GitBranch,
  GitCommitHorizontal,
  LayoutDashboard,
  LogOut,
  Menu,
  ShieldAlert,
  Sparkles,
  Video,
  X,
} from 'lucide-react';
import type { AuthUser } from '../types/brief';

export type CommandView =
  | 'daily-brief'
  | 'decisions'
  | 'activity'
  | 'dependencies'
  | 'simulator'
  | 'ask-ai'
  | 'meetings'
  | 'access-audit';

interface SidebarProps {
  companyName: string;
  user: AuthUser;
  activeView: CommandView;
  documentsCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onOpenMobile: () => void;
  onSelectView: (view: CommandView) => void;
  onOpenDocuments: () => void;
  onLogout: () => void;
}

const ROLE_LABELS: Record<AuthUser['role'], string> = {
  ceo: 'CEO',
  admin: 'Admin',
};

const ROLE_BADGE_CLASSES: Record<AuthUser['role'], string> = {
  ceo: 'bg-primary text-on-primary',
  admin: 'bg-secondary-container text-on-secondary-container',
};

export function Sidebar({
  companyName,
  user,
  activeView,
  documentsCount,
  mobileOpen,
  onCloseMobile,
  onOpenMobile,
  onSelectView,
  onOpenDocuments,
  onLogout,
}: SidebarProps) {
  const canManageAccess = user.role === 'ceo';
  const primaryViewLabel = user.role === 'ceo' ? 'CEO Daily Brief' : 'Operations Console';
  const decisionsLabel = user.role === 'ceo' ? 'Decision Register' : 'Decision Proposals';
  const docsLabel = user.role === 'ceo' ? 'Documents Vault' : 'Operations Docs';
  const isDemo = Boolean(user.isDemo);

  const navContent = (
    <div className="flex flex-col justify-between h-full p-[16px] gap-[20px]">
      <div className="flex flex-col gap-[16px]">
        <div className="flex items-center justify-between gap-[8px] border-b border-outline-variant pb-[14px]">
          <div className="flex flex-col min-w-0">
            <span className="font-headline text-[16px] leading-[22px] font-semibold text-on-surface truncate">
              Command Centre
            </span>
            <span className="font-mono text-[11px] leading-[16px] text-outline truncate">
              {companyName}
            </span>
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="lg:hidden p-[6px] rounded-[6px] text-on-surface-variant hover:bg-surface-container-high"
          >
            <X className="w-[16px] h-[16px]" aria-hidden="true" />
          </button>
        </div>

        {isDemo ? (
          <div
            role="status"
            className="px-[10px] py-[8px] rounded-[6px] bg-secondary-container/70 border border-secondary/40 text-on-secondary-container flex flex-col gap-[2px]"
          >
            <span className="font-label text-[10px] leading-[14px] tracking-[0.5px] font-semibold uppercase">
              DEMO ENVIRONMENT
            </span>
            <span className="text-[11px] leading-[15px] opacity-90">
              Synthetic sandbox · Permanent settings locked
            </span>
          </div>
        ) : null}

        <nav aria-label="Command Centre navigation" className="flex flex-col gap-[6px]">
          <span className="px-[8px] font-label text-[11px] leading-[16px] tracking-[0.4px] uppercase text-outline font-semibold">
            {user.role === 'ceo' ? 'Strategic Control' : 'Operational Control'}
          </span>

          <button
            type="button"
            onClick={() => {
              onSelectView('daily-brief');
              onCloseMobile();
            }}
            className={`w-full flex items-center gap-[10px] px-[10px] py-[8px] rounded-[6px] font-label text-[13px] leading-[18px] font-semibold transition-colors duration-100 ${
              activeView === 'daily-brief'
                ? 'bg-primary text-on-primary'
                : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
            }`}
          >
            <LayoutDashboard className="w-[16px] h-[16px] shrink-0" aria-hidden="true" />
            <span>{primaryViewLabel}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectView('decisions');
              onCloseMobile();
            }}
            className={`w-full flex items-center gap-[10px] px-[10px] py-[8px] rounded-[6px] font-label text-[13px] leading-[18px] font-semibold transition-colors duration-100 ${
              activeView === 'decisions'
                ? 'bg-primary text-on-primary'
                : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
            }`}
          >
            <GitCommitHorizontal className="w-[16px] h-[16px] shrink-0" aria-hidden="true" />
            <span>{decisionsLabel}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectView('activity');
              onCloseMobile();
            }}
            className={`w-full flex items-center gap-[10px] px-[10px] py-[8px] rounded-[6px] font-label text-[13px] leading-[18px] font-semibold transition-colors duration-100 ${
              activeView === 'activity'
                ? 'bg-primary text-on-primary'
                : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
            }`}
          >
            <Activity className="w-[16px] h-[16px] shrink-0" aria-hidden="true" />
            <span>Activity Timeline</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectView('dependencies');
              onCloseMobile();
            }}
            className={`w-full flex items-center gap-[10px] px-[10px] py-[8px] rounded-[6px] font-label text-[13px] leading-[18px] font-semibold transition-colors duration-100 ${
              activeView === 'dependencies'
                ? 'bg-primary text-on-primary'
                : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
            }`}
          >
            <GitBranch className="w-[16px] h-[16px] shrink-0" aria-hidden="true" />
            <span>Project Dependencies</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectView('simulator');
              onCloseMobile();
            }}
            className={`w-full flex items-center gap-[10px] px-[10px] py-[8px] rounded-[6px] font-label text-[13px] leading-[18px] font-semibold transition-colors duration-100 ${
              activeView === 'simulator'
                ? 'bg-primary text-on-primary'
                : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
            }`}
          >
            <FlaskConical className="w-[16px] h-[16px] shrink-0" aria-hidden="true" />
            <span>What-If Simulator</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectView('ask-ai');
              onCloseMobile();
            }}
            className={`w-full flex items-center gap-[10px] px-[10px] py-[8px] rounded-[6px] font-label text-[13px] leading-[18px] font-semibold transition-colors duration-100 ${
              activeView === 'ask-ai'
                ? 'bg-primary text-on-primary'
                : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
            }`}
          >
            <Sparkles className="w-[16px] h-[16px] shrink-0 text-indigo-500" aria-hidden="true" />
            <span>Ask Workspace AI</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectView('meetings');
              onCloseMobile();
            }}
            className={`w-full flex items-center gap-[10px] px-[10px] py-[8px] rounded-[6px] font-label text-[13px] leading-[18px] font-semibold transition-colors duration-100 ${
              activeView === 'meetings'
                ? 'bg-primary text-on-primary'
                : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
            }`}
          >
            <Video className="w-[16px] h-[16px] shrink-0 text-indigo-500" aria-hidden="true" />
            <span>Smart Meetings</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onOpenDocuments();
              onCloseMobile();
            }}
            className="w-full flex items-center justify-between gap-[10px] px-[10px] py-[8px] rounded-[6px] font-label text-[13px] leading-[18px] font-semibold text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface transition-colors duration-100"
          >
            <span className="flex items-center gap-[10px]">
              <FileText className="w-[16px] h-[16px] shrink-0 text-primary" aria-hidden="true" />
              <span>{docsLabel}</span>
            </span>
            <span className="font-mono text-[11px] leading-[16px] text-outline tabular-nums">
              {documentsCount}
            </span>
          </button>

          {canManageAccess ? (
            <button
              type="button"
              onClick={() => {
                onSelectView('access-audit');
                onCloseMobile();
              }}
              className={`w-full flex items-center gap-[10px] px-[10px] py-[8px] rounded-[6px] font-label text-[13px] leading-[18px] font-semibold transition-colors duration-100 ${
                activeView === 'access-audit'
                  ? 'bg-primary text-on-primary'
                  : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
              }`}
            >
              <ShieldAlert className="w-[16px] h-[16px] shrink-0" aria-hidden="true" />
              <span>Access &amp; Audit</span>
            </button>
          ) : null}
        </nav>
      </div>

      <div className="border-t border-outline-variant pt-[14px] flex flex-col gap-[10px]">
        <div className="flex items-start justify-between gap-[8px]">
          <div className="flex flex-col min-w-0">
            <span className="text-[13px] leading-[18px] font-semibold text-on-surface truncate">
              {user.name}
            </span>
            <span className="font-mono text-[11px] leading-[16px] text-outline truncate">
              {user.email}
            </span>
          </div>
          <span
            className={`inline-flex items-center px-[6px] py-[2px] rounded-[4px] font-label text-[10px] leading-[14px] tracking-[0.4px] font-semibold uppercase shrink-0 ${ROLE_BADGE_CLASSES[user.role]}`}
          >
            {ROLE_LABELS[user.role]}
          </span>
        </div>

        <button
          type="button"
          onClick={onLogout}
          className="w-full inline-flex items-center justify-center gap-[8px] px-[10px] py-[7px] rounded-[6px] bg-surface-container-high text-on-surface-variant border border-outline-variant font-label text-[12px] leading-[16px] font-semibold hover:text-on-surface hover:bg-surface-bright transition-colors duration-100"
        >
          <LogOut className="w-[14px] h-[14px]" aria-hidden="true" />
          <span>{isDemo ? 'Exit Demo / Switch Role' : 'Sign out'}</span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      <div className="lg:hidden flex items-center justify-between px-[16px] py-[12px] bg-surface-container border-b border-outline-variant">
        <button
          type="button"
          onClick={onOpenMobile}
          aria-label="Open navigation menu"
          className="inline-flex items-center gap-[8px] px-[10px] py-[6px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[12px] font-semibold"
        >
          <Menu className="w-[15px] h-[15px]" aria-hidden="true" />
          <span>Menu</span>
        </button>
        <div className="flex items-center gap-[8px]">
          {isDemo ? (
            <span className="inline-flex items-center px-[6px] py-[2px] rounded-[4px] bg-secondary-container text-on-secondary-container font-label text-[10px] font-semibold uppercase">
              DEMO
            </span>
          ) : null}
          <span className="text-[12px] text-on-surface-variant truncate max-w-[140px]">
            {user.name}
          </span>
          <span
            className={`inline-flex items-center px-[6px] py-[2px] rounded-[4px] font-label text-[10px] font-semibold uppercase ${ROLE_BADGE_CLASSES[user.role]}`}
          >
            {ROLE_LABELS[user.role]}
          </span>
        </div>
      </div>

      {mobileOpen ? (
        <div
          className="fixed inset-0 z-50 lg:hidden flex bg-black/70"
          onClick={onCloseMobile}
        >
          <aside
            className="w-[240px] h-full bg-surface-container border-r border-outline-variant"
            onClick={(e) => e.stopPropagation()}
          >
            {navContent}
          </aside>
        </div>
      ) : null}

      <aside className="hidden lg:flex lg:flex-col lg:w-[240px] lg:shrink-0 bg-surface-container border-r border-outline-variant min-h-screen sticky top-0 max-h-screen">
        {navContent}
      </aside>
    </>
  );
}
