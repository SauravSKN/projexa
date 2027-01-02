import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  ExternalLink,
  FileText,
  ListTodo,
  MapPin,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Video,
  XCircle,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import type {
  AttendanceStatus,
  MeetingMode,
  MeetingRequest,
  MeetingsWorkspace,
  OfficialMeeting,
} from '../../../packages/contracts';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LoadingState,
  Modal,
  Notice,
  Select,
  TabButton,
  Textarea,
} from '../components/ui';
import { api, messageFor } from '../services/api';

type WorkspaceTab = 'meetings' | 'requests' | 'attendance' | 'journals' | 'calendar';

function modeBadge(mode: MeetingMode) {
  return mode === 'online' ? (
    <Badge tone="accent">
      <Video className="mr-1 h-3 w-3" /> Online
    </Badge>
  ) : (
    <Badge tone="neutral">
      <MapPin className="mr-1 h-3 w-3" /> Offline
    </Badge>
  );
}

function stateBadge(m: OfficialMeeting) {
  if (m.state === 'cancelled') return <Badge tone="danger">{m.outcome === 'not_held' ? 'Not Held' : 'Cancelled'}</Badge>;
  if (m.outcome === 'held') {
    if (m.report?.state === 'approved') return <Badge tone="success">Report Approved</Badge>;
    if (m.report?.state === 'submitted') return <Badge tone="accent">Report Submitted</Badge>;
    if (m.report?.state === 'changes_requested') return <Badge tone="danger">Changes Requested</Badge>;
    return <Badge tone="accent">Held · Awaiting Report</Badge>;
  }
  if (m.verificationStatus === 'verified') return <Badge tone="success">Verified</Badge>;
  if (m.verificationStatus === 'awaiting_verification') return <Badge tone="accent">Awaiting Verification</Badge>;
  if (m.state === 'completed') return <Badge tone="success">Completed</Badge>;
  return <Badge className="border-[var(--color-info-border)] bg-[var(--color-info-bg)] text-[var(--color-info)]">Confirmed</Badge>;
}

function requestBadge(state: MeetingRequest['state']) {
  if (state === 'approved') return <Badge tone="success">Approved</Badge>;
  if (state === 'corrections') return <Badge tone="accent">Changes Requested</Badge>;
  if (state === 'rejected') return <Badge tone="danger">Denied</Badge>;
  if (state === 'cancelled') return <Badge tone="neutral">Cancelled</Badge>;
  return <Badge tone="accent">Pending Review</Badge>;
}

