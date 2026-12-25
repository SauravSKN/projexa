import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { ExternalLink, LogOut, ShieldCheck, Trash2, Upload } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { roleLabels, type MentorProfileResponse } from '../../../packages/contracts';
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
  Textarea,
} from '../components/ui';
import { useSession } from '../features/auth/session';
import { api, messageFor } from '../services/api';

export function AccountProfilePage() {
  const { current, setUser } = useSession();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);

  const [mentorData, setMentorData] = useState<MentorProfileResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [flash, setFlash] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const [designation, setDesignation] = useState('');
  const [qualifications, setQualifications] = useState('');
  const [expertiseText, setExpertiseText] = useState('');
  const [specialization, setSpecialization] = useState('');
  const [teachingExperience, setTeachingExperience] = useState('');
  const [industryExperience, setIndustryExperience] = useState('');
  const [bio, setBio] = useState('');
  const [contactDetails, setContactDetails] = useState('');
  const [githubUrl, setGithubUrl] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');

  const hydrateMentorForm = (res: MentorProfileResponse) => {
    const mp = res.mentorProfile;
    setMentorData(res);
    setDesignation(mp.designation);
    setQualifications(mp.qualifications);
    setExpertiseText(mp.technicalExpertise.join(', '));
    setSpecialization(mp.specialization);
    setTeachingExperience(mp.teachingExperience);
    setIndustryExperience(mp.industryExperience);
    setBio(mp.bio);
    setContactDetails(mp.contactDetails);
    setGithubUrl(mp.githubUrl);
    setLinkedinUrl(mp.linkedinUrl);
  };

  const loadMentorProfile = useCallback((signal?: AbortSignal) => {
    setLoading(true);
    setLoadError('');
    api
      .getMentorProfile(signal)
      .then((res) => {
        if (!signal?.aborted) hydrateMentorForm(res);
      })
      .catch((err) => {
        if (!signal?.aborted) setLoadError(messageFor(err));
      })
      .finally(() => {
        if (!signal?.aborted) setLoading(false);
      });
  }, []);

  useEffect(() => {
    if (current.state !== 'ready' || current.user.role !== 'mentor') return;
    const ctrl = new AbortController();
    loadMentorProfile(ctrl.signal);
    return () => ctrl.abort();
  }, [current, loadMentorProfile]);

  if (current.state !== 'ready') return null;
  const user = current.user;
  const isMentor = user.role === 'mentor';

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

  async function handleSaveMentorProfile(e: FormEvent) {
    e.preventDefault();
    setSaveError('');
    setFlash('');
    const errs: Record<string, string> = {};
    const validateHttpUrl = (val: string, key: string, label: string) => {
      const t = val.trim();
      if (!t) return;
      try {
        const u = new URL(t);
        if (!['http:', 'https:'].includes(u.protocol)) {
          errs[key] = `${label} must start with http:// or https://.`;
        }
      } catch {
        errs[key] = `Enter a valid URL for ${label}.`;
      }
    };
    validateHttpUrl(githubUrl, 'githubUrl', 'GitHub URL');
    validateHttpUrl(linkedinUrl, 'linkedinUrl', 'LinkedIn URL');
    const tags = expertiseText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (tags.length > 20) {
      errs.technicalExpertise = 'Enter at most 20 technical expertise tags.';
    }
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      return;
    }
    setFieldErrors({});
    setSaving(true);
    try {
      const updated = await api.updateMentorProfile({
        designation,
        qualifications,
        technicalExpertise: tags,
        specialization,
        teachingExperience,
        industryExperience,
        bio,
        contactDetails,
        githubUrl,
        linkedinUrl,
      });
      hydrateMentorForm(updated);
      setFlash('Mentor professional profile saved.');
    } catch (err) {
      setSaveError(messageFor(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleAvatarChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSaveError('');
    setFlash('');
    setAvatarBusy(true);
    try {
      const updated = await api.uploadMentorAvatar(file);
      hydrateMentorForm(updated);
      setFlash('Profile photograph updated.');
    } catch (err) {
      setSaveError(messageFor(err));
    } finally {
      setAvatarBusy(false);
    }
  }

  async function handleRemoveAvatar() {
    setSaveError('');
    setFlash('');
    setAvatarBusy(true);
    try {
      const updated = await api.removeMentorAvatar();
      hydrateMentorForm(updated);
      setFlash('Profile photograph removed.');
    } catch (err) {
      setSaveError(messageFor(err));
    } finally {
      setAvatarBusy(false);
    }
  }

  if (isMentor && loading && !mentorData) {
    return <LoadingState label="Loading mentor profile..." />;
  }
  if (isMentor && loadError && !mentorData) {
    return <ErrorState message={loadError} onRetry={() => loadMentorProfile()} />;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[var(--text-ink)]">
          {isMentor ? 'Mentor Profile' : 'Account Profile'}
        </h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          {isMentor
            ? 'Manage your professional profile visible to assigned students. Institutional details remain Admin-controlled.'
            : 'Read-only institutional identity details and session controls.'}
        </p>
      </div>

      {flash && <Notice tone="success">{flash}</Notice>}
      {saveError && <Notice tone="error">{saveError}</Notice>}

      <Card className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          {isMentor && mentorData?.mentorProfile.hasAvatar && mentorData.mentorProfile.avatarUrl ? (
            <img
              src={`${mentorData.mentorProfile.avatarUrl}?v=${encodeURIComponent(mentorData.mentorProfile.updatedAt ?? '1')}`}
              alt={user.fullName}
              className="h-14 w-14 rounded-full border border-[var(--border-warm)] object-cover"
            />
          ) : (
            <div className="scale-125 px-1">
              <Avatar name={user.fullName} />
            </div>
          )}
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-bold text-[var(--text-ink)]">{user.fullName}</h2>
              <Badge tone="accent" className="gap-1">
                <ShieldCheck size={12} aria-hidden />
                {roleLabels[user.role]}
              </Badge>
            </div>
            <p className="text-sm text-[var(--text-muted)]">{user.email}</p>
            {isMentor && mentorData?.mentorProfile.designation && (
              <p className="text-xs font-medium text-[var(--text-ink)]">
                {mentorData.mentorProfile.designation}
                {mentorData.mentorProfile.qualifications ? ` · ${mentorData.mentorProfile.qualifications}` : ''}
              </p>
            )}
          </div>
        </div>

        {isMentor && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--secondary-border)] bg-[var(--secondary-bg)] px-3 py-1.5 text-sm font-medium text-[var(--secondary-text)] transition-[color,background-color,border-color,box-shadow,transform] duration-150 hover:-translate-y-[1px] hover:border-[var(--accent-border)] hover:bg-[var(--secondary-hover)] hover:shadow-sm">
              <Upload size={14} aria-hidden />
              <span>{mentorData?.mentorProfile.hasAvatar ? 'Replace photo' : 'Upload photo'}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                disabled={avatarBusy}
                onChange={(e) => void handleAvatarChange(e)}
              />
            </label>
            {mentorData?.mentorProfile.hasAvatar && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={avatarBusy}
                onClick={() => void handleRemoveAvatar()}
              >
                {!avatarBusy && <Trash2 size={14} aria-hidden />}
                Remove photo
              </Button>
            )}
          </div>
        )}
      </Card>

      <Card className="space-y-4">
        <div className="flex items-center justify-between border-b border-[var(--border-warm)] pb-2">
          <h2 className="text-base font-semibold text-[var(--text-ink)]">Official Institutional Details</h2>
          <Badge tone="neutral">Admin-controlled</Badge>
        </div>
        <div className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <p className="text-xs text-[var(--text-muted)]">Full Name</p>
            <p className="font-medium text-[var(--text-ink)]">{user.fullName}</p>
          </div>
          <div>
            <p className="text-xs text-[var(--text-muted)]">Institutional Email</p>
            <p className="font-medium text-[var(--text-ink)]">{user.email}</p>
          </div>
          <div>
            <p className="text-xs text-[var(--text-muted)]">Department</p>
            <p className="font-medium text-[var(--text-ink)]">{user.department ?? 'Institutional'}</p>
          </div>
          <div>
            <p className="text-xs text-[var(--text-muted)]">Account Role</p>
            <p className="font-medium text-[var(--text-ink)]">{roleLabels[user.role]}</p>
          </div>
          <div>
            <p className="text-xs text-[var(--text-muted)]">Account Status</p>
            <Badge tone={user.status === 'active' ? 'success' : 'danger'}>
              {user.status === 'active' ? 'Active' : 'Disabled'}
            </Badge>
          </div>
        </div>
      </Card>

      {isMentor && (
        <form onSubmit={(e) => void handleSaveMentorProfile(e)} className="space-y-6">
          <Card className="space-y-4">
            <h2 className="border-b border-[var(--border-warm)] pb-2 text-base font-semibold text-[var(--text-ink)]">
              Professional Information
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Designation" htmlFor="mp-designation">
                <Input
                  id="mp-designation"
                  value={designation}
                  onChange={(e) => setDesignation(e.target.value)}
                  maxLength={120}
                  placeholder="e.g., Assistant Professor"
                />
              </Field>
              <Field label="Qualifications" htmlFor="mp-qualifications">
                <Input
                  id="mp-qualifications"
                  value={qualifications}
                  onChange={(e) => setQualifications(e.target.value)}
                  maxLength={250}
                  placeholder="e.g., Ph.D. Computer Science, M.Tech"
                />
              </Field>
              <Field
                label="Technical Expertise"
                htmlFor="mp-expertise"
                hint="Comma-separated (max 20)"
                error={fieldErrors.technicalExpertise}
              >
                <Input
                  id="mp-expertise"
                  value={expertiseText}
                  invalid={Boolean(fieldErrors.technicalExpertise)}
                  onChange={(e) => setExpertiseText(e.target.value)}
                  placeholder="Distributed Systems, Cloud Architecture, Databases"
                />
              </Field>
              <Field label="Specialization" htmlFor="mp-specialization">
                <Input
                  id="mp-specialization"
                  value={specialization}
                  onChange={(e) => setSpecialization(e.target.value)}
                  maxLength={250}
                  placeholder="Software Engineering & Data Systems"
                />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Teaching Experience" htmlFor="mp-teaching">
                <Textarea
                  id="mp-teaching"
                  rows={3}
                  value={teachingExperience}
                  onChange={(e) => setTeachingExperience(e.target.value)}
                  maxLength={1500}
                  placeholder="Courses taught, academic supervision background..."
                />
              </Field>
              <Field label="Industry Experience" htmlFor="mp-industry">
                <Textarea
                  id="mp-industry"
                  rows={3}
                  value={industryExperience}
                  onChange={(e) => setIndustryExperience(e.target.value)}
                  maxLength={1500}
                  placeholder="Prior engineering or consulting experience..."
                />
              </Field>
            </div>
            <Field label="Professional Biography (optional)" htmlFor="mp-bio">
              <Textarea
                id="mp-bio"
                rows={3}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                maxLength={1500}
                placeholder="Brief professional overview for assigned project teams..."
              />
            </Field>
          </Card>

          <Card className="space-y-4">
            <h2 className="border-b border-[var(--border-warm)] pb-2 text-base font-semibold text-[var(--text-ink)]">
              Professional Contact &amp; Links
            </h2>
            <Field label="Professional Contact Details (optional)" htmlFor="mp-contact">
              <Input
                id="mp-contact"
                value={contactDetails}
                onChange={(e) => setContactDetails(e.target.value)}
                maxLength={300}
                placeholder="Office Room 402 · Mon/Wed 3:00–4:30 PM IST"
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="GitHub URL" htmlFor="mp-github" error={fieldErrors.githubUrl}>
                <Input
                  id="mp-github"
                  value={githubUrl}
                  invalid={Boolean(fieldErrors.githubUrl)}
                  onChange={(e) => {
                    setGithubUrl(e.target.value);
                    if (fieldErrors.githubUrl) setFieldErrors((p) => ({ ...p, githubUrl: '' }));
                  }}
                  placeholder="https://github.com/username"
                />
              </Field>
              <Field label="LinkedIn URL" htmlFor="mp-linkedin" error={fieldErrors.linkedinUrl}>
                <Input
                  id="mp-linkedin"
                  value={linkedinUrl}
                  invalid={Boolean(fieldErrors.linkedinUrl)}
                  onChange={(e) => {
                    setLinkedinUrl(e.target.value);
                    if (fieldErrors.linkedinUrl) setFieldErrors((p) => ({ ...p, linkedinUrl: '' }));
                  }}
                  placeholder="https://linkedin.com/in/username"
                />
              </Field>
            </div>
            {(githubUrl || linkedinUrl) && (
              <div className="flex flex-wrap gap-3 text-xs">
                {githubUrl && !fieldErrors.githubUrl && (
                  <a
                    href={githubUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1 font-medium text-[var(--accent-primary)] hover:underline"
                  >
                    Preview GitHub <ExternalLink size={12} aria-hidden />
                  </a>
                )}
                {linkedinUrl && !fieldErrors.linkedinUrl && (
                  <a
                    href={linkedinUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1 font-medium text-[var(--accent-primary)] hover:underline"
                  >
                    Preview LinkedIn <ExternalLink size={12} aria-hidden />
                  </a>
                )}
              </div>
            )}
            <div className="flex justify-end">
              <Button type="submit" loading={saving}>
                {saving ? 'Saving...' : 'Save Professional Profile'}
              </Button>
            </div>
          </Card>
        </form>
      )}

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
