/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { AbsenceCoverageCard } from './components/AbsenceCoverageCard';
import { AccessAuditView } from './components/AccessAuditView';
import { AskAiView } from './components/AskAiView';
import { MeetingsView } from './components/MeetingsView';
import { ActivityTimelineView } from './components/ActivityTimelineView';
import { AdminOpsTriageCard, AdminRosterTaskCard } from './components/AdminOperationsCards';
import { AiBriefingCard } from './components/AiBriefingCard';
import { ApprovalsCard } from './components/ApprovalsCard';
import { AuthGate } from './components/AuthGate';
import { DecisionRegisterView } from './components/DecisionRegisterView';
import { DependenciesView } from './components/DependenciesView';
import { DocumentsModal } from './components/DocumentsModal';
import { Header } from './components/Header';
import { OverdueRiskCard } from './components/OverdueRiskCard';
import { Sidebar, type CommandView } from './components/Sidebar';
import { SimulatorView } from './components/SimulatorView';
import { TaskInspectorModal } from './components/TaskInspectorModal';
import { TopActionsCard } from './components/TopActionsCard';
import { WorkloadTableCard } from './components/WorkloadTableCard';
import {
  formatTodayLabel,
  MAX_CSV_BYTES,
  parseTasksCsv,
  parseTeamCsv,
  SAMPLE_COMPANY,
  serializeTasksCsv,
  serializeTeamCsv,
} from './data/sampleCompany';
import type {
  ApprovalDecision,
  AuthUser,
  BriefingDocument,
  DocumentClassification,
  ExecutiveBriefing,
  FeedbackNotice,
  TaskItem,
  TaskStatus,
  TeamMember,
  WorkspaceState,
} from './types/brief';
import {
  computeCoverageSuggestions,
  computeTopActions,
  computeWorkloadReport,
  computeWorkspaceSnapshotHash,
} from './utils/briefLogic';
import {
  apiFetch,
  parseJsonResponse,
  setAuthToken,
  setUnauthorizedHandler,
} from './utils/api';

function cloneSampleTeam(): TeamMember[] {
  return SAMPLE_COMPANY.team.map((m) => ({ ...m }));
}

function cloneSampleTasks(): TaskItem[] {
  return SAMPLE_COMPANY.tasks.map((t) => ({ ...t }));
}