export function MeetingsWorkspacePage({ role }: { role: 'student' | 'mentor' }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [ws, setWs] = useState<MeetingsWorkspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [tab, setTab] = useState<WorkspaceTab>(() => {
    const q = searchParams.get('tab');
    return q && ['meetings', 'requests', 'attendance', 'journals', 'calendar'].includes(q)
      ? (q as WorkspaceTab)
      : 'meetings';
  });
  const [teamFilter, setTeamFilter] = useState('');
  const [stateFilter, setStateFilter] = useState<'all' | 'scheduled' | 'completed' | 'cancelled'>('all');
  const [modeFilter, setModeFilter] = useState<'all' | 'online' | 'offline'>('all');
  const [pendingOnly, setPendingOnly] = useState(false);
  const [search, setSearch] = useState('');

  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get('item'));

  // Calendar state
  const [calMonth, setCalMonth] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  const [calSelectedDate, setCalSelectedDate] = useState<string | null>(null);

  // Create / Request / Reschedule Modal
  const [scheduleOpen, setScheduleOpen] = useState<
    | null
    | { kind: 'mentorCreate' }
    | { kind: 'studentRequest'; req?: MeetingRequest }
    | { kind: 'reschedule'; meeting: OfficialMeeting }
    | { kind: 'modifyApprove'; req: MeetingRequest }
  >(null);
  const [formTeamId, setFormTeamId] = useState('');
  const [formScope, setFormScope] = useState<'individual' | 'team'>('team');
  const [formTitle, setFormTitle] = useState('');
  const [formAgenda, setFormAgenda] = useState('');
  const [formInstructions, setFormInstructions] = useState('');
  const [formDate, setFormDate] = useState('');
  const [formTime, setFormTime] = useState('10:00');
  const [formDuration, setFormDuration] = useState('45');
  const [formMode, setFormMode] = useState<MeetingMode>('online');
  const [formVenue, setFormVenue] = useState('');
  const [formMilestoneId, setFormMilestoneId] = useState('');
  const [formParticipants, setFormParticipants] = useState<string[]>([]);
  const [formReason, setFormReason] = useState('');

  // Action dialogs
  const [cancelTarget, setCancelTarget] = useState<OfficialMeeting | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const [completeTarget, setCompleteTarget] = useState<OfficialMeeting | null>(null);
  const [completeEntries, setCompleteEntries] = useState<Record<string, AttendanceStatus | ''>>({});
  const [completeDescription, setCompleteDescription] = useState('');

  const [summaryTarget, setSummaryTarget] = useState<OfficialMeeting | null>(null);
  const [summaryDescription, setSummaryDescription] = useState('');

  // Checkpoint 4: Outcome + Shared Report + Mentor Review modals
  const [outcomeTarget, setOutcomeTarget] = useState<OfficialMeeting | null>(null);
  const [outcomeChoice, setOutcomeChoice] = useState<'held' | 'not_held'>('held');
  const [outcomeEntries, setOutcomeEntries] = useState<Record<string, AttendanceStatus | ''>>({});
  const [outcomeAuthRepId, setOutcomeAuthRepId] = useState('');
  const [outcomeReason, setOutcomeReason] = useState('');
  const [outcomeReschedule, setOutcomeReschedule] = useState(false);
  const [outcomeNextDate, setOutcomeNextDate] = useState('');
  const [outcomeNextTime, setOutcomeNextTime] = useState('10:00');
  const [outcomeNextVenue, setOutcomeNextVenue] = useState('Room 301');

  const [reportTarget, setReportTarget] = useState<OfficialMeeting | null>(null);
  const [repNotes, setRepNotes] = useState('');
  const [repAccomplished, setRepAccomplished] = useState<string[]>([]);
  const [repTasks, setRepTasks] = useState<Array<{ clientKey: string; title: string; description: string; assigneeIds: string[] }>>([]);

  const [reviewReportTarget, setReviewReportTarget] = useState<OfficialMeeting | null>(null);
  const [revNotes, setRevNotes] = useState('');
  const [revTasks, setRevTasks] = useState<Array<{ clientKey: string; title: string; description: string; assigneeIds: string[]; points: string }>>([]);
  const [revFeedback, setRevFeedback] = useState('');
  const [revScheduleNext, setRevScheduleNext] = useState(false);
  const [revNextDate, setRevNextDate] = useState('');
  const [revNextTime, setRevNextTime] = useState('10:00');
  const [revNextMode, setRevNextMode] = useState<MeetingMode>('offline');
  const [revNextVenue, setRevNextVenue] = useState('Room 301');

  const [rejectTarget, setRejectTarget] = useState<{ req: MeetingRequest; decision: 'corrections' | 'rejected' } | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const [attDraft, setAttDraft] = useState<Record<string, { status: AttendanceStatus | ''; remarks: string }>>({});
  const [corrModal, setCorrModal] = useState<{ meeting: OfficialMeeting; currentStatus: AttendanceStatus } | null>(null);
  const [corrReason, setCorrReason] = useState('');

  const [journalDraft, setJournalDraft] = useState({
    discussionSummary: '',
    mentorFeedback: '',
    decisionsMade: '',
    nextMeetingSuggestion: '',
    changeReason: '',
  });
  const [studentNoteDraft, setStudentNoteDraft] = useState('');

  const [actionItemOpen, setActionItemOpen] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const reasonInputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setModalError(null);
    setFieldErrors({});
  }, [scheduleOpen, cancelTarget, completeTarget, summaryTarget, outcomeTarget, reportTarget, reviewReportTarget, rejectTarget, corrModal, actionItemOpen]);
  const [aiTitle, setAiTitle] = useState('');
  const [aiDesc, setAiDesc] = useState('');
  const [aiDue, setAiDue] = useState('');
  const [aiMilestone, setAiMilestone] = useState('');
  const [aiAssignees, setAiAssignees] = useState<string[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (teamFilter) params.set('teamId', teamFilter);
      const data = await api.meetingsWorkspace(params);
      setWs(data);
      if (!formTeamId && data.teams.length > 0) {
        setFormTeamId(data.teams[0].id);
      }
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setLoading(false);
    }
  }, [teamFilter, formTeamId]);

  useEffect(() => {
    void load();
  }, [load]);

  const selectedMeeting = useMemo(() => {
    if (!ws) return null;
    if (selectedId) {
      const hit = ws.meetings.find((m) => m.id === selectedId);
      if (hit) return hit;
    }
    return ws.meetings[0] ?? null;
  }, [ws, selectedId]);

  useEffect(() => {
    if (!selectedMeeting) return;
    const initAtt: Record<string, { status: AttendanceStatus | ''; remarks: string }> = {};
    for (const p of selectedMeeting.participants) {
      if (p.removedAt) continue;
      initAtt[p.studentId] = {
        status: p.attendanceStatus === 'unrecorded' ? '' : p.attendanceStatus,
        remarks: p.remarks ?? '',
      };
    }
    setAttDraft(initAtt);
    setJournalDraft({
      discussionSummary: selectedMeeting.journal?.discussionSummary ?? '',
      mentorFeedback: selectedMeeting.journal?.mentorFeedback ?? '',
      decisionsMade: selectedMeeting.journal?.decisionsMade ?? '',
      nextMeetingSuggestion: selectedMeeting.journal?.nextMeetingSuggestion ?? '',
      changeReason: '',
    });
    setStudentNoteDraft(selectedMeeting.myNote ?? '');
  }, [selectedMeeting]);

  const runAction = async (body: Record<string, unknown>, okMsg: string, target: 'page' | 'modal' = 'page') => {
    setBusy(true);
    if (target === 'modal') {
      setModalError(null);
    } else {
      setError(null);
    }
    setToast(null);
    try {
      await api.meetingAction(body);
      setToast(okMsg);
      await load();
      return true;
    } catch (err) {
      if (target === 'modal') {
        setModalError(messageFor(err));
      } else {
        setError(messageFor(err));
      }
      return false;
    } finally {
      setBusy(false);
    }
  };

  const openScheduleModal = (
    cfg:
      | { kind: 'mentorCreate' }
      | { kind: 'studentRequest'; req?: MeetingRequest }
      | { kind: 'reschedule'; meeting: OfficialMeeting }
      | { kind: 'modifyApprove'; req: MeetingRequest },
  ) => {
    const defaultTeam = ws?.teams[0];
    if (cfg.kind === 'mentorCreate') {
      const t = ws?.teams.find((x) => x.id === formTeamId) ?? defaultTeam;
      setFormTeamId(t?.id ?? '');
      setFormTitle('');
      setFormAgenda('');
      setFormInstructions('');
      setFormDate(ws?.institutionDate ?? '');
      setFormTime('10:00');
      setFormDuration('45');
      setFormMode('online');
      setFormVenue('');
      setFormMilestoneId('');
      setFormParticipants(t?.members.map((m) => m.id) ?? []);
      setFormReason('');
    } else if (cfg.kind === 'studentRequest') {
      const r = cfg.req;
      setFormTeamId(r?.teamId ?? defaultTeam?.id ?? '');
      setFormScope(r?.scope ?? 'team');
      setFormTitle(r?.title ?? '');
      setFormAgenda(r?.reason ?? r?.agenda ?? '');
      setFormInstructions('');
      setFormDate(ws?.institutionDate ?? '');
      setFormTime('11:00');
      setFormDuration('30');
      setFormMode('online');
      setFormVenue('');
      setFormMilestoneId('');
      setFormReason('');
    } else if (cfg.kind === 'modifyApprove') {
      const r = cfg.req;
      setFormTeamId(r.teamId);
      setFormTitle(r.title || 'Project Sync');
      setFormAgenda(r.reason ?? r.agenda ?? '');
      setFormInstructions(r.instructions ?? '');
      setFormDate(r.meetingDate ?? ws?.institutionDate ?? '');
      setFormTime(r.startTime ?? '10:00');
      setFormDuration(String(r.durationMinutes ?? 45));
      setFormMode(r.mode ?? 'online');
      setFormVenue(r.venue ?? '');
      setFormMilestoneId('');
      setFormParticipants(r.participantIds.length ? r.participantIds : [r.requestedBy]);
      setFormReason(r.meetingDate ? '' : 'Scheduled in response to student request');
    } else if (cfg.kind === 'reschedule') {
      const m = cfg.meeting;
      setFormTeamId(m.teamId);
      setFormTitle(m.title);
      setFormAgenda(m.agenda);
      setFormInstructions(m.instructions);
      setFormDate(m.dateIst);
      setFormTime(m.startTimeIst);
      setFormDuration(String(m.durationMinutes));
      setFormMode(m.mode);
      setFormVenue(m.venue);
      setFormMilestoneId(m.milestoneId ?? '');
      setFormParticipants(m.participants.filter((p) => !p.removedAt).map((p) => p.studentId));
      setFormReason('');
    }
    setModalError(null);
    setFieldErrors({});
    setScheduleOpen(cfg);
  };

  const submitScheduleModal = async () => {
    if (!scheduleOpen) return;
    setModalError(null);
    const nextErrors: Record<string, string> = {};
    if (scheduleOpen.kind === 'studentRequest') {
      if (formAgenda.trim().length < 5) {
        nextErrors.reason = 'Please enter a reason of at least 5 characters.';
        setFieldErrors(nextErrors);
        reasonInputRef.current?.focus();
        return;
      }
    } else {
      if (formTitle.trim().length < 3) nextErrors.title = 'Enter a meeting title of at least 3 characters.';
      if (!formDate) nextErrors.date = 'Select a meeting date.';
      if (!formTime) nextErrors.time = 'Select a start time.';
      const dur = Number(formDuration);
      if (!Number.isFinite(dur) || dur < 10 || dur > 480) {
        nextErrors.duration = 'Duration must be between 10 and 480 minutes.';
      }
      if (formMode === 'online') {
        if (!formVenue.trim().startsWith('https://')) {
          nextErrors.venue = 'Enter a valid external https:// meeting link.';
        }
      } else if (formVenue.trim().length < 2) {
        nextErrors.venue = 'Enter a physical meeting location.';
      }
      if (scheduleOpen.kind === 'reschedule' && formReason.trim().length < 3) {
        nextErrors.rescheduleReason = 'Provide a short reason for rescheduling.';
      }
      if (Object.keys(nextErrors).length > 0) {
        setFieldErrors(nextErrors);
        return;
      }
    }
    setFieldErrors({});
    const team = ws?.teams.find((t) => t.id === formTeamId);
    const body = {
      title: formTitle,
      agenda: formAgenda,
      instructions: formInstructions,
      meetingDate: formDate,
      startTime: formTime,
      durationMinutes: Number(formDuration),
      mode: formMode,
      venue: formVenue,
      projectId: team?.projectId ?? null,
      milestoneId: formMilestoneId || null,
      participantIds: formParticipants,
      scope: formScope,
    };

    let ok = false;
    if (scheduleOpen.kind === 'mentorCreate') {
      ok = await runAction({ action: 'createMeeting', teamId: formTeamId, body }, 'Meeting scheduled.', 'modal');
    } else if (scheduleOpen.kind === 'studentRequest') {
      const reqBody = { reason: formAgenda, projectId: team?.projectId ?? null, scope: formScope };
      if (scheduleOpen.req) {
        ok = await runAction(
          { action: 'resubmitRequest', id: scheduleOpen.req.id, revision: scheduleOpen.req.revision, body: reqBody },
          'Meeting request resubmitted.',
          'modal',
        );
      } else {
        ok = await runAction({ action: 'createRequest', teamId: formTeamId, body: reqBody }, 'Meeting request sent.', 'modal');
      }
    } else if (scheduleOpen.kind === 'modifyApprove') {
      ok = await runAction(
        {
          action: 'reviewRequest',
          id: scheduleOpen.req.id,
          revision: scheduleOpen.req.revision,
          decision: 'modify_approve',
          reason: formReason,
          body,
        },
        'Meeting request modified and confirmed.',
        'modal',
      );
    } else if (scheduleOpen.kind === 'reschedule') {
      ok = await runAction(
        {
          action: 'rescheduleMeeting',
          id: scheduleOpen.meeting.id,
          revision: scheduleOpen.meeting.revision,
          reason: formReason,
          body,
        },
        'Meeting rescheduled.',
        'modal',
      );
    }
    if (ok) setScheduleOpen(null);
  };

  const filteredMeetings = useMemo(() => {
    if (!ws) return [];
    const q = search.trim().toLowerCase();
    return ws.meetings.filter((m) => {
      if (stateFilter !== 'all' && m.state !== stateFilter) return false;
      if (modeFilter !== 'all' && m.mode !== modeFilter) return false;
      if (pendingOnly && !m.attendancePending) return false;
      if (q && !m.title.toLowerCase().includes(q) && !m.teamName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [ws, stateFilter, modeFilter, pendingOnly, search]);

  const calendarDays = useMemo(() => {
    const [yr, mo] = calMonth.split('-').map(Number);
    const first = new Date(yr, mo - 1, 1);
    const startOffset = first.getDay();
    const daysInMonth = new Date(yr, mo, 0).getDate();
    const cells: Array<{ date: string | null; day: number | null; meetings: OfficialMeeting[] }> = [];
    for (let i = 0; i < startOffset; i++) cells.push({ date: null, day: null, meetings: [] });
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${yr}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const list = (ws?.meetings ?? []).filter((m) => m.dateIst === dateStr);
      cells.push({ date: dateStr, day: d, meetings: list });
    }
    return cells;
  }, [calMonth, ws]);

  const shiftMonth = (delta: number) => {
    const [yr, mo] = calMonth.split('-').map(Number);
    const next = new Date(yr, mo - 1 + delta, 1);
    setCalMonth(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`);
    setCalSelectedDate(null);
  };

  if (loading && !ws) return <LoadingState label="Loading meetings and attendance..." />;
  if (error && !ws) return <ErrorState message={error} onRetry={load} />;
  if (!ws) return null;

  const activeTeam = ws.teams.find((t) => t.id === formTeamId) ?? ws.teams[0];
  const upcomingCount = ws.meetings.filter((m) => m.state === 'scheduled' && m.upcoming).length;
  const completedCount = ws.meetings.filter((m) => m.state === 'completed').length;
  const pendingReqCount = ws.requests.filter((r) => r.state === 'pending').length;
  const awaitingAttCount = ws.meetings.filter((m) => m.attendancePending).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--accent)]">
            {role === 'mentor' ? 'Mentor Scheduling & Attendance' : 'Student Meetings & Attendance'}
          </p>
          <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Meetings &amp; Attendance</h1>
          <p className="mt-1 text-sm text-[var(--muted)]">
            Schedule meetings, record Present/Absent attendance, and capture optional meeting notes.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {role === 'mentor' ? (
            <Button onClick={() => openScheduleModal({ kind: 'mentorCreate' })} disabled={!ws.teams.length}>
              <Plus className="mr-1.5 h-4 w-4" /> Schedule Meeting
            </Button>
          ) : (
            <Button onClick={() => openScheduleModal({ kind: 'studentRequest' })} disabled={!ws.teams.length}>
              <Plus className="mr-1.5 h-4 w-4" /> Request Meeting
            </Button>
          )}
        </div>
      </div>

      {error && <ErrorState message={error} onRetry={load} />}
      {toast && (
        <div className="rounded-xl border border-[var(--color-success-border)] bg-[var(--color-success-bg)] px-4 py-3 text-sm text-[var(--color-success)]">
          {toast}
        </div>
      )}

      {/* Summary metrics */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Card className="p-4">
          <p className="text-xs text-[var(--muted)]">Upcoming Meetings</p>
          <p className="mt-1 font-display text-2xl font-bold tabular-nums text-[var(--ink)]">{upcomingCount}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[var(--muted)]">Completed Meetings</p>
          <p className="mt-1 font-display text-2xl font-bold tabular-nums text-[var(--ink)]">{completedCount}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[var(--muted)]">{role === 'student' ? 'My Attendance' : 'Team Attendance'}</p>
          <p className="mt-1 font-display text-2xl font-bold tabular-nums text-[var(--ink)]">
            {role === 'student'
              ? ws.personalAttendance?.percent != null
                ? `${ws.personalAttendance.percent}%`
                : 'N/A'
              : ws.teamAttendanceSummary.percent != null
                ? `${ws.teamAttendanceSummary.percent}%`
                : 'N/A'}
          </p>
          <p className="mt-0.5 text-xs text-[var(--muted)]">
            {role === 'student' && ws.personalAttendance
              ? `${ws.personalAttendance.present} Present · ${ws.personalAttendance.absent} Absent`
              : `${ws.teamAttendanceSummary.present} Present · ${ws.teamAttendanceSummary.absent} Absent`}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[var(--muted)]">Pending Requests</p>
          <p className="mt-1 font-display text-2xl font-bold tabular-nums text-[var(--ink)]">{pendingReqCount}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[var(--muted)]">
            {role === 'mentor' ? 'Awaiting Attendance' : 'Pending Corrections'}
          </p>
          <p className="mt-1 font-display text-2xl font-bold tabular-nums text-[var(--ink)]">
            {role === 'mentor' ? awaitingAttCount : ws.pendingCorrectionRequests.length}
          </p>
        </Card>
      </div>

      {/* Navigation tabs & filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-warm)] pb-3">
        <div role="tablist" aria-label="Meetings sections" className="flex flex-wrap gap-2">
          {(
            [
              ['meetings', 'Meetings'],
              ['requests', `Requests (${pendingReqCount})`],
              ['attendance', 'Attendance'],
              ['journals', 'Meeting Notes'],
              ['calendar', 'Calendar'],
            ] as const
          ).map(([id, label]) => (
            <TabButton key={id} active={tab === id} onClick={() => setTab(id)}>
              {label}
            </TabButton>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {ws.teams.length > 1 && (
            <Select value={teamFilter} onChange={(e) => setTeamFilter(e.target.value)} className="w-44">
              <option value="">All Teams</option>
              {ws.teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          )}
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-[var(--text-muted)]" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search meetings..."
              className="w-48 pl-8"
            />
          </div>
        </div>
      </div>

      {ws.teams.length === 0 && (
        <EmptyState
          title="No active team assigned yet"
          description="Meetings become available once you are part of a mentor-supervised team."
        />
      )}

      {/* TAB 1: MEETINGS */}
      {tab === 'meetings' && ws.teams.length > 0 && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Select value={stateFilter} onChange={(e) => setStateFilter(e.target.value as typeof stateFilter)} className="w-40">
              <option value="all">All Statuses</option>
              <option value="scheduled">Scheduled</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
            </Select>
            <Select value={modeFilter} onChange={(e) => setModeFilter(e.target.value as typeof modeFilter)} className="w-36">
              <option value="all">All Modes</option>
              <option value="online">Online</option>
              <option value="offline">Offline</option>
            </Select>
            <label className="flex items-center gap-2 text-sm text-[var(--text-ink)]">
              <input
                type="checkbox"
                checked={pendingOnly}
                onChange={(e) => setPendingOnly(e.target.checked)}
                className="rounded border-[var(--border-strong)]"
              />
              Attendance Pending Only
            </label>
          </div>

          {filteredMeetings.length === 0 ? (
            <EmptyState
              title="No matching meetings"
              description={
                role === 'mentor'
                  ? 'Schedule a new meeting or adjust your filters.'
                  : 'Request a meeting with your mentor or adjust your filters.'
              }
            />
          ) : (
            <div className="grid gap-4 lg:grid-cols-12">
              <div className="space-y-3 lg:col-span-4">
                {filteredMeetings.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(m.id);
                      setSearchParams({ item: m.id });
                    }}
                    className={`w-full rounded-2xl border p-4 text-left transition ${
                      selectedMeeting?.id === m.id
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] shadow-sm'
                        : 'border-[var(--border-warm)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-[var(--text-ink)]">{m.title}</p>
                        <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                          {m.teamName} · {m.dateIst} at {m.startTimeIst} IST ({m.durationMinutes}m)
                        </p>
                      </div>
                      {stateBadge(m)}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {modeBadge(m.mode)}
                      {m.attendancePending && <Badge tone="accent">Attendance Pending</Badge>}
                      {m.milestoneTitle && <Badge tone="neutral">Milestone: {m.milestoneTitle}</Badge>}
                    </div>
                  </button>
                ))}
              </div>

              {selectedMeeting && (
                <div className="space-y-4 lg:col-span-8">
                  <Card className="space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-lg font-semibold text-[var(--text-ink)]">{selectedMeeting.title}</h3>
                          {stateBadge(selectedMeeting)}
                          {modeBadge(selectedMeeting.mode)}
                        </div>
                        <p className="mt-1 text-sm text-[var(--text-muted)]">
                          {selectedMeeting.teamName} · Mentor: {selectedMeeting.mentorName} · {selectedMeeting.dateIst} at{' '}
                          {selectedMeeting.startTimeIst} IST ({selectedMeeting.durationMinutes} min)
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {selectedMeeting.mode === 'online' &&
                          selectedMeeting.state !== 'cancelled' &&
                          selectedMeeting.venue && (
                            <a
                              href={selectedMeeting.venue}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="arrow-cta inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-primary)] px-3.5 py-2 text-sm font-medium text-[var(--accent-ink)] shadow-sm hover:-translate-y-[1px] hover:bg-[var(--accent-hover)] hover:shadow-[var(--shadow-btn-hover)]"
                            >
                              Join Meeting <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          )}
                        {role === 'mentor' && selectedMeeting.state === 'scheduled' && (
                          <>
                            <Button
                              size="sm"
                              onClick={() => {
                                const initial: Record<string, AttendanceStatus | ''> = {};
                                for (const p of selectedMeeting.participants.filter((pt) => !pt.removedAt)) {
                                  initial[p.studentId] =
                                    p.attendanceStatus === 'present' || p.attendanceStatus === 'absent' ? p.attendanceStatus : '';
                                }
                                setOutcomeChoice('held');
                                setOutcomeEntries(initial);
                                setOutcomeAuthRepId(selectedMeeting.authorizedReporterId ?? '');
                                setOutcomeReason('');
                                setOutcomeReschedule(false);
                                setOutcomeNextDate(selectedMeeting.dateIst);
                                setOutcomeNextTime(selectedMeeting.startTimeIst);
                                setOutcomeNextVenue(selectedMeeting.venue || 'Room 301');
                                setOutcomeTarget(selectedMeeting);
                              }}
                            >
                              <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> Mark Outcome
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => openScheduleModal({ kind: 'reschedule', meeting: selectedMeeting })}
                            >
                              <RefreshCw className="mr-1 h-3.5 w-3.5" /> Reschedule
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => {
                                setCancelTarget(selectedMeeting);
                                setCancelReason('');
                              }}
                            >
                              <XCircle className="mr-1 h-3.5 w-3.5" /> Cancel
                            </Button>
                          </>
                        )}
                        {role === 'student' && selectedMeeting.canEditReport && (
                          <Button
                            size="sm"
                            onClick={() => {
                              const existing = selectedMeeting.report;
                              setRepNotes(existing?.meetingNotes ?? '');
                              setRepAccomplished(existing?.accomplishedTaskIds ?? []);
                              setRepTasks(
                                existing?.proposedTasks.map((pt, i) => ({
                                  clientKey: pt.clientKey || `t-${i + 1}`,
                                  title: pt.title,
                                  description: pt.description,
                                  assigneeIds: pt.assigneeIds,
                                })) ?? [],
                              );
                              setReportTarget(selectedMeeting);
                            }}
                          >
                            <CheckCircle2 className="mr-1 h-3.5 w-3.5" />{' '}
                            {selectedMeeting.report ? 'Edit Shared Report' : 'Prepare Shared Report'}
                          </Button>
                        )}
                        {role === 'mentor' &&
                          selectedMeeting.outcome === 'held' &&
                          selectedMeeting.report &&
                          selectedMeeting.report.state !== 'approved' && (
                            <Button
                              size="sm"
                              onClick={() => {
                                const existing = selectedMeeting.report!;
                                setRevNotes(existing.meetingNotes);
                                setRevTasks(
                                  existing.proposedTasks.map((pt, i) => ({
                                    clientKey: pt.clientKey || `t-${i + 1}`,
                                    title: pt.title,
                                    description: pt.description,
                                    assigneeIds: pt.assigneeIds,
                                    points: pt.points != null ? String(pt.points) : '',
                                  })),
                                );
                                setRevFeedback('');
                                setRevScheduleNext(false);
                                setRevNextDate('');
                                setRevNextTime('10:00');
                                setRevNextMode('offline');
                                setRevNextVenue('Room 301');
                                setReviewReportTarget(selectedMeeting);
                              }}
                            >
                              <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> Review Shared Report
                            </Button>
                          )}
                        {role === 'student' && selectedMeeting.canSubmitSummary && (
                          <Button
                            size="sm"
                            onClick={() => {
                              setSummaryDescription('');
                              setSummaryTarget(selectedMeeting);
                            }}
                          >
                            <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> Submit Meeting Summary
                          </Button>
                        )}
                      </div>
                    </div>

                    {selectedMeeting.mode === 'offline' && (
                      <div className="rounded-xl bg-[var(--bg-canvas)] p-3 text-sm text-[var(--text-ink)]">
                        <span className="font-medium">Location:</span> {selectedMeeting.venue}
                      </div>
                    )}
                    {selectedMeeting.state === 'cancelled' && selectedMeeting.cancellationReason && (
                      <div className="rounded-xl border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">
                        <span className="font-medium">Cancelled:</span> {selectedMeeting.cancellationReason}
                      </div>
                    )}

                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">Agenda</p>
                      <p className="mt-1 whitespace-pre-wrap text-sm text-[var(--text-ink)]">
                        {selectedMeeting.agenda?.trim() || 'No agenda provided'}
                      </p>
                      {selectedMeeting.instructions && (
                        <p className="mt-2 text-xs text-[var(--text-muted)]">
                          <span className="font-medium">Instructions:</span> {selectedMeeting.instructions}
                        </p>
                      )}
                    </div>

                    {(selectedMeeting.projectTitle || selectedMeeting.milestoneTitle) && (
                      <div className="flex flex-wrap gap-2 text-xs">
                        {selectedMeeting.projectTitle && (
                          <Badge tone="neutral">Related Project: {selectedMeeting.projectTitle}</Badge>
                        )}
                        {selectedMeeting.milestoneTitle && (
                          <Badge tone="accent">
                            Milestone: {selectedMeeting.milestoneTitle}
                            {selectedMeeting.milestoneProgressPercent != null
                              ? ` (${selectedMeeting.milestoneProgressPercent}%)`
                              : ''}
                          </Badge>
                        )}
                      </div>
                    )}

                    {selectedMeeting.outcome === 'held' && (
                      <div className="space-y-3 rounded-xl border border-[var(--border-warm)] bg-[var(--bg-subtle)] p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                            Shared Team Meeting Report
                          </p>
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            {selectedMeeting.authorizedReporterName && (
                              <span className="text-[var(--text-muted)]">
                                Reporter: <strong className="text-[var(--text-ink)]">{selectedMeeting.authorizedReporterName}</strong>
                              </span>
                            )}
                            <Badge
                              tone={
                                selectedMeeting.report?.state === 'approved'
                                  ? 'success'
                                  : selectedMeeting.report?.state === 'changes_requested'
                                    ? 'danger'
                                    : 'accent'
                              }
                            >
                              {selectedMeeting.report?.state === 'approved'
                                ? 'Approved'
                                : selectedMeeting.report?.state === 'submitted'
                                  ? 'Submitted'
                                  : selectedMeeting.report?.state === 'changes_requested'
                                    ? 'Changes Requested'
                                    : selectedMeeting.report?.state === 'draft'
                                      ? 'Draft'
                                      : 'Awaiting Report'}
                            </Badge>
                          </div>
                        </div>

                        {role === 'mentor' && selectedMeeting.report?.state !== 'approved' && (
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="text-[var(--text-muted)]">Authorize substitute reporter (if leader absent):</span>
                            <Select
                              aria-label="Authorize substitute reporter"
                              value={selectedMeeting.authorizedReporterId ?? ''}
                              onChange={(e) => {
                                if (!e.target.value) return;
                                void runAction(
                                  { action: 'authorizeReporter', id: selectedMeeting.id, studentId: e.target.value },
                                  'Authorized student to prepare the shared meeting report.',
                                );
                              }}
                              className="max-w-xs"
                            >
                              <option value="">Select present member...</option>
                              {selectedMeeting.participants
                                .filter((p) => !p.removedAt && p.attendanceStatus === 'present')
                                .map((p) => (
                                  <option key={p.studentId} value={p.studentId}>
                                    {p.name}
                                  </option>
                                ))}
                            </Select>
                          </div>
                        )}

                        {selectedMeeting.report ? (
                          <div className="space-y-3">
                            {selectedMeeting.report.mentorFeedback && (
                              <Notice tone={selectedMeeting.report.state === 'approved' ? 'info' : 'error'}>
                                <strong>Mentor Feedback:</strong> {selectedMeeting.report.mentorFeedback}
                              </Notice>
                            )}
                            <div className="rounded-lg border border-[var(--border-warm)] bg-[var(--bg-surface)] p-3">
                              <p className="text-xs font-semibold text-[var(--text-muted)]">Meeting Notes</p>
                              <p className="mt-1 whitespace-pre-wrap text-sm text-[var(--text-ink)]">
                                {selectedMeeting.report.meetingNotes || '—'}
                              </p>
                            </div>
                            {selectedMeeting.report.proposedTasks.length > 0 && (
                              <div className="space-y-2">
                                <p className="text-xs font-semibold text-[var(--text-muted)]">
                                  Meeting Tasks ({selectedMeeting.report.proposedTasks.length})
                                </p>
                                {selectedMeeting.report.proposedTasks.map((pt, idx) => (
                                  <div
                                    key={pt.clientKey || idx}
                                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-surface)] p-2.5 text-xs"
                                  >
                                    <div>
                                      <p className="font-semibold text-[var(--text-ink)]">{pt.title}</p>
                                      {pt.description && <p className="text-[var(--text-muted)]">{pt.description}</p>}
                                      <p className="mt-0.5 text-[var(--text-muted)]">
                                        Assignees: {(pt.assigneeNames ?? []).join(', ') || 'Team'}
                                      </p>
                                    </div>
                                    <Badge tone={pt.points ? 'success' : 'neutral'}>
                                      {pt.points ? `${pt.points} pts` : 'Points pending'}
                                    </Badge>
                                  </div>
                                ))}
                              </div>
                            )}
                            <p className="text-xs text-[var(--text-muted)]">
                              Revision v{selectedMeeting.report.revision} · {selectedMeeting.report.versions.length} recorded version(s)
                            </p>
                          </div>
                        ) : (
                          <p className="text-xs text-[var(--text-muted)]">
                            Waiting for the Team Leader (or mentor-authorized present member) to prepare and submit the shared meeting report.
                          </p>
                        )}
                      </div>
                    )}

                    {selectedMeeting.state === 'completed' && !selectedMeeting.outcome && selectedMeeting.verificationStatus !== 'legacy' && (
                      <div className="space-y-3 rounded-xl border border-[var(--border-warm)] bg-[var(--bg-subtle)] p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                            Meeting Verification &amp; Summaries
                          </p>
                          <span className="text-xs font-medium text-[var(--text-ink)] tabular-nums">
                            {selectedMeeting.verificationProgress.submitted} of {selectedMeeting.verificationProgress.total} student summaries submitted
                          </span>
                        </div>

                        {selectedMeeting.completionDescription && (
                          <div className="rounded-lg border border-[var(--border-warm)] bg-[var(--bg-surface)] p-3">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                              <span className="font-medium text-[var(--text-ink)]">
                                {selectedMeeting.completedByName ?? selectedMeeting.mentorName} · Mentor
                              </span>
                              {selectedMeeting.completedAt && (
                                <span>{new Date(selectedMeeting.completedAt).toLocaleDateString()}</span>
                              )}
                            </div>
                            <p className="mt-1.5 whitespace-pre-wrap text-sm text-[var(--text-ink)]">
                              {selectedMeeting.completionDescription}
                            </p>
                          </div>
                        )}

                        {selectedMeeting.pendingSummaryStudentNames.length > 0 && (
                          <p className="text-xs text-[var(--text-muted)]">
                            Pending confirmation: {selectedMeeting.pendingSummaryStudentNames.join(', ')}
                          </p>
                        )}

                        {role === 'student' && !selectedMeeting.mySummarySubmitted && (
                          <p className="text-xs text-[var(--text-muted)]">
                            {selectedMeeting.canSubmitSummary
                              ? 'Submit your meeting summary to view the mentor description, teammate summaries, and complete verification.'
                              : 'Only students marked Present can view or submit meeting verification summaries.'}
                          </p>
                        )}

                        {selectedMeeting.studentSummaries.length > 0 && (
                          <div className="space-y-2">
                            {selectedMeeting.studentSummaries.map((s) => (
                              <div key={s.id} className="rounded-lg border border-[var(--border-warm)] bg-[var(--bg-surface)] p-3">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                                  <span className="font-medium text-[var(--text-ink)]">
                                    {s.studentName} · Student
                                  </span>
                                  <span>{new Date(s.submittedAt).toLocaleDateString()}</span>
                                </div>
                                <p className="mt-1 whitespace-pre-wrap text-sm text-[var(--text-ink)]">{s.description}</p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Participants & Attendance Marking */}
                    <div className="space-y-2 border-t border-[var(--border-warm)] pt-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-sm font-semibold text-[var(--text-ink)]">
                          Participants ({selectedMeeting.participants.filter((p) => !p.removedAt).length})
                        </h4>
                        {role === 'mentor' && selectedMeeting.state === 'completed' && (
                          <div className="flex flex-wrap gap-2">
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => {
                                const next = { ...attDraft };
                                for (const p of selectedMeeting.participants) {
                                  if (!p.removedAt) {
                                    next[p.studentId] = { status: 'present', remarks: next[p.studentId]?.remarks ?? '' };
                                  }
                                }
                                setAttDraft(next);
                              }}
                            >
                              Mark All Present
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => {
                                const next = { ...attDraft };
                                for (const p of selectedMeeting.participants) {
                                  if (!p.removedAt) {
                                    next[p.studentId] = { status: 'absent', remarks: next[p.studentId]?.remarks ?? '' };
                                  }
                                }
                                setAttDraft(next);
                              }}
                            >
                              Mark All Absent
                            </Button>
                          </div>
                        )}
                      </div>

                      <div className="space-y-2">
                        {selectedMeeting.participants.map((p) => (
                          <div
                            key={p.studentId}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-warm)] bg-[var(--bg-surface)] p-2.5 text-sm"
                          >
                            <div>
                              <span className="font-medium text-[var(--text-ink)]">{p.name}</span>
                              {p.rollNumber && <span className="ml-2 text-xs text-[var(--text-muted)]">({p.rollNumber})</span>}
                              {p.removedAt && <Badge tone="neutral">Removed before meeting</Badge>}
                            </div>

                            {role === 'mentor' && !p.removedAt && selectedMeeting.state === 'completed' ? (
                              <div className="flex flex-wrap items-center gap-2">
                                {(['present', 'absent'] as const).map((st) => (
                                  <button
                                    key={st}
                                    type="button"
                                    onClick={() =>
                                      setAttDraft((prev) => ({
                                        ...prev,
                                        [p.studentId]: { status: st, remarks: prev[p.studentId]?.remarks ?? '' },
                                      }))
                                    }
                                    className={`rounded-lg px-2.5 py-1 text-xs font-medium capitalize transition ${
                                      attDraft[p.studentId]?.status === st
                                        ? st === 'present'
                                          ? 'bg-[var(--color-success-solid)] text-white'
                                          : 'bg-[var(--color-danger)] text-white'
                                        : 'bg-[var(--bg-subtle)] text-[var(--text-ink)]'
                                    }`}
                                  >
                                    {st}
                                  </button>
                                ))}
                                <Input
                                  value={attDraft[p.studentId]?.remarks ?? ''}
                                  onChange={(e) =>
                                    setAttDraft((prev) => ({
                                      ...prev,
                                      [p.studentId]: { status: prev[p.studentId]?.status ?? '', remarks: e.target.value },
                                    }))
                                  }
                                  placeholder="Optional remarks"
                                  className="w-36 text-xs"
                                />
                              </div>
                            ) : (
                              <div className="flex items-center gap-2">
                                <Badge
                                  tone={
                                    p.attendanceStatus === 'present'
                                      ? 'success'
                                      : p.attendanceStatus === 'absent'
                                        ? 'danger'
                                        : 'neutral'
                                  }
                                >
                                  {p.attendanceStatus === 'unrecorded' ? 'Unrecorded' : p.attendanceStatus}
                                </Badge>
                                {role === 'student' &&
                                  p.studentId === ws.actor &&
                                  selectedMeeting.state === 'completed' &&
                                  (p.attendanceStatus === 'present' || p.attendanceStatus === 'absent') && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => {
                                        setCorrModal({
                                          meeting: selectedMeeting,
                                          currentStatus: p.attendanceStatus as AttendanceStatus,
                                        });
                                        setCorrReason('');
                                      }}
                                    >
                                      Request Correction
                                    </Button>
                                  )}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>

                      {role === 'mentor' && selectedMeeting.state === 'completed' && (
                        <div className="flex justify-end pt-2">
                          <Button
                            disabled={busy}
                            onClick={() => {
                              const entries = selectedMeeting.participants
                                .filter((p) => !p.removedAt)
                                .map((p) => ({
                                  studentId: p.studentId,
                                  status: attDraft[p.studentId]?.status || '',
                                  remarks: attDraft[p.studentId]?.remarks ?? '',
                                }));
                              if (entries.some((e) => !e.status)) {
                                setError('Select Present or Absent for every expected participant before saving.');
                                return;
                              }
                              void runAction(
                                { action: 'markAttendance', id: selectedMeeting.id, entries },
                                'Attendance updated.',
                              );
                            }}
                          >
                            <CheckCircle2 className="mr-1.5 h-4 w-4" /> Update Attendance
                          </Button>
                        </div>
                      )}
                    </div>

                    {/* Attachments */}
                    <div className="space-y-2 border-t border-[var(--border-warm)] pt-4">
                      <div className="flex items-center justify-between">
                        <h4 className="text-sm font-semibold text-[var(--text-ink)]">
                          Meeting Attachments ({selectedMeeting.attachments.length})
                        </h4>
                        {selectedMeeting.state !== 'cancelled' && (
                          <label className="cursor-pointer rounded-lg border border-[var(--border-strong)] px-3 py-1 text-xs font-medium text-[var(--text-ink)] hover:bg-[var(--bg-subtle)]">
                            <Paperclip className="mr-1 inline h-3.5 w-3.5" /> Upload File
                            <input
                              type="file"
                              className="hidden"
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (!file) return;
                                setBusy(true);
                                setError(null);
                                try {
                                  await api.meetingUploadAttachment(selectedMeeting.id, file);
                                  setToast('Attachment uploaded.');
                                  await load();
                                } catch (err) {
                                  setError(messageFor(err));
                                } finally {
                                  setBusy(false);
                                }
                              }}
                            />
                          </label>
                        )}
                      </div>
                      {selectedMeeting.attachments.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {selectedMeeting.attachments.map((att) => (
                            <a
                              key={att.id}
                              href={api.meetingAttachmentUrl(selectedMeeting.id, att.id, true)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs text-[var(--text-ink)] hover:border-[var(--accent-primary)]"
                            >
                              <FileText className="h-3.5 w-3.5" /> {att.originalName}
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  </Card>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: REQUESTS */}
      {tab === 'requests' && (
        <div className="space-y-3">
          {ws.requests.length === 0 ? (
            <EmptyState
              title="No meeting requests"
              description={
                role === 'student'
                  ? 'Use "Request Meeting" to ask your mentor for an individual or team session.'
                  : 'Student meeting requests awaiting your review will appear here.'
              }
            />
          ) : (
            ws.requests.map((r) => (
              <Card key={r.id} className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold text-[var(--text-ink)]">{r.title}</h3>
                      {requestBadge(r.state)}
                      {r.mode ? modeBadge(r.mode) : null}
                    </div>
                    <p className="mt-1 text-xs text-[var(--text-muted)]">
                      Requested by {r.requestedByName} ({r.teamName})
                      {r.meetingDate ? ` · ${r.meetingDate} at ${r.startTime} IST (${r.durationMinutes}m)` : ''}
                      {r.venue ? ` · ${r.venue}` : ''}
                    </p>
                    <p className="mt-2 text-sm text-[var(--text-ink)]">{r.reason || r.agenda}</p>
                    {r.feedback && (
                      <p className="mt-2 rounded-lg bg-[var(--color-warning-bg)] px-3 py-1.5 text-xs text-[var(--text-ink)]">
                        <span className="font-medium">Mentor feedback:</span> {r.feedback}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {role === 'mentor' && r.state === 'pending' && (
                      <>
                        {r.meetingDate && r.mode ? (
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              void runAction(
                                { action: 'reviewRequest', id: r.id, revision: r.revision, decision: 'approve' },
                                'Meeting request approved and scheduled.',
                              )
                            }
                          >
                            Approve
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          variant={r.meetingDate ? 'secondary' : 'primary'}
                          onClick={() => openScheduleModal({ kind: 'modifyApprove', req: r })}
                        >
                          {r.meetingDate ? 'Modify & Approve' : 'Schedule Meeting'}
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setRejectTarget({ req: r, decision: 'rejected' });
                            setRejectReason('');
                          }}
                        >
                          Dismiss
                        </Button>
                      </>
                    )}
                    {role === 'student' && r.state === 'corrections' && (
                      <Button size="sm" onClick={() => openScheduleModal({ kind: 'studentRequest', req: r })}>
                        Edit &amp; Resubmit
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {/* TAB 3: ATTENDANCE */}
      {tab === 'attendance' && (
        <div className="space-y-4">
          {role === 'mentor' && ws.pendingCorrectionRequests.length > 0 && (
            <Card className="space-y-3 border-[var(--color-warning-border)] bg-[var(--color-warning-bg)]">
              <h3 className="text-sm font-semibold text-[var(--text-ink)]">
                Pending Attendance Correction Requests ({ws.pendingCorrectionRequests.length})
              </h3>
              {ws.pendingCorrectionRequests.map((c) => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-warm)] bg-[var(--bg-surface)] p-3 text-sm">
                  <div>
                    <p className="font-medium text-[var(--text-ink)]">
                      {c.studentName} · {c.meetingTitle}
                    </p>
                    <p className="text-xs text-[var(--text-muted)]">
                      {c.previousStatus} → {c.requestedStatus} · Reason: {c.reason}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          {
                            action: 'reviewAttendanceCorrection',
                            id: c.meetingId,
                            correctionId: c.id,
                            decision: 'approved',
                            reason: 'Verified by mentor.',
                          },
                          'Attendance correction approved.',
                        )
                      }
                    >
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          {
                            action: 'reviewAttendanceCorrection',
                            id: c.meetingId,
                            correctionId: c.id,
                            decision: 'rejected',
                            reason: 'Attendance record stands as marked.',
                          },
                          'Attendance correction denied.',
                        )
                      }
                    >
                      Deny
                    </Button>
                  </div>
                </div>
              ))}
            </Card>
          )}

          {role === 'mentor' && ws.studentAttendanceBreakdown.length > 0 && (
            <Card className="overflow-x-auto">
              <h3 className="mb-3 text-sm font-semibold text-[var(--text-ink)]">Student Attendance Breakdown</h3>
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border-warm)] text-xs uppercase text-[var(--text-muted)]">
                  <tr>
                    <th className="py-2 pr-3">Student</th>
                    <th className="py-2 pr-3">Team</th>
                    <th className="py-2 pr-3">Present</th>
                    <th className="py-2 pr-3">Absent</th>
                    <th className="py-2 pr-3">Eligible</th>
                    <th className="py-2">Attendance %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-warm)]">
                  {ws.studentAttendanceBreakdown.map((b) => (
                    <tr key={`${b.teamId}:${b.studentId}`}>
                      <td className="py-2 pr-3 font-medium text-[var(--text-ink)]">{b.studentName}</td>
                      <td className="py-2 pr-3 text-[var(--text-muted)]">{b.teamName}</td>
                      <td className="py-2 pr-3">{b.present}</td>
                      <td className="py-2 pr-3">{b.absent}</td>
                      <td className="py-2 pr-3">{b.eligible}</td>
                      <td className="py-2 font-semibold tabular-nums">
                        {b.percent != null ? `${b.percent}%` : 'N/A'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          <Card className="space-y-3">
            <h3 className="text-sm font-semibold text-[var(--text-ink)]">Completed Meeting Attendance History</h3>
            {ws.meetings.filter((m) => m.state === 'completed').length === 0 ? (
              <EmptyState title="No finalized attendance yet" description="Completed meetings with recorded attendance will appear here." />
            ) : (
              ws.meetings
                .filter((m) => m.state === 'completed')
                .map((m) => {
                  const myRec = role === 'student' ? m.participants.find((p) => p.studentId === ws.actor) : null;
                  return (
                    <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-warm)] p-3 text-sm">
                      <div>
                        <p className="font-medium text-[var(--text-ink)]">{m.title}</p>
                        <p className="text-xs text-[var(--text-muted)]">
                          {m.dateIst} · {m.presentCount} Present, {m.absentCount} Absent
                        </p>
                      </div>
                      {role === 'student' && myRec && (
                        <Badge tone={myRec.attendanceStatus === 'present' ? 'success' : 'danger'}>
                          {myRec.attendanceStatus}
                        </Badge>
                      )}
                    </div>
                  );
                })
            )}
          </Card>
        </div>
      )}

      {/* TAB 4: JOURNALS & ACTION ITEMS */}
      {tab === 'journals' && (
        <div className="space-y-4">
          {!selectedMeeting ? (
            <EmptyState title="Select a meeting" description="Choose a meeting to view or record its official journal and action items." />
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              <Card className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold text-[var(--text-ink)]">Official Meeting Journal · {selectedMeeting.title}</h3>
                  {selectedMeeting.journal && <Badge tone="accent">v{selectedMeeting.journal.version}</Badge>}
                </div>
                {role === 'mentor' ? (
                  <>
                    <Field label="Discussion Summary">
                      <Textarea
                        value={journalDraft.discussionSummary}
                        onChange={(e) => setJournalDraft((p) => ({ ...p, discussionSummary: e.target.value }))}
                        rows={3}
                      />
                    </Field>
                    <Field label="Mentor Feedback">
                      <Textarea
                        value={journalDraft.mentorFeedback}
                        onChange={(e) => setJournalDraft((p) => ({ ...p, mentorFeedback: e.target.value }))}
                        rows={2}
                      />
                    </Field>
                    <Field label="Decisions Made">
                      <Textarea
                        value={journalDraft.decisionsMade}
                        onChange={(e) => setJournalDraft((p) => ({ ...p, decisionsMade: e.target.value }))}
                        rows={2}
                      />
                    </Field>
                    <Field label="Next Meeting Suggestion (optional)">
                      <Input
                        value={journalDraft.nextMeetingSuggestion}
                        onChange={(e) => setJournalDraft((p) => ({ ...p, nextMeetingSuggestion: e.target.value }))}
                      />
                    </Field>
                    {selectedMeeting.journal && (
                      <Field label="Reason for Journal Update">
                        <Input
                          value={journalDraft.changeReason}
                          onChange={(e) => setJournalDraft((p) => ({ ...p, changeReason: e.target.value }))}
                          placeholder="Required when updating published journal"
                        />
                      </Field>
                    )}
                    <Button
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          { action: 'saveJournal', id: selectedMeeting.id, body: journalDraft },
                          'Official meeting journal saved.',
                        )
                      }
                    >
                      Save Official Journal
                    </Button>
                  </>
                ) : selectedMeeting.journal ? (
                  <div className="space-y-2 text-sm text-[var(--text-ink)]">
                    <p>
                      <span className="font-semibold">Discussion:</span> {selectedMeeting.journal.discussionSummary || '—'}
                    </p>
                    <p>
                      <span className="font-semibold">Mentor Feedback:</span> {selectedMeeting.journal.mentorFeedback || '—'}
                    </p>
                    <p>
                      <span className="font-semibold">Decisions:</span> {selectedMeeting.journal.decisionsMade || '—'}
                    </p>
                    {selectedMeeting.journal.nextMeetingSuggestion && (
                      <p>
                        <span className="font-semibold">Next Suggestion:</span> {selectedMeeting.journal.nextMeetingSuggestion}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-sm text-[var(--text-muted)]">No official journal published yet for this meeting.</p>
                )}
              </Card>

              <div className="space-y-4">
                {role === 'student' && (
                  <Card className="space-y-3">
                    <h3 className="font-semibold text-[var(--text-ink)]">My Private Meeting Notes</h3>
                    <p className="text-xs text-[var(--text-muted)]">
                      Visible only to you. Never shared with other students or institutional monitoring.
                    </p>
                    <Textarea
                      value={studentNoteDraft}
                      onChange={(e) => setStudentNoteDraft(e.target.value)}
                      rows={3}
                      placeholder="Record your personal understanding and follow-up reminders..."
                    />
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          { action: 'saveStudentNote', id: selectedMeeting.id, content: studentNoteDraft },
                          'Personal meeting note saved.',
                        )
                      }
                    >
                      Save Private Note
                    </Button>
                  </Card>
                )}

                <Card className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold text-[var(--text-ink)]">Action Items ({selectedMeeting.actionItems.length})</h3>
                    {role === 'mentor' && selectedMeeting.state !== 'cancelled' && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setAiTitle('');
                          setAiDesc('');
                          setAiDue('');
                          setAiMilestone(selectedMeeting.milestoneId ?? '');
                          setAiAssignees([]);
                          setActionItemOpen(true);
                        }}
                      >
                        <Plus className="mr-1 h-3.5 w-3.5" /> Add Action Item
                      </Button>
                    )}
                  </div>

                  {selectedMeeting.actionItems.length === 0 ? (
                    <p className="text-sm text-[var(--text-muted)]">No action items recorded for this meeting.</p>
                  ) : (
                    <div className="space-y-2">
                      {selectedMeeting.actionItems.map((ai) => (
                        <div key={ai.id} className="rounded-xl border border-[var(--border-warm)] p-3 text-sm">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="font-medium text-[var(--text-ink)]">{ai.title}</p>
                              {ai.description && <p className="mt-0.5 text-xs text-[var(--text-muted)]">{ai.description}</p>}
                              <p className="mt-1 text-xs text-[var(--text-muted)]">
                                {ai.assigneeNames.length ? `Suggested: ${ai.assigneeNames.join(', ')}` : 'Team follow-up'}
                                {ai.dueOn ? ` · Due ${ai.dueOn}` : ''}
                              </p>
                            </div>
                            {ai.taskProposalId ? (
                              <Link
                                to={`/${role === 'mentor' ? 'mentor/tasks' : 'student/work'}/${selectedMeeting.projectId}`}
                                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-text)] hover:underline"
                              >
                                <ListTodo className="h-3.5 w-3.5" /> {ai.officialTaskState ?? ai.taskProposalState ?? 'Draft Proposal'}
                              </Link>
                            ) : (
                              role === 'student' &&
                              selectedMeeting.projectId && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  disabled={busy}
                                  onClick={() =>
                                    void runAction(
                                      { action: 'convertActionItemToTask', id: selectedMeeting.id, actionItemId: ai.id },
                                      'Converted to task proposal draft (requires mentor approval).',
                                    )
                                  }
                                >
                                  Convert to Task Proposal
                                </Button>
                              )
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 5: CALENDAR */}
      {tab === 'calendar' && (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 font-semibold text-[var(--text-ink)]">
              <CalendarDays className="h-4 w-4 text-[var(--accent-text)]" /> {calMonth} (Asia/Kolkata)
            </h3>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => shiftMonth(-1)}>
                Previous
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  const now = new Date();
                  setCalMonth(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
                }}
              >
                Current Month
              </Button>
              <Button size="sm" variant="secondary" onClick={() => shiftMonth(1)}>
                Next
              </Button>
            </div>
          </div>

          <div className="hidden grid-cols-7 gap-2 md:grid">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
              <div key={d} className="text-center text-xs font-semibold text-[var(--text-muted)]">
                {d}
              </div>
            ))}
            {calendarDays.map((cell, idx) => (
              <button
                key={idx}
                type="button"
                disabled={!cell.date}
                onClick={() => cell.date && setCalSelectedDate(cell.date)}
                className={`min-h-[82px] rounded-xl border p-2 text-left transition ${
                  !cell.date
                    ? 'border-transparent bg-transparent'
                    : calSelectedDate === cell.date
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border-warm)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
                }`}
              >
                {cell.day && <div className="text-xs font-semibold text-[var(--text-ink)]">{cell.day}</div>}
                <div className="mt-1 space-y-1">
                  {cell.meetings.slice(0, 2).map((m) => (
                    <div key={m.id} className="truncate rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--text-ink)]">
                      {m.startTimeIst} {m.title}
                    </div>
                  ))}
                  {cell.meetings.length > 2 && (
                    <div className="text-[10px] text-[var(--text-muted)]">+{cell.meetings.length - 2} more</div>
                  )}
                </div>
              </button>
            ))}
          </div>

          <div className="space-y-2">
            {(calSelectedDate
              ? ws.meetings.filter((m) => m.dateIst === calSelectedDate)
              : ws.meetings.filter((m) => m.dateIst.startsWith(calMonth))
            ).map((m) => (
              <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-warm)] p-3 text-sm">
                <div>
                  <p className="font-medium text-[var(--text-ink)]">{m.title}</p>
                  <p className="text-xs text-[var(--text-muted)]">
                    {m.dateIst} · {m.startTimeIst} IST · {m.teamName}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {modeBadge(m.mode)}
                  {stateBadge(m)}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* SCHEDULE / REQUEST / RESCHEDULE MODAL */}
      <Modal
        open={Boolean(scheduleOpen)}
        onClose={() => setScheduleOpen(null)}
        size={scheduleOpen?.kind === 'studentRequest' ? 'sm' : 'lg'}
        title={
          scheduleOpen?.kind === 'mentorCreate'
            ? 'Schedule Meeting'
            : scheduleOpen?.kind === 'modifyApprove'
              ? 'Schedule Meeting from Request'
              : scheduleOpen?.kind === 'reschedule'
                ? 'Reschedule Meeting'
                : 'Request Meeting'
        }
      >
        <div className="space-y-3">
          {modalError && <Notice tone="error">{modalError}</Notice>}
          {scheduleOpen?.kind === 'studentRequest' ? (
            <>
              <Field label="Reason for meeting" htmlFor="meeting-request-reason" required error={fieldErrors.reason}>
                <Textarea
                  ref={reasonInputRef}
                  id="meeting-request-reason"
                  value={formAgenda}
                  invalid={Boolean(fieldErrors.reason)}
                  onChange={(e) => {
                    const next = e.target.value;
                    setFormAgenda(next);
                    if (fieldErrors.reason && next.trim().length >= 5) {
                      setFieldErrors((prev) => ({ ...prev, reason: '' }));
                    }
                  }}
                  rows={3}
                  placeholder="Briefly describe what you need to discuss with your mentor..."
                />
              </Field>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="secondary" onClick={() => setScheduleOpen(null)}>
                  Cancel
                </Button>
                <Button disabled={busy} onClick={submitScheduleModal}>
                  {busy ? 'Sending...' : 'Send Request'}
                </Button>
              </div>
            </>
          ) : (
            <>
              {scheduleOpen?.kind === 'mentorCreate' && ws.teams.length > 1 && (
                <Field label="Team" required>
                  <Select
                    value={formTeamId}
                    onChange={(e) => {
                      setFormTeamId(e.target.value);
                      const t = ws.teams.find((x) => x.id === e.target.value);
                      setFormParticipants(t?.members.map((m) => m.id) ?? []);
                    }}
                  >
                    {ws.teams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              <Field label="Meeting Title" required error={fieldErrors.title}>
                <Input
                  value={formTitle}
                  invalid={Boolean(fieldErrors.title)}
                  onChange={(e) => {
                    setFormTitle(e.target.value);
                    if (fieldErrors.title && e.target.value.trim().length >= 3) {
                      setFieldErrors((prev) => ({ ...prev, title: '' }));
                    }
                  }}
                />
              </Field>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Date (IST)" required error={fieldErrors.date}>
                  <Input
                    type="date"
                    value={formDate}
                    invalid={Boolean(fieldErrors.date)}
                    onChange={(e) => {
                      setFormDate(e.target.value);
                      if (fieldErrors.date && e.target.value) setFieldErrors((prev) => ({ ...prev, date: '' }));
                    }}
                  />
                </Field>
                <Field label="Start Time (IST)" required error={fieldErrors.time}>
                  <Input
                    type="time"
                    value={formTime}
                    invalid={Boolean(fieldErrors.time)}
                    onChange={(e) => {
                      setFormTime(e.target.value);
                      if (fieldErrors.time && e.target.value) setFieldErrors((prev) => ({ ...prev, time: '' }));
                    }}
                  />
                </Field>
                <Field label="Duration (min)" required error={fieldErrors.duration}>
                  <Input
                    type="number"
                    min={10}
                    max={480}
                    value={formDuration}
                    invalid={Boolean(fieldErrors.duration)}
                    onChange={(e) => {
                      setFormDuration(e.target.value);
                      const d = Number(e.target.value);
                      if (fieldErrors.duration && Number.isFinite(d) && d >= 10 && d <= 480) {
                        setFieldErrors((prev) => ({ ...prev, duration: '' }));
                      }
                    }}
                  />
                </Field>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Mode" required>
                  <Select value={formMode} onChange={(e) => setFormMode(e.target.value as MeetingMode)}>
                    <option value="online">Online (External HTTPS Link)</option>
                    <option value="offline">Offline (Physical Location)</option>
                  </Select>
                </Field>
                <Field
                  label={formMode === 'online' ? 'External Meeting URL (https://)' : 'Physical Location'}
                  required
                  error={fieldErrors.venue}
                >
                  <Input
                    value={formVenue}
                    invalid={Boolean(fieldErrors.venue)}
                    onChange={(e) => {
                      setFormVenue(e.target.value);
                      if (fieldErrors.venue) setFieldErrors((prev) => ({ ...prev, venue: '' }));
                    }}
                    placeholder={formMode === 'online' ? 'https://meet.google.com/...' : 'Room 304 / Lab B'}
                  />
                </Field>
              </div>
              <Field label="Short Agenda (optional)">
                <Textarea value={formAgenda} onChange={(e) => setFormAgenda(e.target.value)} rows={2} />
              </Field>
              {role === 'mentor' && activeTeam && (
                <div>
                  <p className="mb-1 text-xs font-medium text-[var(--text-ink)]">Participants</p>
                  <div className="flex flex-wrap gap-2">
                    {activeTeam.members.map((m) => {
                      const checked = formParticipants.includes(m.id);
                      return (
                        <label key={m.id} className="flex items-center gap-1.5 rounded-lg border border-[var(--border-warm)] px-2.5 py-1 text-xs">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setFormParticipants((prev) =>
                                e.target.checked ? [...prev, m.id] : prev.filter((id) => id !== m.id),
                              )
                            }
                          />
                          {m.name}
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
              {scheduleOpen?.kind === 'reschedule' && (
                <Field label="Reschedule Reason" required error={fieldErrors.rescheduleReason}>
                  <Input
                    value={formReason}
                    invalid={Boolean(fieldErrors.rescheduleReason)}
                    onChange={(e) => {
                      setFormReason(e.target.value);
                      if (fieldErrors.rescheduleReason && e.target.value.trim().length >= 3) {
                        setFieldErrors((prev) => ({ ...prev, rescheduleReason: '' }));
                      }
                    }}
                  />
                </Field>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="secondary" onClick={() => setScheduleOpen(null)}>
                  Cancel
                </Button>
                <Button disabled={busy} onClick={submitScheduleModal}>
                  {busy ? 'Saving...' : scheduleOpen?.kind === 'reschedule' ? 'Save Schedule' : 'Schedule Meeting'}
                </Button>
              </div>
            </>
          )}
        </div>
      </Modal>

      {/* COMPLETE MEETING MODAL (Mentor) */}
      <Modal
        open={Boolean(completeTarget)}
        onClose={() => setCompleteTarget(null)}
        size="md"
        title="Complete Meeting"
        description="Record Present/Absent attendance for each participant and enter a short meeting description."
      >
        {completeTarget && (
          <div className="space-y-4">
            {modalError && <Notice tone="error">{modalError}</Notice>}

            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Participant Attendance
              </p>
              <div className="divide-y divide-[var(--border-warm)] rounded-lg border border-[var(--border-warm)]">
                {completeTarget.participants
                  .filter((p) => !p.removedAt)
                  .map((p) => {
                    const currentVal = completeEntries[p.studentId] ?? '';
                    return (
                      <div key={p.studentId} className="flex items-center justify-between gap-3 px-3 py-2.5">
                        <span className="text-sm font-medium text-[var(--text-ink)]">{p.name}</span>
                        <div className="flex gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant={currentVal === 'present' ? 'primary' : 'secondary'}
                            onClick={() => {
                              setCompleteEntries((prev) => ({ ...prev, [p.studentId]: 'present' }));
                              setFieldErrors((prev) => ({ ...prev, entries: '' }));
                            }}
                          >
                            Present
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant={currentVal === 'absent' ? 'danger' : 'secondary'}
                            onClick={() => {
                              setCompleteEntries((prev) => ({ ...prev, [p.studentId]: 'absent' }));
                              setFieldErrors((prev) => ({ ...prev, entries: '' }));
                            }}
                          >
                            Absent
                          </Button>
                        </div>
                      </div>
                    );
                  })}
              </div>
              {fieldErrors.entries && (
                <p role="alert" className="text-xs font-medium text-[var(--color-danger-text)]">
                  {fieldErrors.entries}
                </p>
              )}
            </div>

            <Field label="Meeting Description" htmlFor="complete-meeting-desc" required error={fieldErrors.completeDescription}>
              <Textarea
                id="complete-meeting-desc"
                rows={3}
                placeholder="Summarize key outcomes, progress reviewed, and next steps..."
                value={completeDescription}
                invalid={Boolean(fieldErrors.completeDescription)}
                onChange={(e) => {
                  setCompleteDescription(e.target.value);
                  if (fieldErrors.completeDescription && e.target.value.trim().length >= 5) {
                    setFieldErrors((prev) => ({ ...prev, completeDescription: '' }));
                  }
                }}
              />
            </Field>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setCompleteTarget(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const active = completeTarget.participants.filter((p) => !p.removedAt);
                  const missing = active.some((p) => !['present', 'absent'].includes(completeEntries[p.studentId] ?? ''));
                  const errs: Record<string, string> = {};
                  if (missing) errs.entries = 'Mark Present or Absent for every participant.';
                  if (completeDescription.trim().length < 5) {
                    errs.completeDescription = 'Enter a meeting description (at least 5 characters).';
                  }
                  if (Object.keys(errs).length > 0) {
                    setFieldErrors(errs);
                    return;
                  }
                  const entries = active.map((p) => ({
                    studentId: p.studentId,
                    status: completeEntries[p.studentId] as AttendanceStatus,
                    remarks: '',
                  }));
                  const ok = await runAction(
                    { action: 'completeMeeting', id: completeTarget.id, entries, description: completeDescription.trim() },
                    'Meeting completed and present students notified.',
                    'modal',
                  );
                  if (ok) setCompleteTarget(null);
                }}
              >
                {busy ? 'Completing...' : 'Complete Meeting'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* MARK MEETING OUTCOME MODAL (Mentor: Held vs Not Held/Rescheduled) */}
      <Modal
        open={Boolean(outcomeTarget)}
        onClose={() => setOutcomeTarget(null)}
        size="md"
        title="Record Meeting Outcome"
        description="Mark whether the meeting was Held (with attendance) or Not Held / Rescheduled."
      >
        {outcomeTarget && (
          <div className="space-y-4">
            {modalError && <Notice tone="error">{modalError}</Notice>}
            <div className="flex gap-2">
              <Button
                type="button"
                variant={outcomeChoice === 'held' ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => setOutcomeChoice('held')}
              >
                Held / Completed
              </Button>
              <Button
                type="button"
                variant={outcomeChoice === 'not_held' ? 'danger' : 'secondary'}
                size="sm"
                onClick={() => setOutcomeChoice('not_held')}
              >
                Not Held / Rescheduled
              </Button>
            </div>

            {outcomeChoice === 'held' ? (
              <>
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    Explicit Participant Attendance
                  </p>
                  <div className="divide-y divide-[var(--border-warm)] rounded-lg border border-[var(--border-warm)]">
                    {outcomeTarget.participants
                      .filter((p) => !p.removedAt)
                      .map((p) => {
                        const val = outcomeEntries[p.studentId] ?? '';
                        return (
                          <div key={p.studentId} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                            <span className="font-medium text-[var(--text-ink)]">{p.name}</span>
                            <div className="flex gap-1.5">
                              {(['present', 'absent'] as const).map((st) => (
                                <button
                                  key={st}
                                  type="button"
                                  onClick={() => setOutcomeEntries((prev) => ({ ...prev, [p.studentId]: st }))}
                                  className={`rounded-lg px-2.5 py-1 text-xs font-medium capitalize ${
                                    val === st
                                      ? st === 'present'
                                        ? 'bg-[var(--color-success-solid)] text-white'
                                        : 'bg-[var(--color-danger)] text-white'
                                      : 'bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                                  }`}
                                >
                                  {st}
                                </button>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                  </div>
                </div>
                <Field label="Authorized Report Editor (optional if leader is Present)" htmlFor="out-auth-rep">
                  <Select id="out-auth-rep" value={outcomeAuthRepId} onChange={(e) => setOutcomeAuthRepId(e.target.value)}>
                    <option value="">Default: Team Leader (if Present)</option>
                    {outcomeTarget.participants
                      .filter((p) => !p.removedAt && outcomeEntries[p.studentId] === 'present')
                      .map((p) => (
                        <option key={p.studentId} value={p.studentId}>
                          {p.name} (Present)
                        </option>
                      ))}
                  </Select>
                </Field>
              </>
            ) : (
              <>
                <Field label="Reason for Not Held" htmlFor="out-reason" required>
                  <Textarea
                    id="out-reason"
                    rows={2}
                    value={outcomeReason}
                    onChange={(e) => setOutcomeReason(e.target.value)}
                    placeholder="Explain why the meeting was not held..."
                  />
                </Field>
                <label className="flex items-center gap-2 text-xs text-[var(--text-ink)]">
                  <input
                    type="checkbox"
                    checked={outcomeReschedule}
                    onChange={(e) => setOutcomeReschedule(e.target.checked)}
                  />
                  Reschedule this meeting now
                </label>
                {outcomeReschedule && (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="New Date (IST)" required>
                      <Input type="date" value={outcomeNextDate} onChange={(e) => setOutcomeNextDate(e.target.value)} />
                    </Field>
                    <Field label="Start Time" required>
                      <Input type="time" value={outcomeNextTime} onChange={(e) => setOutcomeNextTime(e.target.value)} />
                    </Field>
                    <Field label="Venue / Link" required>
                      <Input value={outcomeNextVenue} onChange={(e) => setOutcomeNextVenue(e.target.value)} />
                    </Field>
                  </div>
                )}
              </>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setOutcomeTarget(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={busy}
                onClick={async () => {
                  if (outcomeChoice === 'not_held') {
                    if (outcomeReason.trim().length < 3) {
                      setModalError('Provide a reason (minimum 3 characters).');
                      return;
                    }
                    const payload: Record<string, unknown> = {
                      action: 'markOutcome',
                      id: outcomeTarget.id,
                      outcome: 'not_held',
                      reason: outcomeReason.trim(),
                    };
                    if (outcomeReschedule) {
                      payload.reschedule = {
                        meetingDate: outcomeNextDate,
                        startTime: outcomeNextTime,
                        durationMinutes: outcomeTarget.durationMinutes,
                        mode: outcomeTarget.mode,
                        venue: outcomeNextVenue,
                      };
                    }
                    const ok = await runAction(payload, outcomeReschedule ? 'Meeting marked Not Held and rescheduled.' : 'Meeting marked Not Held.', 'modal');
                    if (ok) setOutcomeTarget(null);
                    return;
                  }
                  const active = outcomeTarget.participants.filter((p) => !p.removedAt);
                  if (active.some((p) => !outcomeEntries[p.studentId])) {
                    setModalError('Mark Present or Absent for every participant.');
                    return;
                  }
                  const entries = active.map((p) => ({
                    studentId: p.studentId,
                    status: outcomeEntries[p.studentId] as AttendanceStatus,
                    remarks: '',
                  }));
                  const ok = await runAction(
                    {
                      action: 'markOutcome',
                      id: outcomeTarget.id,
                      outcome: 'held',
                      entries,
                      ...(outcomeAuthRepId ? { authorizedReporterId: outcomeAuthRepId } : {}),
                    },
                    'Meeting marked Held. Authorized reporter notified to prepare the shared report.',
                    'modal',
                  );
                  if (ok) setOutcomeTarget(null);
                }}
              >
                {busy ? 'Saving...' : 'Confirm Outcome'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* SHARED MEETING REPORT MODAL (Leader / Authorized Present Member) */}
      <Modal
        open={Boolean(reportTarget)}
        onClose={() => setReportTarget(null)}
        size="lg"
        title="Shared Team Meeting Report"
        description="Record tasks accomplished, new tasks to assign, and meeting notes for mentor review."
      >
        {reportTarget && (() => {
          const teamCtx = ws.teams.find((t) => t.id === reportTarget.teamId);
          const projTasks = teamCtx?.projectTasks ?? [];
          const members = teamCtx?.members ?? [];
          return (
            <div className="space-y-4">
              {modalError && <Notice tone="error">{modalError}</Notice>}
              {projTasks.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-[var(--text-muted)]">Tasks Accomplished / Discussed</p>
                  <div className="max-h-32 space-y-1 overflow-y-auto rounded-lg border border-[var(--border-warm)] p-2">
                    {projTasks.map((pt) => (
                      <label key={pt.id} className="flex items-center gap-2 text-xs text-[var(--text-ink)]">
                        <input
                          type="checkbox"
                          checked={repAccomplished.includes(pt.id)}
                          onChange={(e) =>
                            setRepAccomplished((prev) =>
                              e.target.checked ? [...prev, pt.id] : prev.filter((id) => id !== pt.id),
                            )
                          }
                        />
                        <span>{pt.title}</span>
                        <Badge tone="neutral">{pt.state}</Badge>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-[var(--text-muted)]">New Tasks Proposed</p>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      setRepTasks((prev) => [
                        ...prev,
                        {
                          clientKey: `t-${Date.now()}-${prev.length + 1}`,
                          title: '',
                          description: '',
                          assigneeIds: members[0] ? [members[0].id] : [],
                        },
                      ])
                    }
                  >
                    + Add Task
                  </Button>
                </div>
                {repTasks.map((t, idx) => (
                  <div key={t.clientKey} className="space-y-2 rounded-lg border border-[var(--border-warm)] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <Input
                        placeholder={`Task #${idx + 1} title`}
                        value={t.title}
                        onChange={(e) =>
                          setRepTasks((prev) => prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)))
                        }
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setRepTasks((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        Remove
                      </Button>
                    </div>
                    <Input
                      placeholder="Short task description"
                      value={t.description}
                      onChange={(e) =>
                        setRepTasks((prev) => prev.map((x, i) => (i === idx ? { ...x, description: e.target.value } : x)))
                      }
                    />
                    <div className="flex flex-wrap gap-2">
                      {members.map((m) => (
                        <label key={m.id} className="flex items-center gap-1 text-xs">
                          <input
                            type="checkbox"
                            checked={t.assigneeIds.includes(m.id)}
                            onChange={(e) =>
                              setRepTasks((prev) =>
                                prev.map((x, i) =>
                                  i === idx
                                    ? {
                                        ...x,
                                        assigneeIds: e.target.checked
                                          ? [...x.assigneeIds, m.id]
                                          : x.assigneeIds.filter((id) => id !== m.id),
                                      }
                                    : x,
                                ),
                              )
                            }
                          />
                          {m.name}
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              <Field label="Meeting Notes" htmlFor="rep-notes" required>
                <Textarea
                  id="rep-notes"
                  rows={3}
                  value={repNotes}
                  onChange={(e) => setRepNotes(e.target.value)}
                  placeholder="Summarize key decisions, blockers, and next steps..."
                />
              </Field>

              <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="secondary" disabled={busy} onClick={() => setReportTarget(null)}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  onClick={async () => {
                    const ok = await runAction(
                      {
                        action: 'saveMeetingReport',
                        id: reportTarget.id,
                        revision: reportTarget.report?.revision,
                        accomplishedTaskIds: repAccomplished,
                        proposedTasks: repTasks,
                        meetingNotes: repNotes,
                      },
                      'Shared meeting report draft saved.',
                      'modal',
                    );
                    if (ok) setReportTarget(null);
                  }}
                >
                  Save Draft
                </Button>
                <Button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    const ok = await runAction(
                      {
                        action: 'submitMeetingReport',
                        id: reportTarget.id,
                        revision: reportTarget.report?.revision,
                        accomplishedTaskIds: repAccomplished,
                        proposedTasks: repTasks,
                        meetingNotes: repNotes,
                      },
                      'Shared meeting report submitted for mentor review.',
                      'modal',
                    );
                    if (ok) setReportTarget(null);
                  }}
                >
                  {busy ? 'Submitting...' : 'Submit Report'}
                </Button>
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* MENTOR REVIEW SHARED REPORT MODAL */}
      <Modal
        open={Boolean(reviewReportTarget)}
        onClose={() => setReviewReportTarget(null)}
        size="lg"
        title="Review Shared Meeting Report"
        description="Assign points to proposed tasks, optionally schedule the next meeting to set deadlines, or request changes."
      >
        {reviewReportTarget && reviewReportTarget.report && (
          <div className="space-y-4">
            {modalError && <Notice tone="error">{modalError}</Notice>}
            <Field label="Meeting Notes (editable)" htmlFor="rev-notes">
              <Textarea id="rev-notes" rows={3} value={revNotes} onChange={(e) => setRevNotes(e.target.value)} />
            </Field>
            {revTasks.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[var(--text-muted)]">Proposed Tasks &amp; Mentor Point Allocation</p>
                {revTasks.map((t, idx) => (
                  <div key={t.clientKey} className="grid gap-2 rounded-lg border border-[var(--border-warm)] p-3 sm:grid-cols-12">
                    <div className="sm:col-span-8 space-y-1">
                      <Input
                        value={t.title}
                        onChange={(e) =>
                          setRevTasks((prev) => prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)))
                        }
                      />
                      <Input
                        value={t.description}
                        placeholder="Description"
                        onChange={(e) =>
                          setRevTasks((prev) => prev.map((x, i) => (i === idx ? { ...x, description: e.target.value } : x)))
                        }
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <Field label="Points (1–10000)" required>
                        <Input
                          type="number"
                          min={1}
                          max={10000}
                          value={t.points}
                          placeholder="e.g. 20"
                          onChange={(e) =>
                            setRevTasks((prev) => prev.map((x, i) => (i === idx ? { ...x, points: e.target.value } : x)))
                          }
                        />
                      </Field>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2 rounded-lg border border-[var(--border-warm)] p-3">
              <label className="flex items-center gap-2 text-xs font-medium text-[var(--text-ink)]">
                <input
                  type="checkbox"
                  checked={revScheduleNext}
                  onChange={(e) => setRevScheduleNext(e.target.checked)}
                />
                Schedule Next Meeting Now (sets deadline for pending tasks)
              </label>
              {revScheduleNext && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Next Meeting Date (IST)" required>
                    <Input type="date" value={revNextDate} onChange={(e) => setRevNextDate(e.target.value)} />
                  </Field>
                  <Field label="Start Time (IST)" required>
                    <Input type="time" value={revNextTime} onChange={(e) => setRevNextTime(e.target.value)} />
                  </Field>
                  <Field label="Mode">
                    <Select value={revNextMode} onChange={(e) => setRevNextMode(e.target.value as MeetingMode)}>
                      <option value="offline">Offline</option>
                      <option value="online">Online (https://)</option>
                    </Select>
                  </Field>
                  <Field label={revNextMode === 'online' ? 'Meeting URL' : 'Venue'} required>
                    <Input value={revNextVenue} onChange={(e) => setRevNextVenue(e.target.value)} />
                  </Field>
                </div>
              )}
            </div>

            <Field label="Review Feedback (required for Request Changes)" htmlFor="rev-feedback">
              <Input
                id="rev-feedback"
                value={revFeedback}
                onChange={(e) => setRevFeedback(e.target.value)}
                placeholder="Optional approval comment or required change notes..."
              />
            </Field>

            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setReviewReportTarget(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={busy}
                onClick={async () => {
                  const ok = await runAction(
                    {
                      action: 'reviewMeetingReport',
                      id: reviewReportTarget.id,
                      revision: reviewReportTarget.report!.revision,
                      decision: 'changes_requested',
                      feedback: revFeedback,
                    },
                    'Changes requested on meeting report.',
                    'modal',
                  );
                  if (ok) setReviewReportTarget(null);
                }}
              >
                Request Changes
              </Button>
              <Button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const payload: Record<string, unknown> = {
                    action: 'reviewMeetingReport',
                    id: reviewReportTarget.id,
                    revision: reviewReportTarget.report!.revision,
                    decision: 'approved',
                    meetingNotes: revNotes,
                    proposedTasks: revTasks.map((t) => ({
                      clientKey: t.clientKey,
                      title: t.title,
                      description: t.description,
                      assigneeIds: t.assigneeIds,
                      points: Number(t.points),
                    })),
                    feedback: revFeedback,
                  };
                  if (revScheduleNext) {
                    payload.nextMeeting = {
                      meetingDate: revNextDate,
                      startTime: revNextTime,
                      durationMinutes: 45,
                      mode: revNextMode,
                      venue: revNextVenue,
                    };
                  }
                  const ok = await runAction(payload, 'Meeting report approved and official tasks created.', 'modal');
                  if (ok) setReviewReportTarget(null);
                }}
              >
                {busy ? 'Approving...' : 'Approve & Create Tasks'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* SUBMIT MEETING SUMMARY MODAL (Present Student - Legacy 0020) */}
      <Modal
        open={Boolean(summaryTarget)}
        onClose={() => setSummaryTarget(null)}
        size="sm"
        title="Submit Meeting Summary"
      >
        {summaryTarget && (
          <div className="space-y-4">
            {modalError && <Notice tone="error">{modalError}</Notice>}
            <Field label="Meeting Description" htmlFor="student-meeting-summary" required error={fieldErrors.summaryDescription}>
              <Textarea
                id="student-meeting-summary"
                rows={4}
                placeholder="Describe what was discussed and your key takeaways..."
                value={summaryDescription}
                invalid={Boolean(fieldErrors.summaryDescription)}
                onChange={(e) => {
                  setSummaryDescription(e.target.value);
                  if (fieldErrors.summaryDescription && e.target.value.trim().length >= 5) {
                    setFieldErrors((prev) => ({ ...prev, summaryDescription: '' }));
                  }
                }}
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setSummaryTarget(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={busy}
                onClick={async () => {
                  if (summaryDescription.trim().length < 5) {
                    setFieldErrors({ summaryDescription: 'Enter a meeting description (at least 5 characters).' });
                    return;
                  }
                  const ok = await runAction(
                    { action: 'submitMeetingSummary', id: summaryTarget.id, description: summaryDescription.trim() },
                    'Meeting summary submitted.',
                    'modal',
                  );
                  if (ok) setSummaryTarget(null);
                }}
              >
                {busy ? 'Submitting...' : 'Submit Summary'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* CANCEL MEETING MODAL */}
      <Modal open={Boolean(cancelTarget)} onClose={() => setCancelTarget(null)} size="sm" title="Cancel Scheduled Meeting">
        <div className="space-y-3">
          {modalError && <Notice tone="error">{modalError}</Notice>}
          <Field label="Cancellation Reason" required error={fieldErrors.cancelReason}>
            <Input
              value={cancelReason}
              invalid={Boolean(fieldErrors.cancelReason)}
              onChange={(e) => {
                setCancelReason(e.target.value);
                if (fieldErrors.cancelReason && e.target.value.trim().length >= 3) {
                  setFieldErrors((prev) => ({ ...prev, cancelReason: '' }));
                }
              }}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCancelTarget(null)}>
              Back
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={async () => {
                if (!cancelTarget) return;
                if (cancelReason.trim().length < 3) {
                  setFieldErrors({ cancelReason: 'Please provide a cancellation reason (at least 3 characters).' });
                  return;
                }
                const ok = await runAction(
                  { action: 'cancelMeeting', id: cancelTarget.id, revision: cancelTarget.revision, reason: cancelReason },
                  'Meeting cancelled.',
                  'modal',
                );
                if (ok) setCancelTarget(null);
              }}
            >
              {busy ? 'Cancelling...' : 'Confirm Cancel'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* REQUEST CHANGES / DENY MODAL */}
      <Modal
        open={Boolean(rejectTarget)}
        onClose={() => setRejectTarget(null)}
        size="sm"
        title={rejectTarget?.decision === 'corrections' ? 'Request Changes to Meeting Request' : 'Deny Meeting Request'}
      >
        <div className="space-y-3">
          {modalError && <Notice tone="error">{modalError}</Notice>}
          <Field label="Feedback / Reason" required error={fieldErrors.rejectReason}>
            <Textarea
              value={rejectReason}
              invalid={Boolean(fieldErrors.rejectReason)}
              onChange={(e) => {
                setRejectReason(e.target.value);
                if (fieldErrors.rejectReason && e.target.value.trim().length >= 3) {
                  setFieldErrors((prev) => ({ ...prev, rejectReason: '' }));
                }
              }}
              rows={3}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRejectTarget(null)}>
              Back
            </Button>
            <Button
              variant={rejectTarget?.decision === 'rejected' ? 'danger' : 'primary'}
              disabled={busy}
              onClick={async () => {
                if (!rejectTarget) return;
                if (rejectReason.trim().length < 3) {
                  setFieldErrors({ rejectReason: 'Please provide feedback (at least 3 characters).' });
                  return;
                }
                const ok = await runAction(
                  {
                    action: 'reviewRequest',
                    id: rejectTarget.req.id,
                    revision: rejectTarget.req.revision,
                    decision: rejectTarget.decision,
                    reason: rejectReason,
                  },
                  rejectTarget.decision === 'corrections' ? 'Requested changes from student.' : 'Meeting request denied.',
                  'modal',
                );
                if (ok) setRejectTarget(null);
              }}
            >
              {busy ? 'Submitting...' : 'Submit'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* ATTENDANCE CORRECTION REQUEST MODAL */}
      <Modal open={Boolean(corrModal)} onClose={() => setCorrModal(null)} size="sm" title="Request Attendance Correction">
        <div className="space-y-3">
          {modalError && <Notice tone="error">{modalError}</Notice>}
          <p className="text-sm text-[var(--text-ink)]">
            Current status: <strong className="capitalize">{corrModal?.currentStatus}</strong> → Requesting:{' '}
            <strong>{corrModal?.currentStatus === 'present' ? 'absent' : 'present'}</strong>
          </p>
          <Field label="Reason" required error={fieldErrors.corrReason}>
            <Textarea
              value={corrReason}
              invalid={Boolean(fieldErrors.corrReason)}
              onChange={(e) => {
                setCorrReason(e.target.value);
                if (fieldErrors.corrReason && e.target.value.trim().length >= 3) {
                  setFieldErrors((prev) => ({ ...prev, corrReason: '' }));
                }
              }}
              rows={3}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCorrModal(null)}>
              Cancel
            </Button>
            <Button
              disabled={busy}
              onClick={async () => {
                if (!corrModal) return;
                if (corrReason.trim().length < 3) {
                  setFieldErrors({ corrReason: 'Please provide a reason (at least 3 characters).' });
                  return;
                }
                const ok = await runAction(
                  {
                    action: 'requestAttendanceCorrection',
                    id: corrModal.meeting.id,
                    requestedStatus: corrModal.currentStatus === 'present' ? 'absent' : 'present',
                    reason: corrReason,
                  },
                  'Attendance correction request submitted.',
                  'modal',
                );
                if (ok) setCorrModal(null);
              }}
            >
              {busy ? 'Submitting...' : 'Submit Request'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* ADD ACTION ITEM MODAL */}
      <Modal open={actionItemOpen} onClose={() => setActionItemOpen(false)} size="md" title="Add Meeting Action Item">
        <div className="space-y-3">
          {modalError && <Notice tone="error">{modalError}</Notice>}
          <Field label="Action Item Title" required error={fieldErrors.aiTitle}>
            <Input
              value={aiTitle}
              invalid={Boolean(fieldErrors.aiTitle)}
              onChange={(e) => {
                setAiTitle(e.target.value);
                if (fieldErrors.aiTitle && e.target.value.trim().length >= 3) {
                  setFieldErrors((prev) => ({ ...prev, aiTitle: '' }));
                }
              }}
            />
          </Field>
          <Field label="Description">
            <Textarea value={aiDesc} onChange={(e) => setAiDesc(e.target.value)} rows={2} />
          </Field>
          <Field label="Suggested Due Date (optional)">
            <Input type="date" value={aiDue} onChange={(e) => setAiDue(e.target.value)} />
          </Field>
          {selectedMeeting && (
            <div>
              <p className="mb-1 text-xs font-medium text-[var(--text-ink)]">Suggested Assignees</p>
              <div className="flex flex-wrap gap-2">
                {selectedMeeting.participants
                  .filter((p) => !p.removedAt)
                  .map((p) => (
                    <label key={p.studentId} className="flex items-center gap-1.5 rounded-lg border border-[var(--border-warm)] px-2.5 py-1 text-xs">
                      <input
                        type="checkbox"
                        checked={aiAssignees.includes(p.studentId)}
                        onChange={(e) =>
                          setAiAssignees((prev) =>
                            e.target.checked ? [...prev, p.studentId] : prev.filter((id) => id !== p.studentId),
                          )
                        }
                      />
                      {p.name}
                    </label>
                  ))}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setActionItemOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={busy}
              onClick={async () => {
                if (!selectedMeeting) return;
                if (aiTitle.trim().length < 3) {
                  setFieldErrors({ aiTitle: 'Enter an action item title of at least 3 characters.' });
                  return;
                }
                const ok = await runAction(
                  {
                    action: 'addActionItem',
                    id: selectedMeeting.id,
                    body: {
                      title: aiTitle,
                      description: aiDesc,
                      dueOn: aiDue || null,
                      milestoneId: aiMilestone || null,
                      assigneeIds: aiAssignees,
                    },
                  },
                  'Action item added.',
                  'modal',
                );
                if (ok) setActionItemOpen(false);
              }}
            >
              {busy ? 'Adding...' : 'Add Action Item'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
