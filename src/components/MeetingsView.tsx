import React, { useState, useEffect } from 'react';
import {
  Video,
  Plus,
  Sparkles,
  Calendar,
  Users,
  CheckCircle2,
  XCircle,
  Clock,
  AlertTriangle,
  FileText,
  Trash2,
  ArrowRight,
  ShieldAlert,
  ChevronRight,
  Check,
  X,
  Loader2,
} from 'lucide-react';
import type { MeetingRecord, ExtractedMeetingAction, ExtractedMeetingDecision } from '../types/brief';

interface MeetingsViewProps {
  userRole: 'ceo' | 'admin';
}

export const MeetingsView: React.FC<MeetingsViewProps> = ({ userRole }) => {
  const [meetings, setMeetings] = useState<MeetingRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Modal states
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);

  const [formTitle, setFormTitle] = useState('');
  const [formDate, setFormDate] = useState(new Date().toISOString().slice(0, 10));
  const [formDescription, setFormDescription] = useState('');
  const [formParticipants, setFormParticipants] = useState('');
  const [formTranscript, setFormTranscript] = useState('');

  // Selected meeting for review / inspection
  const [selectedMeeting, setSelectedMeeting] = useState<MeetingRecord | null>(null);
  const [reviewActions, setReviewActions] = useState<Record<string, { status: 'accepted' | 'rejected' | 'pending'; assignedOwner: string; due: string; hours: number; priority: number }>>({});
  const [reviewDecisions, setReviewDecisions] = useState<Record<string, { status: 'accepted' | 'rejected' | 'pending' }>>({});
  const [submittingReview, setSubmittingReview] = useState(false);

  const fetchMeetings = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetch('/api/meetings');
      if (!res.ok) throw new Error('Failed to load meetings.');
      const data = await res.json();
      setMeetings(data.meetings || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error loading meetings.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchMeetings();
  }, []);

  const handleOpenAnalyzeModal = () => {
    setFormTitle('');
    setFormDate(new Date().toISOString().slice(0, 10));
    setFormDescription('');
    setFormParticipants('');
    setFormTranscript('');
    setAnalyzeError(null);
    setIsModalOpen(true);
  };

  const handleAnalyzeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formTranscript.trim() || formTranscript.trim().length < 10) {
      setAnalyzeError('Transcript or meeting notes must be at least 10 characters.');
      return;
    }

    try {
      setAnalyzing(true);
      setAnalyzeError(null);

      const participantNames = formParticipants
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);

      const res = await fetch('/api/meetings/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: formTitle || 'Executive Leadership Sync',
          meetingDate: formDate,
          description: formDescription,
          transcript: formTranscript,
          participantNames,
        }),
      });

      if (!res.ok) {
        const errData = await res.json();
        throw new Error(errData.error || 'Meeting analysis failed.');
      }

      const data = await res.json();
      setIsModalOpen(false);
      await fetchMeetings();
      if (data.meeting) {
        handleSelectMeeting(data.meeting);
      }
    } catch (err) {
      setAnalyzeError(err instanceof Error ? err.message : 'Unable to analyze meeting.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSelectMeeting = (m: MeetingRecord) => {
    setSelectedMeeting(m);
    const actMap: Record<string, { status: 'accepted' | 'rejected' | 'pending'; assignedOwner: string; due: string; hours: number; priority: number }> = {};
    for (const act of m.extractedActions) {
      actMap[act.id] = {
        status: act.status === 'pending' ? 'accepted' : act.status, // default to accepted for convenience
        assignedOwner: act.suggestedOwner,
        due: act.suggestedDue,
        hours: act.hours,
        priority: act.priority,
      };
    }
    setReviewActions(actMap);

    const decMap: Record<string, { status: 'accepted' | 'rejected' | 'pending' }> = {};
    for (const dec of m.extractedDecisions) {
      decMap[dec.id] = {
        status: dec.status === 'pending' ? 'accepted' : dec.status,
      };
    }
    setReviewDecisions(decMap);
  };

  const handleApplyReview = async () => {
    if (!selectedMeeting) return;
    try {
      setSubmittingReview(true);
      const payloadActions = Object.entries(reviewActions).map(([id, val]) => ({
        id,
        status: val.status,
        assignedOwner: val.assignedOwner,
        due: val.due,
        hours: val.hours,
        priority: val.priority,
      }));

      const payloadDecisions = Object.entries(reviewDecisions).map(([id, val]) => ({
        id,
        status: val.status,
      }));

      const res = await fetch(`/api/meetings/${selectedMeeting.id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actions: payloadActions,
          decisions: payloadDecisions,
        }),
      });

      if (!res.ok) {
        const errData = await res.json();
        throw new Error(errData.error || 'Failed to apply review changes.');
      }

      await fetchMeetings();
      setSelectedMeeting(null);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Review submission failed.');
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleDeleteMeeting = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm('Are you sure you want to delete this meeting record and its extracted analysis?')) return;
    try {
      const res = await fetch(`/api/meetings/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to delete meeting.');
      if (selectedMeeting?.id === id) setSelectedMeeting(null);
      await fetchMeetings();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Deletion failed.');
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Header Banner */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 text-indigo-600 dark:text-indigo-400 font-semibold text-sm mb-1">
            <Video className="w-4 h-4" />
            <span>Phase 3 Intelligence Layer</span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Smart Meeting Intelligence
          </h1>
          <p className="text-slate-600 dark:text-slate-400 text-sm mt-1 max-w-2xl">
            Upload leadership transcripts or meeting notes to instantly extract structured summaries, strategic risks, action items, and executive decision proposals with human-in-the-loop review.
          </p>
        </div>
        <button
          onClick={handleOpenAnalyzeModal}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white font-medium rounded-xl shadow-sm transition-all text-sm whitespace-nowrap cursor-pointer"
        >
          <Sparkles className="w-4 h-4" />
          <span>Analyze Meeting Transcript</span>
        </button>
      </div>

      {error && (
        <div className="p-4 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-xl text-red-700 dark:text-red-400 text-sm flex items-center gap-3">
          <ShieldAlert className="w-5 h-5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left List of Meetings */}
        <div className="lg:col-span-5 space-y-3">
          <div className="flex items-center justify-between px-1">
            <h3 className="font-semibold text-slate-900 dark:text-white text-sm uppercase tracking-wider">
              Recorded Meetings ({meetings.length})
            </h3>
          </div>

          {loading ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-12 text-center">
              <Loader2 className="w-8 h-8 animate-spin mx-auto text-indigo-600 mb-3" />
              <p className="text-sm text-slate-500">Loading meeting intelligence...</p>
            </div>
          ) : meetings.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-12 text-center">
              <Video className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-700 mb-3" />
              <h4 className="font-medium text-slate-800 dark:text-slate-200 text-sm">No meetings recorded yet</h4>
              <p className="text-xs text-slate-500 mt-1 max-w-xs mx-auto">
                Click &quot;Analyze Meeting Transcript&quot; above to ingest notes and generate AI insights.
              </p>
            </div>
          ) : (
            <div className="space-y-3 max-h-[700px] overflow-y-auto pr-1">
              {meetings.map((m) => {
                const isSelected = selectedMeeting?.id === m.id;
                return (
                  <div
                    key={m.id}
                    onClick={() => handleSelectMeeting(m)}
                    className={`p-4 rounded-xl border transition-all cursor-pointer text-left ${
                      isSelected
                        ? 'bg-indigo-50/70 dark:bg-indigo-950/30 border-indigo-300 dark:border-indigo-800 shadow-sm'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="font-semibold text-slate-900 dark:text-white text-sm line-clamp-1">
                        {m.title}
                      </h4>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium uppercase tracking-wider ${
                          m.reviewStatus === 'applied'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-400'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-400'
                        }`}
                      >
                        {m.reviewStatus === 'applied' ? 'Applied' : 'Pending Review'}
                      </span>
                    </div>

                    <div className="flex items-center gap-4 text-xs text-slate-500 mt-2">
                      <span className="flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5" />
                        {m.meetingDate}
                      </span>
                      <span className="flex items-center gap-1">
                        <Users className="w-3.5 h-3.5" />
                        {m.participants.length} participants
                      </span>
                    </div>

                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-2 line-clamp-2">
                      {m.summary}
                    </p>

                    <div className="flex items-center justify-between mt-3 pt-3 border-t border-slate-100 dark:border-slate-800/80 text-xs">
                      <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400 font-medium">
                        <span>{m.extractedActions.length} Actions</span>
                        <span>•</span>
                        <span>{m.extractedDecisions.length} Decisions</span>
                      </div>
                      <button
                        onClick={(e) => handleDeleteMeeting(m.id, e)}
                        className="p-1 hover:bg-red-50 dark:hover:bg-red-950/50 rounded text-slate-400 hover:text-red-600 transition-colors"
                        title="Delete meeting"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Meeting Inspection & Review Panel */}
        <div className="lg:col-span-7">
          {selectedMeeting ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-6">
              {/* Meeting Header */}
              <div className="flex items-start justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
                <div>
                  <div className="flex items-center gap-2 text-xs text-indigo-600 dark:text-indigo-400 font-semibold mb-1">
                    <Calendar className="w-3.5 h-3.5" />
                    <span>{selectedMeeting.meetingDate}</span>
                    <span>•</span>
                    <span>Created by {selectedMeeting.createdByEmail}</span>
                  </div>
                  <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                    {selectedMeeting.title}
                  </h2>
                  {selectedMeeting.description && (
                    <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                      {selectedMeeting.description}
                    </p>
                  )}
                </div>
                <button
                  onClick={() => setSelectedMeeting(null)}
                  className="text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Summary */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                  Executive Summary
                </h3>
                <div className="p-4 bg-slate-50 dark:bg-slate-800/50 rounded-xl text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                  {selectedMeeting.summary}
                </div>
              </div>

              {/* Key Points & Risks Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Key Takeaways</h4>
                  <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                    {selectedMeeting.keyPoints.map((pt, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 mt-1.5 flex-shrink-0" />
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-red-600 dark:text-red-400">Identified Risks</h4>
                  <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                    {selectedMeeting.risks.map((rk, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <AlertTriangle className="w-3.5 h-3.5 text-red-500 flex-shrink-0 mt-0.5" />
                        <span>{rk}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Extracted Action Items Review */}
              <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                    Extracted Action Items ({selectedMeeting.extractedActions.length})
                  </h3>
                  <span className="text-[11px] text-slate-400">Accept to create live tasks</span>
                </div>

                <div className="space-y-2.5">
                  {selectedMeeting.extractedActions.map((act) => {
                    const review = reviewActions[act.id] || { status: 'accepted', assignedOwner: act.suggestedOwner, due: act.suggestedDue, hours: act.hours, priority: act.priority };
                    const isAccepted = review.status === 'accepted';
                    const isRejected = review.status === 'rejected';

                    return (
                      <div
                        key={act.id}
                        className={`p-3 rounded-xl border text-xs transition-all ${
                          isAccepted
                            ? 'bg-emerald-50/40 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900/50'
                            : isRejected
                            ? 'bg-slate-50 dark:bg-slate-800/30 border-slate-200 dark:border-slate-800 opacity-60'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="font-medium text-slate-900 dark:text-white flex-1">
                            {act.title}
                            {act.createdTaskId && (
                              <span className="ml-2 px-1.5 py-0.5 bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 rounded font-mono text-[10px]">
                                Task: {act.createdTaskId}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1 flex-shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setReviewActions({
                                  ...reviewActions,
                                  [act.id]: { ...review, status: 'accepted' },
                                })
                              }
                              className={`px-2 py-1 rounded font-medium transition-colors ${
                                isAccepted
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-emerald-100'
                              }`}
                            >
                              Accept
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setReviewActions({
                                  ...reviewActions,
                                  [act.id]: { ...review, status: 'rejected' },
                                })
                              }
                              className={`px-2 py-1 rounded font-medium transition-colors ${
                                isRejected
                                  ? 'bg-red-600 text-white'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-red-100'
                              }`}
                            >
                              Reject
                            </button>
                          </div>
                        </div>

                        {/* Action parameters editor */}
                        {isAccepted && (
                          <div className="grid grid-cols-3 gap-2 mt-2 pt-2 border-t border-emerald-100 dark:border-emerald-900/40">
                            <div>
                              <label className="block text-[10px] text-slate-500 mb-0.5">Owner</label>
                              <input
                                type="text"
                                value={review.assignedOwner}
                                onChange={(e) =>
                                  setReviewActions({
                                    ...reviewActions,
                                    [act.id]: { ...review, assignedOwner: e.target.value },
                                  })
                                }
                                className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2 py-1 text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-slate-500 mb-0.5">Due Date</label>
                              <input
                                type="text"
                                value={review.due}
                                onChange={(e) =>
                                  setReviewActions({
                                    ...reviewActions,
                                    [act.id]: { ...review, due: e.target.value },
                                  })
                                }
                                className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2 py-1 text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-slate-500 mb-0.5">Est Hours</label>
                              <input
                                type="number"
                                value={review.hours}
                                onChange={(e) =>
                                  setReviewActions({
                                    ...reviewActions,
                                    [act.id]: { ...review, hours: Number(e.target.value) || 8 },
                                  })
                                }
                                className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2 py-1 text-xs"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Extracted Decision Proposals Review */}
              {selectedMeeting.extractedDecisions.length > 0 && (
                <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                      Extracted Decision Proposals ({selectedMeeting.extractedDecisions.length})
                    </h3>
                    <span className="text-[11px] text-slate-400">Accept to propose to Executive Decision Register</span>
                  </div>

                  <div className="space-y-2.5">
                    {selectedMeeting.extractedDecisions.map((dec) => {
                      const review = reviewDecisions[dec.id] || { status: 'accepted' };
                      const isAccepted = review.status === 'accepted';
                      const isRejected = review.status === 'rejected';

                      return (
                        <div
                          key={dec.id}
                          className={`p-3 rounded-xl border text-xs transition-all ${
                            isAccepted
                              ? 'bg-indigo-50/40 dark:bg-indigo-950/20 border-indigo-200 dark:border-indigo-900/50'
                              : isRejected
                              ? 'bg-slate-50 dark:bg-slate-800/30 border-slate-200 dark:border-slate-800 opacity-60'
                              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {dec.title}
                              </div>
                              <p className="text-slate-600 dark:text-slate-400 mt-0.5">
                                {dec.description}
                              </p>
                              <div className="flex items-center gap-2 mt-2 text-[10px] text-indigo-600 dark:text-indigo-400 font-medium">
                                <span className="px-1.5 py-0.5 bg-indigo-100 dark:bg-indigo-950 rounded">
                                  {dec.category}
                                </span>
                                <span>Priority: {dec.priority}</span>
                                {dec.createdDecisionId && (
                                  <span className="px-1.5 py-0.5 bg-emerald-100 text-emerald-800 rounded font-mono">
                                    Decision ID: {dec.createdDecisionId}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 flex-shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  setReviewDecisions({
                                    ...reviewDecisions,
                                    [dec.id]: { status: 'accepted' },
                                  })
                                }
                                className={`px-2 py-1 rounded font-medium transition-colors ${
                                  isAccepted
                                    ? 'bg-indigo-600 text-white'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-indigo-100'
                                }`}
                              >
                                Accept
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setReviewDecisions({
                                    ...reviewDecisions,
                                    [dec.id]: { status: 'rejected' },
                                  })
                                }
                                className={`px-2 py-1 rounded font-medium transition-colors ${
                                  isRejected
                                    ? 'bg-red-600 text-white'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-red-100'
                                }`}
                              >
                                Reject
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Submit Review Changes */}
              <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex justify-end">
                <button
                  type="button"
                  onClick={handleApplyReview}
                  disabled={submittingReview}
                  className="inline-flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white font-medium rounded-xl shadow-sm transition-all text-sm disabled:opacity-50 cursor-pointer"
                >
                  {submittingReview ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  <span>Apply Accepted Items to Workspace</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-16 text-center space-y-3">
              <FileText className="w-12 h-12 text-slate-300 dark:text-slate-700 mx-auto" />
              <h3 className="font-semibold text-slate-800 dark:text-slate-200 text-base">Select a meeting to review intelligence</h3>
              <p className="text-sm text-slate-500 max-w-sm mx-auto">
                Inspect AI summaries, verify extracted action items, and instantly convert commitments into live tasks and executive decision proposals.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Analyze Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl overflow-hidden shadow-xl animate-in fade-in zoom-in-95 duration-150">
            <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Sparkles className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                <h3 className="font-bold text-slate-900 dark:text-white text-base">
                  Analyze Meeting Transcript & Notes
                </h3>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAnalyzeSubmit} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
              {analyzeError && (
                <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/50 rounded-xl text-red-700 dark:text-red-400 text-xs">
                  {analyzeError}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Meeting Title
                  </label>
                  <input
                    type="text"
                    required
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    placeholder="e.g. Q4 Executive Strategy Alignment"
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Meeting Date
                  </label>
                  <input
                    type="date"
                    required
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Participants (comma-separated)
                </label>
                <input
                  type="text"
                  value={formParticipants}
                  onChange={(e) => setFormParticipants(e.target.value)}
                  placeholder="e.g. Manuel Kevork Kolanjian, Angelina Gotelli, Eugene Stewart"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Description / Context (optional)
                </label>
                <input
                  type="text"
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  placeholder="Brief context or agenda"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Transcript or Meeting Notes <span className="text-red-500">*</span>
                </label>
                <textarea
                  required
                  rows={8}
                  value={formTranscript}
                  onChange={(e) => setFormTranscript(e.target.value)}
                  placeholder="Paste meeting transcript, Zoom/Teams notes, or executive bullet points here..."
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-3.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={analyzing}
                  className="inline-flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white font-medium rounded-xl shadow-sm transition-all text-sm disabled:opacity-50 cursor-pointer"
                >
                  {analyzing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Analyzing with Groq AI...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" />
                      <span>Run AI Intelligence Analysis</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
