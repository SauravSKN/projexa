import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Camera, ExternalLink, Lock, LogOut, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { RESPONSIBILITY_TAGS, type LeadershipPreference, type MeProfileResponse } from '../../../packages/contracts';
import {
  Avatar,
  Badge,
  Button,
  Card,
  ErrorState,
  Field,
  Input,
  LoadingState,
  Notice,
  ProgressBar,
  Select,
  Textarea,
} from '../components/ui';
import {
  ProgressBreakdownModal,
  ProgressRing,
  type ProgressBreakdownSpec,
} from '../components/ProgressRing';
import { useSession } from '../features/auth/session';
import { api, messageFor } from '../services/api';

function parseTagInput(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const clean = part.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

function parseLinkInput(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\n,]+/)) {
    const clean = part.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

export function StudentProfilePage() {
  const { setAvatarState, setUser } = useSession();
  const navigate = useNavigate();
  const [data, setData] = useState<MeProfileResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Form state
  const [mobileNumber, setMobileNumber] = useState('');
  const [skillsInput, setSkillsInput] = useState('');
  const [experience, setExperience] = useState('');
  const [interests, setInterests] = useState('');
  const [leadershipPreference, setLeadershipPreference] = useState<LeadershipPreference | ''>('');
  const [preferredResponsibilities, setPreferredResponsibilities] = useState<string[]>([]);
  const [linksInput, setLinksInput] = useState('');

  const [saving, setSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saveSuccess, setSaveSuccess] = useState('');
  const [completionModal, setCompletionModal] = useState<ProgressBreakdownSpec | null>(null);
  const [avatarVersion, setAvatarVersion] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const syncFormFromData = useCallback((res: MeProfileResponse) => {
    const sp = res.studentProfile;
    setMobileNumber(sp?.mobileNumber ?? '');
    const combinedSkills =
      sp?.skills && sp.skills.length > 0
        ? sp.skills
        : [...new Set([...(sp?.technicalSkills ?? []), ...(sp?.programmingLanguages ?? [])])];
    setSkillsInput(combinedSkills.join(', '));
    setExperience(sp?.experience ?? '');
    setInterests(sp?.interests ?? '');
    setLeadershipPreference(sp?.leadershipPreference ?? '');
    setPreferredResponsibilities(sp?.preferredResponsibilities ?? []);
    const combinedLinks =
      sp?.professionalLinks && sp.professionalLinks.length > 0
        ? sp.professionalLinks
        : [sp?.githubUrl, sp?.portfolioUrl].filter((u): u is string => Boolean(u));
    setLinksInput(combinedLinks.join('\n'));
  }, []);

  const loadProfile = useCallback((signal?: AbortSignal) => {
    setLoading(true);
    setLoadError('');
    api
      .getMyProfile(signal)
      .then((res) => {
        if (!signal?.aborted) {
          setData(res);
          syncFormFromData(res);
        }
      })
      .catch((err) => {
        if (!signal?.aborted) setLoadError(messageFor(err));
      })
      .finally(() => {
        if (!signal?.aborted) setLoading(false);
      });
  }, [syncFormFromData]);

  useEffect(() => {
    const controller = new AbortController();
    loadProfile(controller.signal);
    return () => controller.abort();
  }, [loadProfile]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setSaveError('');
    setSaveSuccess('');
    try {
      const updated = await api.updateMyProfile({
        mobileNumber,
        skills: parseTagInput(skillsInput),
        experience,
        interests,
        leadershipPreference: leadershipPreference || null,
        preferredResponsibilities,
        professionalLinks: parseLinkInput(linksInput),
      });
      setData(updated);
      syncFormFromData(updated);
      setSaveSuccess('Your personal profile has been saved.');
    } catch (err) {
      setSaveError(messageFor(err));
    } finally {
      setSaving(false);
    }
  }

  function handleCancel() {
    if (!data) return;
    syncFormFromData(data);
    setSaveError('');
    setSaveSuccess('');
  }

  async function handleLogout() {
    setSigningOut(true);
    try {
      await api.logout();
    } finally {
      setUser(null);
      setSigningOut(false);
      navigate('/login', { replace: true });
    }
  }

  async function handleAvatarSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAvatarBusy(true);
    setSaveError('');
    setSaveSuccess('');
    try {
      const updated = await api.uploadProfileAvatar(file);
      setData(updated);
      setAvatarVersion((v) => v + 1);
      setAvatarState(true);
      setSaveSuccess('Profile photograph updated.');
    } catch (err) {
      setSaveError(messageFor(err));
    } finally {
      setAvatarBusy(false);
    }
  }

  async function handleAvatarRemove() {
    setAvatarBusy(true);
    setSaveError('');
    setSaveSuccess('');
    try {
      const updated = await api.removeProfileAvatar();
      setData(updated);
      setAvatarVersion((v) => v + 1);
      setAvatarState(false);
      setSaveSuccess('Profile photograph removed.');
    } catch (err) {
      setSaveError(messageFor(err));
    } finally {
      setAvatarBusy(false);
    }
  }

  if (loading) return <LoadingState label="Loading your profile..." />;
  if (loadError || !data) {
    return <ErrorState message={loadError || 'Unable to load student profile.'} onRetry={() => loadProfile()} />;
  }

  const { profile, studentProfile } = data;
  const skillsPreview = parseTagInput(skillsInput);
  const linksPreview = parseLinkInput(linksInput);

  return (
    <div className="space-y-6">
      {/* Profile Header */}
      <Card className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          {studentProfile?.hasAvatar && studentProfile.avatarUrl ? (
            <img
              src={`${studentProfile.avatarUrl}?v=${avatarVersion}`}
              alt={`${profile.fullName} profile`}
              className="h-16 w-16 rounded-full border border-[var(--border-warm)] object-cover"
            />
          ) : (
            <div className="scale-125 px-1">
              <Avatar name={profile.fullName} />
            </div>
          )}
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold text-[var(--text-ink)]">{profile.fullName}</h1>
              <Badge tone="accent">Student</Badge>
            </div>
            <p className="text-sm text-[var(--text-muted)]">{profile.email}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => void handleAvatarSelect(e)}
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={avatarBusy}
            onClick={() => fileInputRef.current?.click()}
          >
            {!avatarBusy && <Camera size={15} aria-hidden />}
            {avatarBusy ? 'Uploading...' : studentProfile?.hasAvatar ? 'Change photo' : 'Upload photo (optional)'}
          </Button>
          {studentProfile?.hasAvatar && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              loading={avatarBusy}
              onClick={() => void handleAvatarRemove()}
            >
              {!avatarBusy && <Trash2 size={15} aria-hidden />}
              Remove
            </Button>
          )}
        </div>
      </Card>

      {/* Profile Completion Progress */}
      {studentProfile?.completion && (() => {
        const comp = studentProfile.completion;
        const openCompletion = () =>
          setCompletionModal({
            title: 'Personal Profile Completion',
            subtitle: 'Calculated from your 8 optional personal sections',
            statusLabel: comp.percentage === 100 ? 'Complete' : `${comp.percentage}% complete`,
            statusTone: comp.percentage === 100 ? 'success' : 'accent',
            overallValue: comp.percentage,
            disclaimer: 'Profile photo and official academic fields are excluded from this percentage.',
            rows: [
              {
                label: 'Completed Sections',
                value: String(comp.completedSections.length),
                sublabel:
                  comp.completedSections.length > 0
                    ? comp.completedSections.join(', ')
                    : 'None completed yet',
              },
              {
                label: 'Missing Optional Sections',
                value: String(comp.missingSections.length),
                sublabel:
                  comp.missingSections.length > 0
                    ? comp.missingSections.join(', ')
                    : 'All optional sections completed',
              },
            ],
          });

        return (
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-4">
                <ProgressRing
                  value={comp.percentage}
                  label={`Personal profile completion: ${comp.percentage}%`}
                  size={68}
                  strokeWidth={18}
                  onClick={openCompletion}
                />
                <div>
                  <h2 className="text-sm font-semibold text-[var(--text-ink)]">Personal Profile Completion</h2>
                  <p className="text-xs text-[var(--text-muted)]">
                    Calculated from your 8 optional personal sections (profile photo and official academic fields are not counted).
                  </p>
                  <p className="mt-1 text-[11px] font-medium text-[var(--accent-text)]">Click ring or bar for section details</p>
                </div>
              </div>
              <Badge tone={comp.percentage === 100 ? 'success' : 'accent'}>
                {comp.percentage}% complete
              </Badge>
            </div>
            <ProgressBar
              value={comp.percentage}
              label="Personal profile completion bar"
              onClick={openCompletion}
            />
            {comp.missingSections.length > 0 && (
              <p className="text-xs text-[var(--text-muted)]">
                Missing optional sections: {comp.missingSections.join(', ')}.
              </p>
            )}
            <ProgressBreakdownModal
              open={Boolean(completionModal)}
              onClose={() => setCompletionModal(null)}
              spec={completionModal}
            />
          </Card>
        );
      })()}

      {/* Official Academic Information (Read-only) */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-warm)] pb-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--text-ink)]">
              <Lock size={16} aria-hidden className="text-[var(--accent-primary)]" />
              Official Academic Information
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Managed by your Administrator. Contact your Admin if any institutional record needs correction.
            </p>
          </div>
          <Badge tone="neutral">Read-only</Badge>
        </div>

        <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-xs text-[var(--text-muted)]">Official Name</dt>
            <dd className="font-medium text-[var(--text-ink)]">{profile.fullName}</dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--text-muted)]">Registered Email</dt>
            <dd className="break-all font-medium text-[var(--text-ink)]">{profile.email}</dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--text-muted)]">Enrollment Number</dt>
            <dd className="font-medium text-[var(--text-ink)]">{profile.enrollment ?? 'Not assigned'}</dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--text-muted)]">Roll Number</dt>
            <dd className="font-medium text-[var(--text-ink)]">{profile.rollNumber ?? 'Not assigned'}</dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--text-muted)]">Department</dt>
            <dd className="font-medium text-[var(--text-ink)]">{profile.department ?? 'Not assigned'}</dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--text-muted)]">Academic Session</dt>
            <dd className="font-medium text-[var(--text-ink)]">{profile.academicSession ?? 'Unassigned'}</dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--text-muted)]">Semester</dt>
            <dd className="font-medium text-[var(--text-ink)]">{profile.semester ?? 'Not assigned'}</dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--text-muted)]">Division</dt>
            <dd className="font-medium text-[var(--text-ink)]">{profile.division ?? 'Not assigned'}</dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--text-muted)]">Batch</dt>
            <dd className="font-medium text-[var(--text-ink)]">{profile.batch ?? 'Not assigned'}</dd>
          </div>
        </dl>
      </Card>

      {/* Editable Personal Profile */}
      <Card className="space-y-5">
        <div className="border-b border-[var(--border-warm)] pb-3">
          <h2 className="text-base font-semibold text-[var(--text-ink)]">Personal &amp; Technical Profile</h2>
          <p className="text-xs text-[var(--text-muted)]">
            Provide your mobile number, skills, experience, and project interests.
          </p>
        </div>

        {!studentProfile?.mobileNumber && (
          <Notice tone="info">
            Please add your mobile number below and save your profile to complete your student record.
          </Notice>
        )}
        {saveError && <Notice tone="error">{saveError}</Notice>}
        {saveSuccess && <Notice tone="success">{saveSuccess}</Notice>}

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="grid gap-4 md:grid-cols-2">
            <Field
              label="Mobile number"
              htmlFor="sp-mobile"
              required
              hint="Mandatory (10–15 digits) · visible only to you, your mentor, and admin."
            >
              <Input
                id="sp-mobile"
                type="tel"
                required
                value={mobileNumber}
                onChange={(e) => setMobileNumber(e.target.value)}
                placeholder="+91 9876543210"
                maxLength={20}
              />
            </Field>

            <Field label="Leadership preference" htmlFor="sp-leader">
              <Select
                id="sp-leader"
                value={leadershipPreference}
                onChange={(e) => setLeadershipPreference(e.target.value as LeadershipPreference | '')}
              >
                <option value="">No preference set</option>
                <option value="prefer_leader">Prefer to be the leader</option>
                <option value="prefer_member">Prefer to be a member</option>
                <option value="either">Comfortable with either role</option>
              </Select>
            </Field>
          </div>

          <Field
            label="Skills (technical & programming languages)"
            htmlFor="sp-skills"
            hint="Comma-separated (max 20 items, e.g. React, TypeScript, Python, PostgreSQL)."
          >
            <Input
              id="sp-skills"
              value={skillsInput}
              onChange={(e) => setSkillsInput(e.target.value)}
              placeholder="React, TypeScript, Python, PostgreSQL"
            />
          </Field>

          {skillsPreview.length > 0 && (
            <div className="flex flex-wrap gap-1.5" aria-label="Skill preview">
              {skillsPreview.map((s) => (
                <Badge key={s} tone="accent">
                  {s}
                </Badge>
              ))}
            </div>
          )}

          <Field
            label="Project experience & coursework (optional)"
            htmlFor="sp-exp"
            hint={`${experience.length}/1500 characters`}
          >
            <Textarea
              id="sp-exp"
              maxLength={1500}
              value={experience}
              onChange={(e) => setExperience(e.target.value)}
              placeholder="Describe prior academic or personal projects and relevant coursework..."
            />
          </Field>

          <Field
            label="Areas of interest"
            htmlFor="sp-interests"
            hint={`${interests.length}/1000 characters`}
          >
            <Textarea
              id="sp-interests"
              maxLength={1000}
              value={interests}
              onChange={(e) => setInterests(e.target.value)}
              placeholder="Preferred project domains, problem statements, or system areas..."
            />
          </Field>

          <Field
            label="Professional links (optional)"
            htmlFor="sp-links"
            hint="GitHub, portfolio, or LinkedIn URLs (one per line or comma-separated)."
          >
            <Textarea
              id="sp-links"
              rows={2}
              value={linksInput}
              onChange={(e) => setLinksInput(e.target.value)}
              placeholder="https://github.com/username&#10;https://portfolio.example.com"
            />
          </Field>

          {linksPreview.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {linksPreview.map((link) => (
                <a
                  key={link}
                  href={link}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-warm)] px-2.5 py-1 text-xs text-[var(--text-muted)] hover:text-[var(--text-ink)]"
                >
                  {link} <ExternalLink size={12} />
                </a>
              ))}
            </div>
          )}

          <div className="space-y-2 pt-1">
            <div>
              <p className="text-sm font-medium text-[var(--text-ink)]">General Responsibility Preferences</p>
              <p className="text-xs text-[var(--text-muted)]">
                Advisory preferences used to prepopulate future team invitations. Changing these does not alter past
                invitation responses or official mentor assignments.
              </p>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {RESPONSIBILITY_TAGS.map((tag) => (
                <label
                  key={tag}
                  className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-canvas)] px-3 py-2 text-xs hover:border-[var(--accent-primary)]"
                >
                  <input
                    type="checkbox"
                    checked={preferredResponsibilities.includes(tag)}
                    onChange={() =>
                      setPreferredResponsibilities((prev) =>
                        prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag],
                      )
                    }
                    className="accent-[var(--accent-primary)]"
                  />
                  <span>{tag}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" disabled={saving} onClick={handleCancel}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              {saving ? 'Saving profile...' : 'Save profile'}
            </Button>
          </div>
        </form>
      </Card>

      {/* Account & Sign Out */}
      <Card className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-ink)]">Account</h2>
          <p className="text-xs text-[var(--text-muted)]">
            End your authenticated PROJEXA session on this browser.
          </p>
        </div>
        <Button variant="secondary" loading={signingOut} onClick={() => void handleLogout()}>
          {!signingOut && <LogOut size={16} aria-hidden />}
          {signingOut ? 'Signing out...' : 'Sign out'}
        </Button>
      </Card>
    </div>
  );
}
