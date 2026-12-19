'use client';

import { displayCandidateName, displayLabel } from '@/lib/display-label';
import { workspaceRole, workspacePath } from '@/lib/workspace-role';
import { PageMessage } from '@/components/PageMessage';
import { WorkspaceLayout } from '@/components/WorkspaceLayout';
import { WorkspaceMetrics } from '@/components/WorkspaceMetrics';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Bell,
  Bookmark,
  Briefcase,
  Calendar,
  CheckCircle2,
  FileText,
  MessageSquare,
  QrCode,
  Shield,
  Sparkles,
  User,
} from 'lucide-react';
import { useApp } from '@/lib/auth-context';
import { apiFetch } from '@/lib/api';
import { dict, formatInrMinor } from '@/lib/i18n';
import { CandidateJoiningSection } from '@/components/CandidateJoiningSection';
import { UniversalProfileEditor, type ProfileSnapshot } from '@/components/UniversalProfileEditor';
import { ProfessionalResumeBuilder } from '@/components/ProfessionalResumeBuilder';

export default function CandidatePortalPage() {
  const { me, loading, locale, announce, refreshMe } = useApp();
  const [tab, setTab] = useState<'activity' | 'joining' | 'saved' | 'inbox' | 'profile' | 'resume'>('activity');
  const [profileSnapshot, setProfileSnapshot] = useState<ProfileSnapshot | null>(null);
  const [statusMsg, setStatusMsg] = useState('');

  // Data states
  const [applications, setApplications] = useState<any[]>([]);
  const [joiningCases, setJoiningCases] = useState<any[]>([]);
  const [notifPrefs, setNotifPrefs] = useState<any[]>([]);
  const [savedJobs, setSavedJobs] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [offers, setOffers] = useState<any[]>([]);
  const [invites, setInvites] = useState<any[]>([]);
  const [conversations, setConversations] = useState<any[]>([]);
  const [activeConvoId, setActiveConvoId] = useState<string | null>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [msgText, setMsgText] = useState('');
  const [contactGrants, setContactGrants] = useState<any[]>([]);
  const [walkinPass, setWalkinPass] = useState<any>(null);

  // Profile states
  const [profileData, setProfileData] = useState<any>(null);
  const [cities, setCities] = useState<any[]>([]);
  const [displayName, setDisplayName] = useState('');
  const [headline, setHeadline] = useState('');
  const [discoverability, setDiscoverability] = useState('PRIVATE');
  const [outreachEnabled, setOutreachEnabled] = useState(false);
  const [startLocalityId, setStartLocalityId] = useState('');
  const [resumeLabel, setResumeLabel] = useState('');
  const [resumeText, setResumeText] = useState('');
  const [parsedSuggestion, setParsedSuggestion] = useState<{ resumeId: string; data: any } | null>(null);
  const [exportJson, setExportJson] = useState<any>(null);

  const role = workspaceRole(me);

  const loadData = useCallback(async () => {
    if (role !== 'candidate') return;
    const [appsRes, joinRes, prefNotifRes, savedRes, notifRes, offersRes, invRes, convoRes, grantRes, profRes, cityRes] =
      await Promise.all([
        apiFetch('/me/applications').catch(() => ({ items: [] })),
        apiFetch('/me/joining-cases').catch(() => ({ items: [] })),
        apiFetch('/me/notification-preferences').catch(() => ({ items: [] })),
        apiFetch('/me/saved-jobs').catch(() => ({ items: [] })),
        apiFetch('/notifications').catch(() => ({ items: [] })),
        apiFetch('/me/offers').catch(() => ({ items: [] })),
        apiFetch('/me/invites').catch(() => ({ items: [] })),
        apiFetch('/conversations').catch(() => ({ items: [] })),
        apiFetch('/me/contact-grants').catch(() => ({ items: [] })),
        apiFetch('/me/candidate-profile').catch(() => null),
        apiFetch('/taxonomy/cities').catch(() => ({ cities: [] })),
      ]);

    setApplications(appsRes.items || []);
    setJoiningCases(joinRes.items || []);
    setNotifPrefs(prefNotifRes.items || []);
    setSavedJobs(savedRes.items || []);
    setNotifications(notifRes.items || []);
    setOffers(offersRes.items || []);
    setInvites(invRes.items || []);
    setConversations(convoRes.items || []);
    setContactGrants(grantRes.items || []);
    setCities(cityRes.cities || []);
    if (profRes?.profile) {
      setProfileData(profRes);
      setDisplayName(profRes.profile.display_name || '');
      setHeadline(profRes.profile.headline || '');
      setDiscoverability(profRes.profile.discoverability || 'PRIVATE');
      setOutreachEnabled(Boolean(profRes.preferences?.outreach_enabled));
      setStartLocalityId(profRes.preferences?.start_locality_id || '');
    }
  }, [role, me?.user.id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!activeConvoId) return;
    apiFetch(`/conversations/${activeConvoId}/messages`)
      .then((res) => setMessages(res.items || []))
      .catch(() => {});
  }, [activeConvoId]);

  const notify = (msg: string) => {
    setStatusMsg(msg);
    announce(msg);
  };

  const handleTermsResponse = async (appId: string, versionId: string, decision: 'ACKNOWLEDGED_CONTINUE' | 'WITHDRAWN_ON_CHANGE') => {
    await apiFetch(`/me/applications/${appId}/terms-response`, {
      method: 'POST',
      body: JSON.stringify({ job_version_id: versionId, decision }),
    });
    notify(`Job terms update recorded: ${decision}`);
    await loadData();
  };

  const handleWithdraw = async (appId: string) => {
    await apiFetch(`/me/applications/${appId}/withdraw`, { method: 'POST', body: JSON.stringify({}) });
    notify('Application withdrawn.');
    await loadData();
  };

  const openWalkinPass = async (bookingId: string) => {
    const pass = await apiFetch(`/interviews/${bookingId}/walkin-pass`);
    setWalkinPass(pass);
  };

  const confirmInterview = async (bookingId: string) => {
    await apiFetch(`/interviews/${bookingId}/confirm`, { method: 'POST', body: JSON.stringify({}) });
    notify('Interview attendance confirmed!');
    await loadData();
  };

  const respondOffer = async (offerId: string, decision: 'ACCEPTED' | 'DECLINED') => {
    await apiFetch(`/offers/${offerId}/respond`, { method: 'POST', body: JSON.stringify({ decision }) });
    notify(decision === 'ACCEPTED' ? 'Offer ACCEPTED! Your Joining Plan is ready.' : 'Offer DECLINED.');
    await loadData();
    if (decision === 'ACCEPTED') setTab('joining');
  };

  const respondInvite = async (inviteId: string, decision: 'ACCEPTED' | 'DECLINED') => {
    await apiFetch(`/me/invites/${inviteId}/respond`, { method: 'POST', body: JSON.stringify({ decision }) });
    notify(`Invitation ${decision}.`);
    await loadData();
  };

  const revokeGrant = async (grantId: string) => {
    await apiFetch(`/me/contact-grants/${grantId}`, { method: 'DELETE' });
    notify('Contact consent revoked immediately. Employer can no longer contact you via this channel.');
    await loadData();
  };

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConvoId || !msgText.trim()) return;
    await apiFetch(`/conversations/${activeConvoId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ body: msgText.trim() }),
    });
    setMsgText('');
    const res = await apiFetch(`/conversations/${activeConvoId}/messages`);
    setMessages(res.items || []);
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/me/candidate-profile', {
      method: 'PATCH',
      body: JSON.stringify({ display_name: displayName, headline, discoverability }),
    });
    await apiFetch('/me/preferences', {
      method: 'PATCH',
      body: JSON.stringify({
        outreach_enabled: outreachEnabled,
        start_locality_id: startLocalityId || null,
      }),
    });
    notify('Profile and privacy preferences saved.');
    await refreshMe();
    await loadData();
  };

  const addResume = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resumeLabel.trim()) return;
    await apiFetch('/me/resumes', {
      method: 'POST',
      body: JSON.stringify({ label: resumeLabel, source_type: 'BUILDER', raw_text: resumeText }),
    });
    setResumeLabel('');
    setResumeText('');
    notify('Resume saved with private access control.');
    await loadData();
  };

  const runDemoParser = async (resumeId: string) => {
    const parsed = await apiFetch(`/me/resumes/${resumeId}/parse`, { method: 'POST', body: JSON.stringify({}) });
    setParsedSuggestion({ resumeId, data: parsed });
  };

  const confirmParsed = async () => {
    if (!parsedSuggestion) return;
    await apiFetch(`/me/resumes/${parsedSuggestion.resumeId}/confirm-parsed`, {
      method: 'POST',
      body: JSON.stringify({
        headline: parsedSuggestion.data.suggested_headline,
        years_equivalent_months: parsedSuggestion.data.suggested_experience_months,
        skill_ids: (parsedSuggestion.data.suggested_skills || []).map((s: any) => s.id),
      }),
    });
    setParsedSuggestion(null);
    notify('Confirmed parsed suggestions applied to your profile.');
    await loadData();
  };

  const requestExport = async () => {
    const res = await apiFetch('/me/privacy-requests', {
      method: 'POST',
      body: JSON.stringify({ request_type: 'EXPORT' }),
    });
    setExportJson(res.export_payload_json);
    notify('Personal data export generated.');
  };

  if (loading) return <div className="max-w-6xl mx-auto p-6">Loading Candidate Hub...</div>;
  if (!me) {
    return <PageMessage
      centered
      illustration="candidate"
      title={locale === 'hi' ? 'उम्मीदवार पोर्टल' : 'Candidate hub'}
      description={locale === 'hi' ? 'आवेदन, इंटरव्यू और रिक्रूटर संदेश देखने के लिए साइन इन करें।' : 'Sign in to track applications, check interview passes and respond to recruiters.'}
      action={{ href: '/login', label: dict[locale].navLogin }}
    />;
  }

  if (role !== 'candidate') {
    return <PageMessage centered illustration="candidate" icon={<Briefcase size={22} />}
      title={locale === 'hi' ? 'उम्मीदवार कार्यक्षेत्र' : 'Candidate workspace'}
      description={locale === 'hi' ? 'यह कार्यक्षेत्र उम्मीदवार खातों के लिए है।' : 'This workspace is for candidate accounts.'}
      action={{ href: workspacePath(me), label: locale === 'hi' ? 'मेरा कार्यक्षेत्र' : 'My workspace' }}
    />;
  }

  const allLocalities = cities.flatMap((c) => (c.localities || []).map((l: any) => ({ ...l, cityName: c.name })));

  return (
    <div className="market-wrap py-8 space-y-6 candidate-workspace-page">
      {/* Premium Candidate Hub Header */}
      <div className="workspace-banner workspace-heading flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="workspace-title">
            {locale === 'hi' ? 'उम्मीदवार पोर्टल' : 'Candidate Hub'} · {displayCandidateName(me.candidate_profile?.display_name) || 'Candidate'}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/jobs"
            className="btn-primary"
          >
            <Briefcase className="w-4 h-4" />
            Find jobs
          </Link>
        </div>
      </div>

      <WorkspaceMetrics label={locale === 'hi' ? 'आवेदन सारांश' : 'Application summary'} metrics={[
        { label: locale === 'hi' ? 'आवेदन' : 'Applications', value: applications.length, onSelect: () => setTab('activity') },
        { label: locale === 'hi' ? 'जॉइनिंग प्लान' : 'Joining plans', value: joiningCases.length, onSelect: () => setTab('joining') },
        { label: locale === 'hi' ? 'सेव की गई नौकरियाँ' : 'Saved jobs', value: savedJobs.length, onSelect: () => setTab('saved') },
      ]} />

      {statusMsg && (
        <div role="status" className="chip-success rounded-[12px] p-3.5 text-sm font-medium">
          {statusMsg}
        </div>
      )}

      <WorkspaceLayout label={locale === 'hi' ? 'उम्मीदवार के अनुभाग' : 'Candidate sections'} active={tab} onSelect={setTab} groups={[{
        items: [
          { id: 'activity', label: locale === 'hi' ? 'गतिविधि' : 'Activity', icon: Bell },
          { id: 'joining', label: dict[locale].joiningPlanTitle, icon: CheckCircle2 },
          { id: 'saved', label: locale === 'hi' ? 'सेव की गई नौकरियाँ' : 'Saved jobs', icon: Bookmark },
          { id: 'inbox', label: locale === 'hi' ? 'इनबॉक्स और सहमति' : 'Inbox & consent', icon: MessageSquare },
          { id: 'profile', label: locale === 'hi' ? 'प्रोफ़ाइल संपादित करें' : 'Edit profile', icon: User },
          { id: 'resume', label: locale === 'hi' ? 'प्रोफेशनल रिज़्यूमे' : 'Professional resume', icon: FileText },
        ],
      }]}>
      {/* TAB: ACTIVITY */}
      {tab === 'activity' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <div className="xl:col-span-8 space-y-4">
            <h2 className="text-xl font-bold">Applications & interviews</h2>
            {applications.length === 0 ? (
              <div className="card p-6 text-sm text-[var(--text-secondary)]">
                You have not applied to any jobs yet. <Link href="/jobs" className="text-[var(--primary)] underline font-semibold">Browse open roles</Link>.
              </div>
            ) : (
              applications.map((app) => (
                <article key={app.id} className="card p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="font-bold text-lg">
                        <Link href={`/jobs/${app.public_slug}`} className="hover:underline">
                          {displayLabel(locale === 'hi' && app.title_hi ? app.title_hi : app.title)}
                        </Link>
                      </h3>
                      <p className="text-sm text-[var(--text-secondary)]">
                        {displayLabel(app.hiring_org_name)} · Applied Terms v{app.applied_version_no} ·{' '}
                        {new Date(app.submitted_at).toLocaleDateString('en-IN')}
                      </p>
                    </div>
                    <span className="chip-info text-xs font-bold px-3 py-1 rounded-full">
                      {app.public_status} ({app.status})
                    </span>
                  </div>

                  {/* D1: Material Terms Change Notice */}
                  {app.has_terms_update && !app.terms_acknowledged && (
                    <div className="chip-warning rounded-[12px] p-3.5 space-y-2 text-sm">
                      <div className="font-bold">Employer updated job terms (v{app.applied_version_no} → v{app.live_version_no})</div>
                      <div className="text-xs">
                        <strong>Applied pay:</strong> {formatInrMinor(app.applied_pay_min, app.applied_pay_max, app.pay_period, locale)} ·{' '}
                        <strong>Updated pay:</strong> {formatInrMinor(app.live_pay_min, app.live_pay_max, app.pay_period, locale)}
                      </div>
                      {app.material_change_summary && <div className="text-xs">{app.material_change_summary}</div>}
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handleTermsResponse(app.id, app.live_version_id, 'ACKNOWLEDGED_CONTINUE')}
                          className="btn-primary text-xs"
                        >
                          Acknowledge & Continue
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTermsResponse(app.id, app.live_version_id, 'WITHDRAWN_ON_CHANGE')}
                          className="btn-secondary text-xs"
                        >
                          Withdraw on Change
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Scheduled Interviews & D4 Walk-in Pass */}
                  {Array.isArray(app.interviews) && app.interviews.length > 0 && (
                    <div className="bg-[var(--surface-alt)] rounded-[12px] p-3.5 space-y-2">
                      <div className="text-xs font-bold uppercase tracking-wide text-[var(--primary)] flex items-center gap-1.5">
                        <Calendar className="w-4 h-4" />
                        Scheduled Interview
                      </div>
                      {app.interviews.map((iv: any) => (
                        <div key={iv.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                          <div>
                            <div className="font-semibold">
                              {iv.mode} · {new Date(iv.start_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST ({iv.status})
                            </div>
                            <div className="text-xs text-[var(--text-secondary)]">
                              {iv.venue_summary} {iv.landmark ? `· ${iv.landmark}` : ''}
                            </div>
                          </div>
                          {iv.status !== 'CANCELLED' && (
                            <div className="flex gap-2">
                              {iv.status === 'SCHEDULED' && (
                                <button type="button" onClick={() => confirmInterview(iv.id)} className="btn-secondary text-xs">
                                  Confirm Attendance
                                </button>
                              )}
                              <button type="button" onClick={() => openWalkinPass(iv.id)} className="btn-primary text-xs">
                                <QrCode className="w-3.5 h-3.5" />
                                Walk-in Pass
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {['SUBMITTED', 'IN_REVIEW', 'SHORTLISTED', 'INTERVIEW'].includes(app.status) && (
                    <div className="pt-1 flex justify-end">
                      <button type="button" onClick={() => handleWithdraw(app.id)} className="text-xs font-semibold text-[var(--error-text)] hover:underline">
                        Withdraw Application
                      </button>
                    </div>
                  )}
                </article>
              ))
            )}

            {/* Offers */}
            {offers.length > 0 && (
              <div className="space-y-3 pt-4">
                <h2 className="text-xl font-bold">Job Offers</h2>
                {offers.map((of) => (
                  <div key={of.id} className="card p-5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-bold">{displayLabel(of.job_title)} · {displayLabel(of.hiring_org_name)}</div>
                      <div className="text-xs text-[var(--text-secondary)]">
                        Offer v{of.version_no} · Start: {of.effective_start_date} · Status: <strong>{of.status}</strong>
                      </div>
                    </div>
                    {of.status === 'SENT' && (
                      <div className="flex gap-2">
                        <button type="button" onClick={() => respondOffer(of.id, 'ACCEPTED')} className="btn-primary text-xs">
                          Accept Offer
                        </button>
                        <button type="button" onClick={() => respondOffer(of.id, 'DECLINED')} className="btn-secondary text-xs">
                          Decline
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right rail: Notifications */}
          <aside className="xl:col-span-4 space-y-3">
            <h2 className="text-lg font-bold">Notifications</h2>
            <div className="card p-4 space-y-3 max-h-[540px] overflow-auto">
              {notifications.length === 0 ? (
                <p className="text-sm text-[var(--text-secondary)]">No notifications yet.</p>
              ) : (
                notifications.map((n) => (
                  <div key={n.id} className="p-3 rounded-[10px] bg-[var(--surface-alt)] text-sm space-y-1">
                    <div className="font-semibold">{locale === 'hi' && n.title_hi ? n.title_hi : n.title}</div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      {locale === 'hi' && n.body_hi ? n.body_hi : n.body}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                      {new Date(n.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                    </div>
                  </div>
                ))
              )}
            </div>
          </aside>
        </div>
      )}

      {/* TAB: JOINING PLAN (V2.1) */}
      {tab === 'joining' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-bold">{dict[locale].joiningPlanTitle}</h2>
            <button
              type="button"
              onClick={async () => {
                const cur = notifPrefs.find((p) => p.event_group === 'RETENTION' && p.channel === 'IN_APP');
                const nextEnabled = cur ? !cur.enabled : false;
                await apiFetch('/me/notification-preferences', {
                  method: 'POST',
                  body: JSON.stringify({ event_group: 'RETENTION', channel: 'IN_APP', enabled: nextEnabled }),
                });
                notify(`Retention reminders ${nextEnabled ? 'enabled' : 'paused'} in notification preferences.`);
                await loadData();
              }}
              className="btn-secondary text-xs"
            >
              {(() => {
                const cur = notifPrefs.find((p) => p.event_group === 'RETENTION' && p.channel === 'IN_APP');
                const enabled = cur ? cur.enabled : true;
                return enabled
                  ? locale === 'hi'
                    ? 'रिटेंशन रिमाइंडर: चालू'
                    : 'Retention Reminders: ON'
                  : locale === 'hi'
                    ? 'रिटेंशन रिमाइंडर: बंद'
                    : 'Retention Reminders: OFF';
              })()}
            </button>
          </div>
          <CandidateJoiningSection
            cases={joiningCases}
            locale={locale}
            onRefresh={loadData}
            onNotify={notify}
          />
        </section>
      )}

      {/* TAB: SAVED JOBS */}
      {tab === 'saved' && (
        <section className="space-y-3">
          <h2 className="text-xl font-bold">Saved Jobs</h2>
          {savedJobs.length === 0 ? (
            <div className="card p-6 text-sm text-[var(--text-secondary)]">No saved jobs yet.</div>
          ) : (
            savedJobs.map((j) => (
              <div key={j.id} className="card p-5 flex items-center justify-between gap-4">
                <div>
                  <Link href={`/jobs/${j.public_slug}`} className="font-bold text-lg hover:underline">
                    {displayLabel(locale === 'hi' && j.title_hi ? j.title_hi : j.title)}
                  </Link>
                  <div className="text-sm text-[var(--text-secondary)]">
                    {displayLabel(j.org_name)} · {formatInrMinor(j.fixed_pay_min_minor, j.fixed_pay_max_minor, j.pay_period, locale)}
                  </div>
                </div>
                <Link href={`/jobs/${j.public_slug}`} className="btn-primary text-sm">
                  View & Apply
                </Link>
              </div>
            ))
          )}
        </section>
      )}

      {/* TAB: INBOX, INVITES & CONTACT CONSENT (D5) */}
      {tab === 'inbox' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <div className="xl:col-span-5 space-y-4">
            <div className="card p-5 space-y-3">
              <h2 className="font-bold text-lg">Recruiter Invitations</h2>
              {invites.length === 0 ? (
                <p className="text-sm text-[var(--text-secondary)]">No sourcing invitations yet.</p>
              ) : (
                invites.map((inv) => (
                  <div key={inv.id} className="p-3 rounded-[10px] bg-[var(--surface-alt)] space-y-2 text-sm">
                    <div className="font-bold">{displayLabel(inv.job_title)} · {displayLabel(inv.org_name)}</div>
                    <p className="text-xs text-[var(--text-secondary)]">{inv.message}</p>
                    <div className="text-xs font-semibold">Status: {inv.status}</div>
                    {inv.status === 'PENDING' && (
                      <div className="flex gap-2">
                        <button type="button" onClick={() => respondInvite(inv.id, 'ACCEPTED')} className="btn-primary text-xs">
                          Accept & Open Chat
                        </button>
                        <button type="button" onClick={() => respondInvite(inv.id, 'DECLINED')} className="btn-secondary text-xs">
                          Decline
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="card p-5 space-y-3">
              <h2 className="font-bold text-lg flex items-center gap-2">
                <Shield className="w-5 h-5 text-[var(--primary)]" />
                Contact Consent Controls (D5)
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Revoking a channel blocks recruiter messages and demo masked calls immediately.
              </p>
              {contactGrants.length === 0 ? (
                <p className="text-sm text-[var(--text-secondary)]">No active contact grants.</p>
              ) : (
                contactGrants.map((g) => (
                  <div key={g.id} className="p-3 rounded-[10px] border border-[var(--border-decorative)] flex items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-bold">{displayLabel(g.org_name)} · {g.channel}</div>
                      <div className="text-[var(--text-secondary)]">
                        {g.revoked_at ? 'REVOKED' : `Expires ${new Date(g.expires_at).toLocaleDateString('en-IN')}`}
                      </div>
                    </div>
                    {!g.revoked_at && (
                      <button type="button" onClick={() => revokeGrant(g.id)} className="btn-secondary text-xs">
                        Revoke Now
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="xl:col-span-7 card p-5 space-y-4">
            <h2 className="font-bold text-lg">Messages</h2>
            <div className="flex flex-wrap gap-2">
              {conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setActiveConvoId(c.id)}
                  className={activeConvoId === c.id ? 'btn-primary text-xs' : 'btn-secondary text-xs'}
                >
                  {displayLabel(c.org_name)}
                </button>
              ))}
            </div>
            {activeConvoId ? (
              <div className="space-y-3">
                <div className="h-64 overflow-auto p-3 rounded-[12px] bg-[var(--surface-alt)] space-y-2">
                  {messages.map((m) => (
                    <div key={m.id} className="p-2.5 rounded-[10px] bg-[var(--surface)] text-sm">
                      <div className="text-xs font-bold text-[var(--primary)]">{m.sender_name}</div>
                      <div>{m.body}</div>
                    </div>
                  ))}
                </div>
                <form onSubmit={sendMessage} className="flex gap-2">
                  <input
                    type="text"
                    value={msgText}
                    onChange={(e) => setMsgText(e.target.value)}
                    placeholder="Type a message..."
                    className="input-field"
                  />
                  <button type="submit" className="btn-primary shrink-0">
                    Send
                  </button>
                </form>
              </div>
            ) : (
              <p className="text-sm text-[var(--text-secondary)]">Select a conversation above to message a recruiter.</p>
            )}
          </div>
        </div>
      )}

      {/* TAB: FULL PROFILE EDITOR (All details: Skills, Roles, Experience, Education, Languages, Privacy) */}
      {tab === 'profile' && (
        <UniversalProfileEditor
          onProfileSaved={setProfileSnapshot}
          onOpenResumeBuilder={() => setTab('resume')}
        />
      )}

      {/* TAB: PROFESSIONAL RESUME BUILDER & SAVED RESUMES */}
      {tab === 'resume' && (
        <ProfessionalResumeBuilder
          snapshot={profileSnapshot || profileData}
          onResumesUpdated={loadData}
        />
      )}

      {/* Walk-in Pass Modal (D4) */}
      {walkinPass && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="card max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold flex items-center gap-2">
                <QrCode className="w-5 h-5 text-[var(--primary)]" />
                Walk-in & Interview Pass
              </h2>
              <button type="button" onClick={() => setWalkinPass(null)} className="btn-secondary text-xs">
                Close
              </button>
            </div>
            <div className="chip-highlight rounded-[12px] p-4 text-center space-y-1">
              <div className="text-xs font-semibold uppercase">Short-Lived Signed Check-in Code</div>
              <div className="text-lg font-mono font-bold tracking-wider break-all">
                {walkinPass.signed_checkin_code}
              </div>
              <div className="text-xs">
                Valid until {new Date(walkinPass.code_expires_at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST (Staffed fallback available)
              </div>
            </div>
            <div className="text-sm space-y-1.5">
              <div><strong>Role:</strong> {displayLabel(walkinPass.job_title)} ({displayLabel(walkinPass.hiring_org_name)})</div>
              <div><strong>Time:</strong> {new Date(walkinPass.start_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</div>
              <div><strong>Venue:</strong> {walkinPass.venue_summary}</div>
              {walkinPass.landmark && <div><strong>Landmark:</strong> {walkinPass.landmark}</div>}
              {walkinPass.accessibility_notes && <div><strong>Accessibility:</strong> {walkinPass.accessibility_notes}</div>}
              {walkinPass.private_instructions && (
                <div className="p-2.5 rounded bg-[var(--surface-alt)] text-xs">
                  <strong>Instructions:</strong> {walkinPass.private_instructions}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      </WorkspaceLayout>
    </div>
  );
}











