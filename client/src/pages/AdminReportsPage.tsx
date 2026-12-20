import { useCallback, useEffect, useState } from 'react';
import { Download, FileText } from 'lucide-react';
import type {
  AcademicClassificationsResponse,
  AdminAcademicSessionItem,
  AdminTeamsMonitoringResponse,
} from '../../../packages/contracts';
import { Button, Card, ErrorState, Field, LoadingState, Select } from '../components/ui';
import { api, messageFor } from '../services/api';

type ReportType = 'institutional' | 'mentor-workload' | 'team' | 'student' | 'attendance' | 'project';

export function AdminReportsPage() {
  const [reportType, setReportType] = useState<ReportType>('institutional');
  const [sessions, setSessions] = useState<AdminAcademicSessionItem[]>([]);
  const [cls, setCls] = useState<AcademicClassificationsResponse | null>(null);
  const [teamsData, setTeamsData] = useState<AdminTeamsMonitoringResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [sessionId, setSessionId] = useState('');
  const [department, setDepartment] = useState('');
  const [batch, setBatch] = useState('');
  const [teamId, setTeamId] = useState('');
  const [studentId, setStudentId] = useState('');

  const load = useCallback((signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    Promise.all([
      api.adminSessionsList(undefined, signal),
      api.getClassifications(signal),
      api.adminTeamsMonitoring(new URLSearchParams(), signal),
    ])
      .then(([sList, cData, tData]) => {
        if (signal?.aborted) return;
        setSessions(sList);
        setCls(cData);
        setTeamsData(tData);
        if (tData.teams.length > 0) {
          setTeamId(tData.teams[0].id);
          if (tData.teams[0].members.length > 0) {
            setStudentId(tData.teams[0].members[0].studentId);
          }
        }
      })
      .catch((err) => {
        if (!signal?.aborted) setError(messageFor(err));
      })
      .finally(() => {
        if (!signal?.aborted) setLoading(false);
      });
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  if (loading && !teamsData) return <LoadingState label="Loading institutional reporting..." />;
  if (error && !teamsData) return <ErrorState message={error} onRetry={() => load()} />;

  const teams = teamsData?.teams ?? [];
  const selectedTeam = teams.find((t) => t.id === teamId) ?? null;
  const members = selectedTeam?.members ?? [];

  const needsTeam = ['team', 'student', 'attendance', 'project'].includes(reportType);
  const needsStudent = reportType === 'student';
  const canDownload = (!needsTeam || Boolean(teamId)) && (!needsStudent || Boolean(studentId));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[var(--text-ink)]">Institutional Reports &amp; Exports</h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          Generate authoritative PDF and Excel monitoring reports on demand without modifying academic records.
        </p>
      </div>

      <Card className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Report Type" htmlFor="rep-type">
            <Select id="rep-type" value={reportType} onChange={(e) => setReportType(e.target.value as ReportType)}>
              <option value="institutional">Institutional Summary Report</option>
              <option value="mentor-workload">Mentor Workload Report</option>
              <option value="team">Team Progress Report</option>
              <option value="student">Individual Student Progress Report</option>
              <option value="attendance">Attendance Report</option>
              <option value="project">Project Summary Report</option>
            </Select>
          </Field>

          {!needsTeam && (
            <>
              <Field label="Academic Session (optional)" htmlFor="rep-session">
                <Select id="rep-session" value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
                  <option value="">All Academic Sessions</option>
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label} ({s.statusLabel})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Department (optional)" htmlFor="rep-dept">
                <Select id="rep-dept" value={department} onChange={(e) => setDepartment(e.target.value)}>
                  <option value="">All Departments</option>
                  {(cls?.departments ?? []).map((d) => (
                    <option key={d.id} value={d.name}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </Field>
              {reportType === 'institutional' && (
                <Field label="Batch (optional)" htmlFor="rep-batch">
                  <Select id="rep-batch" value={batch} onChange={(e) => setBatch(e.target.value)}>
                    <option value="">All Batches</option>
                    {(cls?.batches ?? []).map((b) => (
                      <option key={b.id} value={b.code}>
                        {b.code}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
            </>
          )}

          {needsTeam && (
            <Field label="Select Team" htmlFor="rep-team" required>
              <Select
                id="rep-team"
                value={teamId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setTeamId(nextId);
                  const t = teams.find((x) => x.id === nextId);
                  setStudentId(t?.members[0]?.studentId ?? '');
                }}
              >
                {teams.length === 0 ? (
                  <option value="">No teams available</option>
                ) : (
                  teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.groupNumber ? `${t.groupNumber} · ` : ''}{t.name} ({t.sessionLabel})
                    </option>
                  ))
                )}
              </Select>
            </Field>
          )}

          {(needsStudent || reportType === 'attendance') && (
            <Field label={needsStudent ? 'Select Student' : 'Student (optional for team attendance)'} htmlFor="rep-student" required={needsStudent}>
              <Select id="rep-student" value={studentId} onChange={(e) => setStudentId(e.target.value)}>
                {!needsStudent && <option value="">Entire Team</option>}
                {members.map((m) => (
                  <option key={m.studentId} value={m.studentId}>
                    {m.fullName} ({m.enrollment ?? 'No enrollment'})
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-warm)] pt-4">
          <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
            <FileText size={15} aria-hidden />
            <span>Reports use authoritative progress-v1 (40/40/20) and preserve N/A values.</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {canDownload ? (
              <>
                <a
                  href={api.adminReportUrl(reportType, 'pdf', {
                    sessionId,
                    department,
                    batch,
                    teamId,
                    studentId: studentId || undefined,
                  })}
                >
                  <Button>
                    <Download size={15} aria-hidden />
                    Download PDF
                  </Button>
                </a>
                <a
                  href={api.adminReportUrl(reportType, 'xlsx', {
                    sessionId,
                    department,
                    batch,
                    teamId,
                    studentId: studentId || undefined,
                  })}
                >
                  <Button variant="secondary">
                    <Download size={15} aria-hidden />
                    Download Excel (.xlsx)
                  </Button>
                </a>
              </>
            ) : (
              <Button disabled>Select a team/student to export</Button>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}