function triggerCsvDownload(filename: string, csvText: string): void {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export default function App() {
  const [authChecking, setAuthChecking] = useState(true);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [activeView, setActiveView] = useState<CommandView>('daily-brief');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [companyName, setCompanyName] = useState<string>(SAMPLE_COMPANY.name);
  const [team, setTeam] = useState<TeamMember[]>(cloneSampleTeam);
  const [tasks, setTasks] = useState<TaskItem[]>(cloneSampleTasks);
  const [absentMemberName, setAbsentMemberName] = useState<string>('Elena Vance');
  const [decisions, setDecisions] = useState<Record<string, ApprovalDecision>>({});
  const [documents, setDocuments] = useState<BriefingDocument[]>([]);
  const [lastBriefing, setLastBriefing] = useState<ExecutiveBriefing | null>(null);
  const [isWorkspaceLoading, setIsWorkspaceLoading] = useState(false);

  const [inspectedTaskId, setInspectedTaskId] = useState<string | null>(null);
  const [isDocsModalOpen, setIsDocsModalOpen] = useState<boolean>(false);
  const [isGeneratingBrief, setIsGeneratingBrief] = useState<boolean>(false);
  const [briefingError, setBriefingError] = useState<string | null>(null);
  const [notice, setNotice] = useState<FeedbackNotice | null>(null);
  const [tasksRevision, setTasksRevision] = useState<number>(0);

  const absentSelectRef = useRef<HTMLSelectElement | null>(null);
  const dateLabel = useMemo(() => formatTodayLabel(), []);

  const showNotice = useCallback((tone: FeedbackNotice['tone'], message: string) => {
    const id = `${Date.now()}-${Math.random()}`;
    setNotice({ id, tone, message });
    window.setTimeout(() => {
      setNotice((prev) => (prev?.id === id ? null : prev));
    }, 5000);
  }, []);

  const applyWorkspaceSnapshot = useCallback((data: WorkspaceState) => {
    setCompanyName(data.companyName || SAMPLE_COMPANY.name);
    setTeam(Array.isArray(data.team) ? data.team : cloneSampleTeam());
    setTasks(Array.isArray(data.tasks) ? data.tasks : cloneSampleTasks());
    setAbsentMemberName(data.absentMemberName ?? '');
    setDecisions(data.decisions ?? {});
    setDocuments(Array.isArray(data.documents) ? data.documents : []);
    setLastBriefing(data.lastBriefing ?? null);
  }, []);

  const loadWorkspace = useCallback(async () => {
    setIsWorkspaceLoading(true);
    try {
      const res = await apiFetch('/api/workspace');
      const data = await parseJsonResponse<WorkspaceState & { error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Unable to load workspace state.');
      applyWorkspaceSnapshot(data);
    } catch (err) {
      showNotice(
        'error',
        err instanceof Error ? err.message : 'Unable to load workspace state.',
      );
    } finally {
      setIsWorkspaceLoading(false);
    }
  }, [applyWorkspaceSnapshot, showNotice]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setCurrentUser(null);
      setActiveView('daily-brief');
      setInspectedTaskId(null);
      setIsDocsModalOpen(false);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/status', { cache: 'no-store' })
      .then((res) =>
        parseJsonResponse<{
          needsBootstrap: boolean;
          authenticated: boolean;
          user: AuthUser | null;
        }>(res),
      )
      .then((status) => {
        if (!active) return;
        setNeedsBootstrap(Boolean(status.needsBootstrap));
        setCurrentUser(status.authenticated && status.user ? status.user : null);
        setAuthChecking(false);
      })
      .catch(() => {
        if (!active) return;
        setAuthChecking(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!currentUser) return;
    void loadWorkspace();
  }, [currentUser, loadWorkspace]);

  const handleAuthenticated = (token: string, user: AuthUser) => {
    setAuthToken(token);
    setNeedsBootstrap(false);
    setCurrentUser(user);
    setActiveView('daily-brief');
    setNotice(null);
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session regardless of transport errors
    }
    setAuthToken(null);
    setCurrentUser(null);
    setActiveView('daily-brief');
    setInspectedTaskId(null);
    setIsDocsModalOpen(false);
  };

  const persistWorkspaceContent = async (next: {
    companyName: string;
    team: TeamMember[];
    tasks: TaskItem[];
    absentMemberName: string;
    decisions: Record<string, ApprovalDecision>;
  }): Promise<boolean> => {
    try {
      const res = await apiFetch('/api/workspace', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(next),
      });
      const data = await parseJsonResponse<WorkspaceState & { error?: string }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save workspace changes.');
      }
      applyWorkspaceSnapshot(data);
      return true;
    } catch (err) {
      showNotice(
        'error',
        err instanceof Error ? err.message : 'Failed to save workspace changes.',
      );
      return false;
    }
  };

  const workloadReport = useMemo(
    () => computeWorkloadReport(team, tasks, decisions),
    [team, tasks, decisions],
  );

  const topActions = useMemo(
    () => computeTopActions(tasks, workloadReport, decisions),
    [tasks, workloadReport, decisions],
  );

  const approvalTasks = useMemo(() => tasks.filter((t) => t.approval), [tasks]);

  const pendingApprovalsCount = useMemo(
    () => approvalTasks.filter((t) => (decisions[t.id]?.state ?? 'pending') === 'pending').length,
    [approvalTasks, decisions],
  );

  const coverageSuggestions = useMemo(
    () =>
      computeCoverageSuggestions(
        absentMemberName,
        team,
        tasks,
        workloadReport.workloads,
        decisions,
      ),
    [absentMemberName, team, tasks, workloadReport.workloads, decisions],
  );

  const currentSnapshotHash = useMemo(
    () =>
      computeWorkspaceSnapshotHash(
        companyName,
        team,
        tasks,
        decisions,
        absentMemberName,
        documents.map((d) => d.id),
      ),
    [companyName, team, tasks, decisions, absentMemberName, documents],
  );

  const inspectedTask = useMemo(
    () => tasks.find((t) => t.id === inspectedTaskId) ?? null,
    [tasks, inspectedTaskId],
  );

  if (authChecking) {
    return (
      <div className="min-h-screen w-full bg-surface text-on-surface flex items-center justify-center font-body">
        <span className="font-mono text-[13px] text-outline">Connecting to Command Centre...</span>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <AuthGate needsBootstrap={needsBootstrap} onAuthenticated={handleAuthenticated} />
    );
  }

  const canReassign = currentUser.role === 'ceo' || currentUser.role === 'admin';
  const canApprove = currentUser.role === 'ceo';
  const canGenerateBriefing = currentUser.role === 'ceo';

  const handleLoadSample = async () => {
    try {
      const res = await apiFetch('/api/workspace/reset', { method: 'POST' });
      const data = await parseJsonResponse<WorkspaceState & { error?: string }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Reset failed.');
      }
      applyWorkspaceSnapshot(data);
      setInspectedTaskId(null);
      setBriefingError(null);
      showNotice('info', 'Loaded Vektor Systems sample data.');
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to reset workspace.');
    }
  };

  const handleUploadTeamCsv = (file: File) => {
    if (file.size > MAX_CSV_BYTES) {
      showNotice('error', 'Team CSV exceeds the 2 MB file size limit.');
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => {
      showNotice('error', `Failed to read ${file.name}.`);
    };
    reader.onload = async (ev) => {
      const content = typeof ev.target?.result === 'string' ? ev.target.result : '';
      const { team: parsedTeam, error } = parseTeamCsv(content);
      if (error || parsedTeam.length === 0) {
        showNotice('error', error || 'Could not parse team CSV.');
        return;
      }
      const nextCompany = file.name.replace(/\.csv$/i, '') || 'Uploaded Team';
      const nextAbsent = parsedTeam[0]?.name ?? '';
      const saved = await persistWorkspaceContent({
        companyName: nextCompany,
        team: parsedTeam,
        tasks,
        absentMemberName: nextAbsent,
        decisions,
      });
      if (!saved) return;
      const newTeamReport = computeWorkloadReport(parsedTeam, tasks, decisions);
      const unmatchedMsg =
        newTeamReport.unassigned.activeTasks > 0
          ? ` ${newTeamReport.unassigned.activeTasks} existing task(s) moved to Unassigned.`
          : '';
      showNotice(
        'success',
        `Imported ${parsedTeam.length} team members from ${file.name}.${unmatchedMsg}`,
      );
    };
    reader.readAsText(file);
  };

  const handleUploadTasksCsv = (file: File) => {
    if (file.size > MAX_CSV_BYTES) {
      showNotice('error', 'Tasks CSV exceeds the 2 MB file size limit.');
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => {
      showNotice('error', `Failed to read ${file.name}.`);
    };
    reader.onload = async (ev) => {
      const content = typeof ev.target?.result === 'string' ? ev.target.result : '';
      const { tasks: parsedTasks, error } = parseTasksCsv(content);
      if (error || parsedTasks.length === 0) {
        showNotice('error', error || 'Could not parse tasks CSV.');
        return;
      }
      const saved = await persistWorkspaceContent({
        companyName,
        team,
        tasks: parsedTasks,
        absentMemberName,
        decisions: currentUser.role === 'ceo' ? {} : decisions,
      });
      if (!saved) return;
      setInspectedTaskId(null);
      const nextReport = computeWorkloadReport(
        team,
        parsedTasks,
        currentUser.role === 'ceo' ? {} : decisions,
      );
      const unmatchedMsg =
        nextReport.unassigned.activeTasks > 0
          ? ` ${nextReport.unassigned.activeTasks} task(s) marked Unassigned.`
          : '';
      showNotice(
        'success',
        `Imported ${parsedTasks.length} tasks from ${file.name}.${unmatchedMsg}`,
      );
    };
    reader.readAsText(file);
  };

  const handleSetTaskDecision = async (
    taskId: string,
    state: ApprovalDecision['state'],
    note?: string,
  ) => {
    try {
      const res = await apiFetch(`/api/approvals/${encodeURIComponent(taskId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state, note }),
      });
      const data = await parseJsonResponse<{
        taskId?: string;
        decision?: ApprovalDecision;
        error?: string;
      }>(res);
      if (!res.ok || !data.decision) {
        throw new Error(data.error || 'Failed to update approval decision.');
      }

      setDecisions((prev) => {
        if (state === 'pending') {
          const next = { ...prev };
          delete next[taskId];
          return next;
        }
        return {
          ...prev,
          [taskId]: data.decision!,
        };
      });
    } catch (err) {
      showNotice(
        'error',
        err instanceof Error ? err.message : 'Unable to save approval decision.',
      );
    }
  };

  const handleSelectAbsentMember = (memberName: string) => {
    setAbsentMemberName(memberName);
    if (canReassign) {
      void persistWorkspaceContent({
        companyName,
        team,
        tasks,
        absentMemberName: memberName,
        decisions,
      });
    }
  };

  const handleShowCoverage = (memberName: string) => {
    handleSelectAbsentMember(memberName);
    window.requestAnimationFrame(() => {
      absentSelectRef.current?.focus();
    });
  };

  const handleReassignTask = async (taskId: string, toMemberName: string) => {
    try {
      const res = await apiFetch(`/api/tasks/${encodeURIComponent(taskId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ owner: toMemberName }),
      });
      const data = await parseJsonResponse<{ task?: TaskItem; error?: string }>(res);
      if (!res.ok || !data.task) {
        throw new Error(data.error || 'Failed to reassign task.');
      }
      setTasks((prev) => prev.map((t) => (t.id === taskId ? data.task! : t)));
      setTasksRevision((r) => r + 1);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to reassign task.');
    }
  };

  const handleUpdateTaskStatus = async (taskId: string, status: TaskStatus) => {
    try {
      const res = await apiFetch(`/api/tasks/${encodeURIComponent(taskId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const data = await parseJsonResponse<{ task?: TaskItem; error?: string }>(res);
      if (!res.ok || !data.task) {
        throw new Error(data.error || 'Failed to update task status.');
      }
      setTasks((prev) => prev.map((t) => (t.id === taskId ? data.task! : t)));
      setTasksRevision((r) => r + 1);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to update task status.');
    }
  };

  const handleGenerateBriefing = async () => {
    setIsGeneratingBrief(true);
    setBriefingError(null);
    try {
      const res = await apiFetch('/api/briefing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyName,
          team,
          tasks,
          decisions,
          absentMemberName,
        }),
      });
      const data = await parseJsonResponse<{ briefing?: ExecutiveBriefing; error?: string }>(res);
      if (!res.ok || !data.briefing) {
        throw new Error(data.error || 'Unable to generate AI Executive Briefing.');
      }
      setLastBriefing(data.briefing);
    } catch (err) {
      setBriefingError(
        err instanceof Error ? err.message : 'Unable to generate AI Executive Briefing.',
      );
    } finally {
      setIsGeneratingBrief(false);
    }
  };

  const handleUploadDocument = async (
    file: File,
    meta: { classification: DocumentClassification; category: string; tags: string },
  ) => {
    const formData = new FormData();
    formData.append('classification', meta.classification);
    formData.append('category', meta.category);
    formData.append('tags', meta.tags);
    formData.append('file', file);
    const res = await apiFetch('/api/documents', {
      method: 'POST',
      body: formData,
    });
    const data = await parseJsonResponse<{ document?: BriefingDocument; error?: string }>(res);
    if (!res.ok || !data.document) {
      throw new Error(data.error || 'Upload failed.');
    }
    setDocuments((prev) => [data.document!, ...prev]);
    showNotice('success', `Uploaded ${data.document.name} (${data.document.classification}).`);
  };

  const handleDeleteDocument = async (docId: string) => {
    const res = await apiFetch(`/api/documents/${encodeURIComponent(docId)}`, {
      method: 'DELETE',
    });
    const data = await parseJsonResponse<{ deletedId?: string; error?: string }>(res);
    if (!res.ok) {
      throw new Error(data.error || 'Delete failed.');
    }
    setDocuments((prev) => prev.filter((d) => d.id !== docId));
    showNotice('info', 'Document deleted.');
  };

  const handleAddTeamMember = async (member: Omit<TeamMember, 'id'>): Promise<boolean> => {
    const nextMember: TeamMember = {
      ...member,
      id: `member-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    };
    const saved = await persistWorkspaceContent({
      companyName,
      team: [...team, nextMember],
      tasks,
      absentMemberName,
      decisions,
    });
    if (saved) {
      showNotice('success', `Added ${nextMember.name} (${nextMember.role}) to the team roster.`);
    }
    return saved;
  };

  const handleRemoveTeamMember = async (memberId: string): Promise<boolean> => {
    if (team.length <= 1) return false;
    const removed = team.find((m) => m.id === memberId);
    const nextTeam = team.filter((m) => m.id !== memberId);
    const nextAbsent =
      removed && removed.name === absentMemberName ? nextTeam[0]?.name ?? '' : absentMemberName;
    const saved = await persistWorkspaceContent({
      companyName,
      team: nextTeam,
      tasks,
      absentMemberName: nextAbsent,
      decisions,
    });
    if (saved && removed) {
      showNotice('info', `Removed ${removed.name} from the team roster.`);
    }
    return saved;
  };

  const handleCreateTask = async (input: {
    title: string;
    owner: string;
    due: string;
    hours: number;
    status: TaskStatus;
    risk: string;
  }): Promise<boolean> => {
    const nextTask: TaskItem = {
      id: `TSK-${Date.now().toString(36).toUpperCase().slice(-5)}`,
      title: input.title,
      owner: input.owner || 'Unassigned',
      due: input.due || 'Dec 12',
      hours: input.hours,
      status: input.status,
      risk: input.risk,
      approval: false,
      approvalImpact: '',
      priority: tasks.length + 1,
    };
    const saved = await persistWorkspaceContent({
      companyName,
      team,
      tasks: [...tasks, nextTask],
      absentMemberName,
      decisions,
    });
    if (saved) {
      showNotice(
        'success',
        `Created task "${nextTask.title}"${
          nextTask.owner !== 'Unassigned' ? ` assigned to ${nextTask.owner}` : ''
        }.`,
      );
    }
    return saved;
  };

  return (
    <div className="min-h-screen w-full bg-surface text-on-surface flex flex-col lg:flex-row font-body">
      <Sidebar
        companyName={companyName}
        user={currentUser}
        activeView={activeView}
        documentsCount={documents.length}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onOpenMobile={() => setMobileMenuOpen(true)}
        onSelectView={setActiveView}
        onOpenDocuments={() => setIsDocsModalOpen(true)}
        onLogout={() => void handleLogout()}
      />

      <div className="flex-1 min-w-0 max-w-[1440px] mx-auto px-[24px] py-[24px] flex flex-col gap-[24px]">
        {notice ? (
          <div
            role="status"
            className={`flex items-center justify-between gap-[12px] px-[16px] py-[10px] rounded-[8px] border text-[13px] leading-[18px] ${
              notice.tone === 'error'
                ? 'bg-error-container text-on-error-container border-error/30'
                : notice.tone === 'success'
                ? 'bg-success-container text-on-success-container border-success/30'
                : 'bg-surface-container-high text-on-surface border-outline-variant'
            }`}
          >
            <span>{notice.message}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss notification"
              className="p-[4px] rounded-[4px] hover:bg-black/20 focus-visible:outline-2 focus-visible:outline-primary"
            >
              <X className="w-[14px] h-[14px]" aria-hidden="true" />
            </button>
          </div>
        ) : null}

        {activeView === 'access-audit' && currentUser.role === 'ceo' ? (
          <AccessAuditView currentUser={currentUser} />
        ) : activeView === 'decisions' ? (
          <DecisionRegisterView
            currentUser={currentUser}
            team={team}
            onNotify={showNotice}
          />
        ) : activeView === 'activity' ? (
          <ActivityTimelineView currentUser={currentUser} team={team} />
        ) : activeView === 'dependencies' ? (
          <DependenciesView
            currentUser={currentUser}
            syncRevision={tasksRevision}
            onNotify={showNotice}
            onTaskMutated={loadWorkspace}
            onInspectTask={setInspectedTaskId}
          />
        ) : activeView === 'simulator' ? (
          <SimulatorView
            currentUser={currentUser}
            team={team}
            tasks={tasks}
            onNotify={showNotice}
            onWorkspaceMutated={loadWorkspace}
          />
        ) : activeView === 'ask-ai' ? (
          <AskAiView currentUser={currentUser} onNotify={showNotice} onInspectTask={setInspectedTaskId} />
        ) : activeView === 'meetings' ? (
          <MeetingsView userRole={currentUser.role} />
        ) : (
          <>
            <Header
              companyName={companyName}
              dateLabel={dateLabel}
              teamCount={team.length}
              taskCount={tasks.length}
              pendingApprovalsCount={pendingApprovalsCount}
              unassignedCount={workloadReport.unassigned.activeTasks}
              documentsCount={documents.length}
              userRole={currentUser.role}
              isDemo={Boolean(currentUser.isDemo)}
              onUploadTeamCsv={handleUploadTeamCsv}
              onUploadTasksCsv={handleUploadTasksCsv}
              onLoadSample={handleLoadSample}
              onOpenDocuments={() => setIsDocsModalOpen(true)}
            />

            {isWorkspaceLoading ? (
              <div className="font-mono text-[13px] text-outline py-[24px]">
                Loading persisted workspace data...
              </div>
            ) : currentUser.role === 'ceo' ? (
              <main className="grid grid-cols-1 lg:grid-cols-12 gap-[16px] items-start">
                <TopActionsCard
                  actions={topActions}
                  canApprove={canApprove}
                  onApproveTask={(id) => void handleSetTaskDecision(id, 'approved')}
                  onShowCoverage={handleShowCoverage}
                  onInspectTask={setInspectedTaskId}
                />

                <ApprovalsCard
                  approvals={approvalTasks}
                  decisions={decisions}
                  userRole={currentUser.role}
                  onApprove={(id) => void handleSetTaskDecision(id, 'approved')}
                  onHold={(id) => void handleSetTaskDecision(id, 'held')}
                  onUnhold={(id) => void handleSetTaskDecision(id, 'pending')}
                  onReject={(id, note) => void handleSetTaskDecision(id, 'rejected', note)}
                  onResetDecision={(id) => void handleSetTaskDecision(id, 'pending')}
                  onInspectTask={setInspectedTaskId}
                />

                <OverdueRiskCard
                  tasks={tasks}
                  decisions={decisions}
                  onInspectTask={setInspectedTaskId}
                />

                <WorkloadTableCard
                  workloads={workloadReport.workloads}
                  unassigned={workloadReport.unassigned}
                  averageUtilization={workloadReport.averageUtilization}
                  absentMemberName={absentMemberName}
                  onSelectMember={handleShowCoverage}
                  onInspectUnassigned={setInspectedTaskId}
                />

                <AbsenceCoverageCard
                  team={team}
                  absentMemberName={absentMemberName}
                  suggestions={coverageSuggestions}
                  canReassign={canReassign}
                  selectRef={absentSelectRef}
                  onSelectAbsentMember={handleSelectAbsentMember}
                  onApplyReassignment={(id, toName) => void handleReassignTask(id, toName)}
                />

                <AiBriefingCard
                  briefing={lastBriefing}
                  currentSnapshotHash={currentSnapshotHash}
                  canGenerate={canGenerateBriefing}
                  isGenerating={isGeneratingBrief}
                  error={briefingError}
                  onGenerate={handleGenerateBriefing}
                  onInspectTask={setInspectedTaskId}
                />
              </main>
            ) : (
              <main className="grid grid-cols-1 lg:grid-cols-12 gap-[16px] items-start">
                <AdminOpsTriageCard
                  unassigned={workloadReport.unassigned}
                  workloads={workloadReport.workloads}
                  onInspectTask={setInspectedTaskId}
                  onShowCoverage={handleShowCoverage}
                />

                <AdminRosterTaskCard
                  team={team}
                  onAddTeamMember={handleAddTeamMember}
                  onRemoveTeamMember={handleRemoveTeamMember}
                  onCreateTask={handleCreateTask}
                />

                <OverdueRiskCard
                  tasks={tasks}
                  decisions={decisions}
                  onInspectTask={setInspectedTaskId}
                />

                <WorkloadTableCard
                  workloads={workloadReport.workloads}
                  unassigned={workloadReport.unassigned}
                  averageUtilization={workloadReport.averageUtilization}
                  absentMemberName={absentMemberName}
                  onSelectMember={handleShowCoverage}
                  onInspectUnassigned={setInspectedTaskId}
                />

                <AbsenceCoverageCard
                  team={team}
                  absentMemberName={absentMemberName}
                  suggestions={coverageSuggestions}
                  canReassign={canReassign}
                  selectRef={absentSelectRef}
                  onSelectAbsentMember={handleSelectAbsentMember}
                  onApplyReassignment={(id, toName) => void handleReassignTask(id, toName)}
                />
              </main>
            )}
          </>
        )}
      </div>

      <TaskInspectorModal
        task={inspectedTask}
        team={team}
        decision={inspectedTask ? decisions[inspectedTask.id] : undefined}
        currentUser={currentUser}
        onClose={() => setInspectedTaskId(null)}
        onReassign={(id, toName) => void handleReassignTask(id, toName)}
        onUpdateStatus={(id, status) => void handleUpdateTaskStatus(id, status)}
        onApprove={(id) => void handleSetTaskDecision(id, 'approved')}
        onResetDecision={(id) => void handleSetTaskDecision(id, 'pending')}
      />

      <DocumentsModal
        isOpen={isDocsModalOpen}
        documents={documents}
        userRole={currentUser.role}
        onClose={() => setIsDocsModalOpen(false)}
        onUploadDocument={handleUploadDocument}
        onDeleteDocument={handleDeleteDocument}
        onExportTeamCsv={() =>
          triggerCsvDownload(
            `${companyName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-team.csv`,
            serializeTeamCsv(team),
          )
        }
        onExportTasksCsv={() =>
          triggerCsvDownload(
            `${companyName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-tasks.csv`,
            serializeTasksCsv(tasks),
          )
        }
      />
    </div>
  );
}
