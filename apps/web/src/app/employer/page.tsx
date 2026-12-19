'use client';

import { workspaceRole, workspacePath } from '@/lib/workspace-role';
import { VerifiedBadge } from '@/components/VerifiedBadge';
import { displayLabel } from '@/lib/display-label';
import { PageMessage } from '@/components/PageMessage';
import { WorkspaceLayout } from '@/components/WorkspaceLayout';
import { EmployerOverview } from '@/components/EmployerOverview';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  BadgeCheck,
  BarChart3,
  Briefcase,
  Building2,
  Calendar,
  CreditCard,
  Eye,
  Layers,
  Monitor,
  Palette,
  Plus,
  RefreshCw,
  Settings,
  Smartphone,
  Users,
  Webhook,
} from 'lucide-react';
import { useApp } from '@/lib/auth-context';
import { apiFetch } from '@/lib/api';
import { formatInrMinor } from '@/lib/i18n';
import { EmployerJoiningDashboard } from '@/components/EmployerJoiningDashboard';
import { EmployerControlTower } from '@/components/EmployerControlTower';
import { EmployerAtsSyncPanel } from '@/components/EmployerAtsSyncPanel';
import { EmployerBrandStudio } from '@/components/EmployerBrandStudio';
import { BrandedJobView } from '@/components/BrandedJobView';

type EmployerTab =
  | 'overview'
  | 'control_tower'
  | 'joining'
  | 'jobs'
  | 'applicants'
  | 'talent'
  | 'interviews'
  | 'brand'
  | 'team'
  | 'billing'
  | 'integrations';

const moduleViews: Partial<Record<EmployerTab, { id: string; label: string; hi: string }[]>> = {
  jobs: [
    { id: 'list', label: 'Manage jobs', hi: 'नौकरियाँ प्रबंधित करें' },
    { id: 'create', label: 'Create draft', hi: 'ड्राफ़्ट बनाएं' },
  ],
  interviews: [
    { id: 'schedule', label: 'Slots & check-in', hi: 'स्लॉट और चेक-इन' },
    { id: 'create', label: 'Create slot', hi: 'स्लॉट बनाएं' },
  ],
  team: [
    { id: 'members', label: 'Team members', hi: 'टीम सदस्य' },
    { id: 'branches', label: 'Worksites', hi: 'कार्यस्थल' },
    { id: 'grants', label: 'Agency access', hi: 'एजेंसी एक्सेस' },
    { id: 'campaigns', label: 'Campaigns', hi: 'अभियान' },
  ],
  billing: [
    { id: 'plans', label: 'Plans', hi: 'प्लान' },
    { id: 'invoices', label: 'Invoices', hi: 'चालान' },
  ],
  integrations: [
    { id: 'ats', label: 'ATS & HRMS', hi: 'एटीएस और एचआरएमएस' },
    { id: 'sign-in', label: 'Enterprise sign-in', hi: 'एंटरप्राइज़ साइन-इन' },
    { id: 'webhooks', label: 'Webhooks', hi: 'वेबहुक' },
  ],
};

export default function EmployerPortalPage() {
  const { me, loading, locale, refreshMe, announce } = useApp();
  const [setupRequested, setSetupRequested] = useState(false);
  const [selectedOrgId, setSelectedOrgId] = useState<string>('');
  const [tab, setTab] = useState<EmployerTab>('overview');
  const [requestedView, setRequestedView] = useState('');
  const views = moduleViews[tab];
  const view = views?.find((item) => item.id === requestedView)?.id ?? views?.[0].id;
  const openModule = (nextTab: EmployerTab, nextView = '') => {
    setTab(nextTab);
    setRequestedView(nextView);
    const url = new URL(window.location.href);
    url.hash = '';
    url.searchParams.set('tab', nextTab);
    if (nextView) url.searchParams.set('view', nextView);
    else url.searchParams.delete('view');
    if (selectedOrgId) url.searchParams.set('orgId', selectedOrgId);
    if (url.href !== window.location.href) window.history.pushState(null, '', url);
  };
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Shared taxonomy & org data
  const [cities, setCities] = useState<any[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [orgDetail, setOrgDetail] = useState<any>(null);
  const [branches, setBranches] = useState<any[]>([]);
  const [jobs, setJobs] = useState<any[]>([]);
  const [jobStatusFilter, setJobStatusFilter] = useState('');
  const [applications, setApplications] = useState<any[]>([]);
  const [appViewMode, setAppViewMode] = useState<'table' | 'board'>('table');
  const [appSearch, setAppSearch] = useState('');
  const [appStatus, setAppStatus] = useState('');
  const [slots, setSlots] = useState<any[]>([]);
  const [talent, setTalent] = useState<any[]>([]);
  const [members, setMembers] = useState<any[]>([]);
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [agencyGrants, setAgencyGrants] = useState<any[]>([]);
  const [analytics, setAnalytics] = useState<any>(null);
  const [loadedOrgId, setLoadedOrgId] = useState<string | null>(null);
  const workspaceRequest = useRef(0);
  const [plans, setPlans] = useState<any[]>([]);
  const [billing, setBilling] = useState<any>(null);
  const [webhooks, setWebhooks] = useState<any>({ items: [], deliveries: [] });
  const [ssoConfig, setSsoConfig] = useState<any>(null);

  // Forms
  const [newOrgLegal, setNewOrgLegal] = useState('');
  const [newOrgDisplay, setNewOrgDisplay] = useState('');
  const [newOrgType, setNewOrgType] = useState<'COMPANY' | 'AGENCY'>('COMPANY');
  const [gstinInput, setGstinInput] = useState('29AABCK1234F1Z5');

  // Job Wizard Form
  const [jobTitle, setJobTitle] = useState('');
  const [jobTitleHi, setJobTitleHi] = useState('');
  const [jobDesc, setJobDesc] = useState('');
  const [jobRoleId, setJobRoleId] = useState('');
  const [jobBranchId, setJobBranchId] = useState('');
  const [jobPayMin, setJobPayMin] = useState('18000');
  const [jobPayMax, setJobPayMax] = useState('24000');
  const [jobShift, setJobShift] = useState('Day Shift 09:30 - 18:30 IST');
  const [jobApplyMode, setJobApplyMode] = useState('PROFILE_OR_RESUME');
  const [jobAgencyGrantId, setJobAgencyGrantId] = useState('');
  const [jobUseBranding, setJobUseBranding] = useState(false);
  const [jobBrandIntro, setJobBrandIntro] = useState('');
  const [jobBrandIntroHi, setJobBrandIntroHi] = useState('');
  const [jobSelectedProjectIds, setJobSelectedProjectIds] = useState<string[]>([]);
  const [hiringBrand, setHiringBrand] = useState<any>(null);
  const [showJobBrandPreview, setShowJobBrandPreview] = useState(false);
  const [jobPreviewViewport, setJobPreviewViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [initialOrgFromQuery, setInitialOrgFromQuery] = useState<string>('');

  // Branch & Slot forms
  const [branchLabel, setBranchLabel] = useState('');
  const [branchCityId, setBranchCityId] = useState('');
  const [branchLandmark, setBranchLandmark] = useState('');
  const [branchAddr, setBranchAddr] = useState('');

  const [slotJobId, setSlotJobId] = useState('');
  const [slotVenue, setSlotVenue] = useState('');
  const [slotCap, setSlotCap] = useState('5');
  const [slotStart, setSlotStart] = useState('');
  const [slotEnd, setSlotEnd] = useState('');
  const [inviteJobId, setInviteJobId] = useState('');
  const [checkinInputs, setCheckinInputs] = useState<Record<string, string>>({});

  // Applicant bulk selection & notes
  const [selectedAppIds, setSelectedAppIds] = useState<string[]>([]);
  const [noteInputs, setNoteInputs] = useState<Record<string, string>>({});

  // Integrations forms
  const [webhookUrl, setWebhookUrl] = useState('https://ats.example.in/kaamsetu-webhook');
  const [ssoDomain, setSsoDomain] = useState('company.example.in');

  const notify = (type: 'success' | 'error', text: string) => {
    setFeedback({ type, text });
    announce(text);
  };

  useEffect(() => {
    Promise.all([
      apiFetch('/taxonomy/cities').catch(() => ({ cities: [] })),
      apiFetch('/taxonomy/roles').catch(() => ({ roles: [] })),
      apiFetch('/job-templates').catch(() => ({ items: [] })),
      apiFetch('/plans').catch(() => ({ items: [] })),
    ]).then(([c, r, tpl, pl]) => {
      setCities(c.cities || []);
      setRoles(r.roles || []);
      setTemplates(tpl.items || []);
      setPlans(pl.items || []);
      if (c.cities?.[0]) setBranchCityId(c.cities[0].id);
      if (r.roles?.[0]) setJobRoleId(r.roles[0].id);
    });
  }, []);

  useEffect(() => {
    const validTabs: EmployerTab[] = [
      'overview',
      'control_tower',
      'joining',
      'jobs',
      'applicants',
      'talent',
      'interviews',
      'brand',
      'team',
      'billing',
      'integrations',
    ];
    const readLocation = () => {
      const params = new URLSearchParams(window.location.search);
      const qTab = params.get('tab') as EmployerTab | null;
      setSetupRequested(params.get('setup') === '1');
      setTab(qTab && validTabs.includes(qTab) ? qTab : 'overview');
      setRequestedView(params.get('view') ?? '');
      setInitialOrgFromQuery(params.get('orgId') ?? '');
    };
    readLocation();
    window.addEventListener('popstate', readLocation);
    return () => window.removeEventListener('popstate', readLocation);
  }, []);

  const selectOrganization = useCallback((orgId: string) => {
    workspaceRequest.current += 1;
    setJobStatusFilter('');
    setJobBranchId('');
    setJobAgencyGrantId('');
    setJobSelectedProjectIds([]);
    setHiringBrand(null);
    setShowJobBrandPreview(false);
    setSlotJobId('');
    setSelectedAppIds([]);
    setAppSearch('');
    setAppStatus('');
    setInviteJobId('');
    setSlotStart('');
    setSlotEnd('');
    setTalent([]);
    setSelectedOrgId(orgId);
  }, []);

  useEffect(() => {
    if (!me?.organizations.length) return;
    const requested = me.organizations.find((item) => item.org_id === initialOrgFromQuery);
    const current = me.organizations.find((item) => item.org_id === selectedOrgId);
    const next = requested ?? current ?? me.organizations[0];
    if (next.org_id !== selectedOrgId) selectOrganization(next.org_id);
  }, [me, selectedOrgId, initialOrgFromQuery, selectOrganization]);

  const loadOrgWorkspace = useCallback(async () => {
    if (!me || !selectedOrgId) return;
    const request = ++workspaceRequest.current;
    const [od, br, jb, ap, sl, mb, cp, ag, an, bl, wh, ss] = await Promise.all([
      apiFetch(`/organizations/${selectedOrgId}`).catch(() => null),
      apiFetch(`/organizations/${selectedOrgId}/branches`).catch(() => ({ items: [] })),
      apiFetch(`/organizations/${selectedOrgId}/jobs`).catch(() => ({ items: [] })),
      apiFetch(`/organizations/${selectedOrgId}/applications`).catch(() => ({ items: [] })),
      apiFetch(`/organizations/${selectedOrgId}/interview-slots`).catch(() => ({ items: [] })),
      apiFetch(`/organizations/${selectedOrgId}/members`).catch(() => ({ items: [] })),
      apiFetch(`/organizations/${selectedOrgId}/campaigns`).catch(() => ({ items: [] })),
      apiFetch(`/organizations/${selectedOrgId}/agency-grants`).catch(() => ({ items: [] })),
      apiFetch(`/organizations/${selectedOrgId}/analytics`).catch(() => null),
      apiFetch(`/organizations/${selectedOrgId}/billing-summary`).catch(() => null),
      apiFetch(`/organizations/${selectedOrgId}/webhooks`).catch(() => ({ items: [], deliveries: [] })),
      apiFetch(`/organizations/${selectedOrgId}/sso-config`).catch(() => null),
    ]);
    if (request !== workspaceRequest.current) return;
    setOrgDetail(od);
    setBranches(br.items || []);
    setJobs(jb.items || []);
    setApplications(ap.items || []);
    setSlots(sl.items || []);
    setMembers(mb.items || []);
    setCampaigns(cp.items || []);
    setAgencyGrants(ag.items || []);
    setAnalytics(an);
    setLoadedOrgId(selectedOrgId);
    setBilling(bl);
    setWebhooks(wh);
    setSsoConfig(ss?.config || null);

    if (br.items?.[0] && !jobBranchId) setJobBranchId(br.items[0].id);
    if (jb.items?.[0] && !slotJobId) setSlotJobId(jb.items[0].id);

    if (od?.organization?.status === 'VERIFIED') {
      apiFetch(`/organizations/${selectedOrgId}/talent`)
        .then((t) => {
          if (request === workspaceRequest.current) setTalent(t.items || []);
        })
        .catch(() => {
          if (request === workspaceRequest.current) setTalent([]);
        });
    }
  }, [me, selectedOrgId, jobBranchId, slotJobId]);

  useEffect(() => {
    loadOrgWorkspace();
  }, [loadOrgWorkspace]);

  const loadHiringBrand = useCallback(async () => {
    if (!me || !selectedOrgId) return;
    try {
      const qs = jobAgencyGrantId ? `?agency_grant_id=${encodeURIComponent(jobAgencyGrantId)}` : '';
      const res = await apiFetch(`/organizations/${selectedOrgId}/hiring-brand${qs}`);
      setHiringBrand(res);
    } catch {
      setHiringBrand(null);
    }
  }, [me, selectedOrgId, jobAgencyGrantId]);

  useEffect(() => {
    if (tab === 'jobs' || tab === 'brand') {
      loadHiringBrand();
    }
  }, [tab, loadHiringBrand]);

  const createOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch('/organizations', {
        method: 'POST',
        body: JSON.stringify({ type: newOrgType, legal_name: newOrgLegal, display_name: newOrgDisplay }),
      });
      setNewOrgLegal('');
      setNewOrgDisplay('');
      await refreshMe();
      setInitialOrgFromQuery(res.organization.id);
      selectOrganization(res.organization.id);
      notify('success', `Organization "${res.organization.display_name}" created! Submit verification next.`);
    } catch (err: any) {
      notify('error', err.message);
    }
  };

  const submitVerification = async () => {
    try {
      await apiFetch(`/organizations/${selectedOrgId}/verification-cases`, {
        method: 'POST',
        body: JSON.stringify({
          type: 'GSTIN_CIN',
          submitted_notes: 'Submitted via Employer Portal for Admin review',
          evidence_json: { gstin: gstinInput, demo: true },
        }),
      });
      notify('success', 'Verification case submitted! Platform Admin can approve it in Admin Console.');
      await refreshMe();
      await loadOrgWorkspace();
    } catch (err: any) {
      notify('error', err.message);
    }
  };

  const createBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const city = cities.find((c) => c.id === branchCityId);
      const locId = city?.localities?.[0]?.id;
      await apiFetch(`/organizations/${selectedOrgId}/branches`, {
        method: 'POST',
        body: JSON.stringify({
          city_id: branchCityId,
          locality_id: locId,
          label: branchLabel,
          address_private: branchAddr,
          public_landmark: branchLandmark,
        }),
      });
      setBranchLabel('');
      setBranchAddr('');
      setBranchLandmark('');
      notify('success', 'Worksite branch added.');
      await loadOrgWorkspace();
    } catch (err: any) {
      notify('error', err.message);
    }
  };

  const applyTemplate = (tpl: any) => {
    const d = tpl.template_json || {};
    setJobTitle(d.title || tpl.name);
    setJobTitleHi(d.title_hi || tpl.name_hi || '');
    setJobDesc(d.description || '');
    if (tpl.role_id) setJobRoleId(tpl.role_id);
    if (d.fixed_pay_min_minor) setJobPayMin(String(Math.round(d.fixed_pay_min_minor / 100)));
    if (d.fixed_pay_max_minor) setJobPayMax(String(Math.round(d.fixed_pay_max_minor / 100)));
    if (d.shift_details) setJobShift(d.shift_details);
    if (d.apply_mode) setJobApplyMode(d.apply_mode);
    notify('success', `Template "${tpl.name}" loaded into wizard. Edit and publish independently.`);
  };

  const createJobDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/organizations/${selectedOrgId}/jobs`, {
        method: 'POST',
        body: JSON.stringify({
          role_id: jobRoleId,
          title: jobTitle,
          title_hi: jobTitleHi,
          description: jobDesc,
          fixed_pay_min_minor: Number(jobPayMin) * 100,
          fixed_pay_max_minor: Number(jobPayMax) * 100,
          pay_period: 'MONTHLY',
          pay_basis: 'TAKE_HOME_ESTIMATE',
          shift_details: jobShift,
          apply_mode: jobApplyMode,
          branch_id: jobBranchId || undefined,
          openings: 5,
          agency_grant_id: jobAgencyGrantId || undefined,
          use_company_branding: jobUseBranding,
          brand_intro: jobUseBranding ? jobBrandIntro : '',
          brand_intro_hi: jobUseBranding ? jobBrandIntroHi : '',
          selected_brand_project_ids: jobUseBranding ? jobSelectedProjectIds : [],
        }),
      });
      setJobTitle('');
      setJobTitleHi('');
      setJobDesc('');
      setJobUseBranding(false);
      setJobBrandIntro('');
      setJobBrandIntroHi('');
      setJobSelectedProjectIds([]);
      setShowJobBrandPreview(false);
      notify('success', 'Job draft saved. Publish it from Manage jobs.');
      openModule('jobs', 'list');
      await loadOrgWorkspace();
    } catch (err: any) {
      notify('error', err.message);
    }
  };

  const transitionJob = async (jobId: string, toState: string) => {
    try {
      await apiFetch(`/organizations/${selectedOrgId}/jobs/${jobId}/transition`, {
        method: 'POST',
        body: JSON.stringify({ to_state: toState }),
      });
      notify('success', `Job status updated to ${toState}.`);
      await loadOrgWorkspace();
    } catch (err: any) {
      notify('error', err.message);
    }
  };

  const bumpPayMaterialChange = async (job: any) => {
    try {
      const nextMin = Number(job.fixed_pay_min_minor || 1800000) + 100000;
      const nextMax = Number(job.fixed_pay_max_minor || 2400000) + 100000;
      const res = await apiFetch(`/organizations/${selectedOrgId}/jobs/${job.id}/draft`, {
        method: 'PATCH',
        body: JSON.stringify({ fixed_pay_min_minor: nextMin, fixed_pay_max_minor: nextMax }),
      });
      notify('success', `Published revised Terms v${res.version.version_no}! Active applicants notified of material change.`);
      await loadOrgWorkspace();
    } catch (err: any) {
      notify('error', err.message);
    }
  };

  const transitionApp = async (appId: string, toState: string) => {
    try {
      await apiFetch(`/organizations/${selectedOrgId}/applications/${appId}/transition`, {
        method: 'POST',
        body: JSON.stringify({ to_state: toState }),
      });
      notify('success', `Applicant moved to ${toState}. Candidate notified.`);
      await loadOrgWorkspace();
    } catch (err: any) {
      notify('error', err.message);
    }
  };

  const bulkShortlist = async () => {
    if (selectedAppIds.length === 0) return;
    try {
      await apiFetch(`/organizations/${selectedOrgId}/applications/bulk-transition`, {
        method: 'POST',
        body: JSON.stringify({ application_ids: selectedAppIds, to_state: 'SHORTLISTED' }),
      });
      setSelectedAppIds([]);
      notify('success', `Bulk shortlisted ${selectedAppIds.length} unique applicant(s).`);
      await loadOrgWorkspace();
    } catch (err: any) {
      notify('error', err.message);
    }
  };

  const addNote = async (appId: string) => {
    const body = noteInputs[appId]?.trim();
    if (!body) return;
    await apiFetch(`/organizations/${selectedOrgId}/applications/${appId}/notes`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    });
    setNoteInputs((p) => ({ ...p, [appId]: '' }));
    notify('success', 'Private recruiter note saved (hidden from candidate).');
    await loadOrgWorkspace();
  };

  const createSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const start = new Date(`${slotStart}+05:30`);
      const end = new Date(`${slotEnd}+05:30`);
      if (!(start.getTime() > Date.now() && end.getTime() > start.getTime())) {
        notify('error', 'Choose a future start time and an end time after it.');
        return;
      }
      await apiFetch(`/organizations/${selectedOrgId}/interview-slots`, {
        method: 'POST',
        body: JSON.stringify({
          job_id: slotJobId,
          start_at: start.toISOString(),
          end_at: end.toISOString(),
          capacity: Number(slotCap) || 5,
          mode: 'WALK_IN',
          venue_summary: slotVenue || 'Main Office HR Desk',
        }),
      });
      notify('success', 'Capacity-controlled interview slot created!');
      setSlotStart('');
      setSlotEnd('');
      openModule('interviews', 'schedule');
      await loadOrgWorkspace();
    } catch (err: any) {
      notify('error', err.message);
    }
  };

  const scheduleApplicant = async (appId: string, slotId: string) => {
    try {
      await apiFetch(`/organizations/${selectedOrgId}/interviews/schedule`, {
        method: 'POST',
        body: JSON.stringify({ application_id: appId, slot_id: slotId }),
      });
      notify('success', 'Interview scheduled & candidate notified!');
      await loadOrgWorkspace();
    } catch (err: any) {
      notify('error', err.message);
    }
  };

  const checkinBooking = async (bookingId: string, method: 'SIGNED_CODE' | 'STAFFED_FALLBACK') => {
    try {
      await apiFetch(`/organizations/${selectedOrgId}/interviews/${bookingId}/checkin`, {
        method: 'POST',
        body: JSON.stringify({ method, code: method === 'SIGNED_CODE' ? checkinInputs[bookingId]?.trim() : undefined }),
      });
      notify('success', 'Candidate checked in.');
      await loadOrgWorkspace();
    } catch (err: any) {
      notify('error', err.message);
    }
  };

  const sendInvite = async (candidateId: string, jobId: string) => {
    try {
      await apiFetch(`/organizations/${selectedOrgId}/sourcing-invites`, {
        method: 'POST',
        body: JSON.stringify({ candidate_id: candidateId, job_id: jobId }),
      });
      notify('success', 'Sourcing invitation sent (deduplicated).');
    } catch (err: any) {
      notify('error', err.message);
    }
  };

  const buyPlanDemo = async (planVersionId: string) => {
    try {
      const ord = await apiFetch(`/organizations/${selectedOrgId}/orders`, {
        method: 'POST',
        body: JSON.stringify({ type: 'PLAN_SUBSCRIPTION', plan_version_id: planVersionId }),
      });
      await apiFetch(`/organizations/${selectedOrgId}/orders/${ord.order.id}/demo-capture`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      notify('success', 'Test checkout complete.');
      await loadOrgWorkspace();
    } catch (err: any) {
      notify('error', err.message);
    }
  };

  const createWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/organizations/${selectedOrgId}/webhooks`, {
        method: 'POST',
        body: JSON.stringify({ target_url: webhookUrl }),
      });
      notify('success', 'Outbound webhook subscription created.');
      await loadOrgWorkspace();
    } catch (err: any) {
      notify('error', err.message);
    }
  };

  const runAtsExport = async () => {
    try {
      const res = await apiFetch(`/organizations/${selectedOrgId}/ats-exports`, {
        method: 'POST',
        body: JSON.stringify({ connector_type: 'GENERIC_ATS_DEMO', format: 'JSON' }),
      });
      notify('success', `ATS Export completed (${res.export.record_count} org-scoped applicant records).`);
    } catch (err: any) {
      notify('error', err.message);
    }
  };

  const saveSso = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/organizations/${selectedOrgId}/sso-config`, {
        method: 'PUT',
        body: JSON.stringify({
          provider: 'DEMO_SSO',
          issuer_url: `https://sso.${ssoDomain}`,
          client_id: 'kaamsetu-enterprise',
          email_domain: ssoDomain,
          enabled: true,
        }),
      });
      notify('success', 'Test SSO settings saved.');
      await loadOrgWorkspace();
    } catch (err: any) {
      notify('error', err.message);
    }
  };

  if (loading) return <div className="max-w-7xl mx-auto p-6">Loading Employer Portal...</div>;
  if (!me) {
    return <PageMessage centered illustration="employer"
      title={locale === 'hi' ? 'भर्ती कार्यक्षेत्र' : 'Hiring workspace'}
      description={locale === 'hi' ? 'अपनी संस्था सेट अप करने, नौकरियाँ पोस्ट करने और इंटरव्यू तय करने के लिए साइन इन करें।' : 'Sign in to set up your organization, post jobs and schedule interviews.'}
      action={{ href: '/login?intent=hiring', label: locale === 'hi' ? 'साइन इन करें' : 'Sign in' }}
    />;
  }

  if (workspaceRole(me) === 'admin' || (workspaceRole(me) === 'candidate' && !setupRequested)) {
    return <PageMessage centered illustration="employer"
      title={locale === 'hi' ? 'भर्ती कार्यक्षेत्र' : 'Hiring workspace'}
      description={locale === 'hi' ? 'यह कार्यक्षेत्र नियोक्ता खातों के लिए है।' : 'This workspace is for employer and agency accounts.'}
      action={{ href: workspacePath(me), label: locale === 'hi' ? 'मेरा कार्यक्षेत्र' : 'My workspace' }}
    />;
  }

  const org = loadedOrgId === selectedOrgId ? orgDetail?.organization : null;
  const orgJobStatuses = [...new Set(jobs.map((job) => String(job.status)))].sort();
  const visibleOrgJobs = jobStatusFilter ? jobs.filter((job) => job.status === jobStatusFilter) : jobs;
  const appStatuses = [...new Set(applications.map((application) => String(application.status)))];
  const searchTerm = appSearch.trim().toLowerCase();
  const visibleApplications = applications.filter((application) =>
    (!appStatus || application.status === appStatus) &&
    (!searchTerm || [application.candidate_name, application.job_title].some((value) => String(value ?? '').toLowerCase().includes(searchTerm)))
  );
  const sourcingJobs = jobs.filter((job) => job.status === 'PUBLISHED' && (!job.expires_at || Date.parse(job.expires_at) > Date.now()));
  const inviteJob = sourcingJobs.find((job) => job.id === inviteJobId);

  const workspaceHeader = (
    <>
      <header className="employer-masthead">
        <div className="employer-masthead-title">
          <span className="employer-masthead-icon"><Building2 size={23} aria-hidden="true" /></span>
          <div>
            <h1>{locale === 'hi' ? 'भर्ती कार्यक्षेत्र' : 'Hiring workspace'}</h1>
            {org && (
              <div className="employer-org-meta">
                <span>{displayLabel(org.display_name)}</span>
                {org.status === 'VERIFIED' ? (
                  <VerifiedBadge label={locale === 'hi' ? 'सत्यापित कंपनी' : 'Verified employer'} scope={org.verification_scope} />
                ) : (
                  <span className="employer-org-status chip-warning">{org.status.replaceAll('_', ' ').toLowerCase()}</span>
                )}
                <Link href={`/companies/${org.slug}`}>Company page</Link>
              </div>
            )}
          </div>
        </div>

        <div className="employer-masthead-actions">
          {me.organizations.length > 0 && (
            <>
              <label>
                <span className="sr-only">Organization</span>
                <select
                  value={selectedOrgId}
                  onChange={(event) => {
                    const orgId = event.target.value;
                    setInitialOrgFromQuery(orgId);
                    selectOrganization(orgId);
                    const url = new URL(window.location.href);
                    url.searchParams.set('orgId', orgId);
                    window.history.replaceState(null, '', url);
                  }}
                  className="input-field"
                >
                  {me.organizations.map((item) => (
                    <option key={item.org_id} value={item.org_id}>{displayLabel(item.display_name)}</option>
                  ))}
                </select>
              </label>
              <button type="button" className="btn-primary" onClick={() => openModule('jobs', 'create')}>
                <Plus size={18} aria-hidden="true" />{locale === 'hi' ? 'नौकरी पोस्ट करें' : 'Post a job'}
              </button>
            </>
          )}
        </div>
      </header>
      {feedback && (
        <div role="alert" className={feedback.type === 'success' ? 'chip-success rounded-[10px] p-3 text-sm font-medium' : 'chip-error rounded-[10px] p-3 text-sm font-medium'}>
          {feedback.text}
        </div>
      )}

    </>
  );

  return (
    <div className="market-wrap py-8 space-y-6">
      {/* If no org yet, show setup wizard */}
      {me.organizations.length === 0 ? (
        <> 
          {workspaceHeader}
        <form onSubmit={createOrg} className="card p-6 max-w-xl space-y-4">
          <h2 className="text-xl font-bold">Set Up Your Organization</h2>
          <select value={newOrgType} onChange={(e) => setNewOrgType(e.target.value as any)} className="input-field">
            <option value="COMPANY">Direct Hiring Company</option>
            <option value="AGENCY">Staffing Agency (requires client authorization grants)</option>
          </select>
          <input required value={newOrgLegal} onChange={(e) => setNewOrgLegal(e.target.value)} placeholder="Legal entity name (e.g. Acme Pvt Ltd)" className="input-field" />
          <input required value={newOrgDisplay} onChange={(e) => setNewOrgDisplay(e.target.value)} placeholder="Public brand name" className="input-field" />
          <button type="submit" className="btn-primary">
            <Plus className="w-4 h-4" /> Create Organization
          </button>
        </form>
        </>
      ) : (
        <>
          <WorkspaceLayout label={locale === 'hi' ? 'नियोक्ता के अनुभाग' : 'Employer sections'} active={tab} onSelect={openModule} scrollKey={view} groups={[
            { label: locale === 'hi' ? 'भर्ती' : 'Hiring', items: [
              { id: 'overview', label: 'Overview', icon: BarChart3 },
              { id: 'jobs', label: 'Jobs', icon: Briefcase },
              { id: 'applicants', label: 'Applicants', icon: Users },
              { id: 'talent', label: 'Talent search', icon: BadgeCheck },
              { id: 'interviews', label: 'Interviews', icon: Calendar },
            ] },
            { label: locale === 'hi' ? 'भर्ती की प्रगति' : 'Hiring operations', items: [
              { id: 'control_tower', label: locale === 'hi' ? 'भर्ती अभियान' : 'Hiring campaigns', icon: Layers },
              { id: 'joining', label: locale === 'hi' ? 'जॉइनिंग और आउटकम्स' : 'Joining & outcomes', icon: BadgeCheck },
            ] },
            { label: locale === 'hi' ? 'संगठन' : 'Organization', items: [
              { id: 'brand', label: locale === 'hi' ? 'ब्रांड स्टूडियो' : 'Brand Studio', icon: Palette },
              { id: 'team', label: 'Team & branches', icon: Settings },
              { id: 'billing', label: 'Billing & plans', icon: CreditCard },
              { id: 'integrations', label: 'Integrations', icon: Webhook },
            ] },
          ]}>
            {workspaceHeader}
          {/* Verification Gate Banner */}
          {org && org.status !== 'VERIFIED' && (
            <div className="chip-warning rounded-[16px] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-sm">
                <strong>Organization Verification Required ({org.status}):</strong> Submit your GSTIN/CIN verification so Platform Admin can approve your org before publishing live jobs.
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <input value={gstinInput} onChange={(e) => setGstinInput(e.target.value)} className="input-field w-44 text-xs" aria-label="GSTIN" />
                <button type="button" onClick={submitVerification} className="btn-primary text-xs">
                  Submit for Verification
                </button>
              </div>
            </div>
          )}

            {loadedOrgId !== selectedOrgId ? (
              <p role="status" className="card overview-panel overview-empty">Loading organization workspace…</p>
            ) : (
            <>
            {views && (
              <nav className="employer-module-nav" aria-label={locale === 'hi' ? 'मॉड्यूल के विकल्प' : 'Module views'}>
                {views.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={view === item.id}
                    onClick={() => openModule(tab, item.id)}
                  >
                    {locale === 'hi' ? item.hi : item.label}
                  </button>
                ))}
              </nav>
            )}
            {tab === 'overview' && (
              analytics ? <EmployerOverview analytics={analytics} jobs={jobs} onOpen={openModule} /> : (
                <section className="card overview-panel">
                  <h2 id="hiring-overview-title">Hiring overview</h2>
                  <p role="status" className="overview-empty">Hiring metrics are unavailable for this organization.</p>
                </section>
              )
            )}
          {/* V2.2 BULK HIRING CONTROL TOWER */}
          {tab === 'control_tower' && (
            <EmployerControlTower
              orgId={selectedOrgId}
              locale={locale}
              branches={branches}
              roles={roles}
              members={members}
              campaigns={campaigns}
              onRefreshOrg={loadOrgWorkspace}
              onNotify={notify}
            />
          )}

          {/* V2.1 JOINING QUEUE & HIRING OUTCOMES DASHBOARD */}
          {tab === 'joining' && (
            <EmployerJoiningDashboard orgId={selectedOrgId} locale={locale} onNotify={notify} />
          )}

          {/* JOBS + WIZARD + REGIONAL TEMPLATES + BRANDED JD */}
          {tab === 'jobs' && (() => {
            const activeAgencyClientGrants = agencyGrants.filter(
              (g) => g.agency_org_id === selectedOrgId && !g.revoked_at && new Date(g.expires_at).getTime() > Date.now(),
            );
            const publishedBrand = hiringBrand?.published_brand || null;
            const publishedProjects: any[] = publishedBrand?.projects || [];
            const selectedBranchObj = branches.find((b) => b.id === jobBranchId);
            const previewBrandProjects =
              jobSelectedProjectIds.length > 0
                ? publishedProjects.filter((p) => jobSelectedProjectIds.includes(p.id))
                : publishedProjects;

            return (
            <div className="space-y-6">
            <div className="employer-job-module">
              {view === 'create' && <form onSubmit={createJobDraft} className="card p-5 space-y-3 employer-form-panel">
                <h2 className="font-bold text-lg">Create job draft</h2>
                {templates.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-xs font-semibold text-[var(--text-secondary)]">Quick Load Regional Template:</div>
                    <div className="flex flex-wrap gap-1.5">
                      {templates.map((tpl) => (
                        <button key={tpl.id} type="button" onClick={() => applyTemplate(tpl)} className="btn-secondary text-xs px-2.5 min-h-[36px]">
                          {tpl.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {org?.type === 'AGENCY' && activeAgencyClientGrants.length > 0 && (
                  <fieldset className="job-draft-fields">
                    <legend>Client hiring authorization</legend>
                    <label>
                      Posting for
                      <select
                        value={jobAgencyGrantId}
                        onChange={(e) => {
                          setJobAgencyGrantId(e.target.value);
                          setJobSelectedProjectIds([]);
                        }}
                        className="input-field"
                      >
                        <option value="">Own agency</option>
                        {activeAgencyClientGrants.map((g) => (
                          <option key={g.id} value={g.id}>
                            Client: {g.client_name} (active grant)
                          </option>
                        ))}
                      </select>
                    </label>
                  </fieldset>
                )}

                <fieldset className="job-draft-fields">
                <legend>Role details</legend>
                <label>Role
                <select value={jobRoleId} onChange={(e) => setJobRoleId(e.target.value)} className="input-field">
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>{r.label_en}</option>
                  ))}
                </select>
                </label>
                <label>Job title (English)<input required value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} className="input-field" /></label>
                <label>Job title (Hindi, optional)<input value={jobTitleHi} onChange={(e) => setJobTitleHi(e.target.value)} className="input-field" /></label>
                <label>Role description<textarea required value={jobDesc} onChange={(e) => setJobDesc(e.target.value)} className="input-field min-h-[80px]" /></label>
                </fieldset>
                <fieldset className="job-draft-fields">
                <legend>Pay, shift and worksite</legend>
                <div className="grid grid-cols-2 gap-2">
                  <label>Min. pay (₹/mo)<input type="number" value={jobPayMin} onChange={(e) => setJobPayMin(e.target.value)} className="input-field" /></label>
                  <label>Max. pay (₹/mo)<input type="number" value={jobPayMax} onChange={(e) => setJobPayMax(e.target.value)} className="input-field" /></label>
                </div>
                <label>Shift hours<input value={jobShift} onChange={(e) => setJobShift(e.target.value)} className="input-field" /></label>
                <label>Application requirements
                <select value={jobApplyMode} onChange={(e) => setJobApplyMode(e.target.value)} className="input-field">
                  <option value="PROFILE_ONLY">Profile only</option>
                  <option value="PROFILE_OR_RESUME">Profile or Optional Resume</option>
                  <option value="RESUME_REQUIRED">Resume required</option>
                </select>
                </label>
                <label>Worksite branch
                <select value={jobBranchId} onChange={(e) => setJobBranchId(e.target.value)} className="input-field">
                  <option value="">Select Worksite Branch</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>{b.label} ({b.city_name})</option>
                  ))}
                </select>
                </label>
                </fieldset>

                {/* Opt-in Branded Job Description Controls */}
                <fieldset className="job-draft-fields">
                  <legend>Company branding (opt-in)</legend>
                  <label className="!flex items-start gap-2.5 cursor-pointer text-[var(--text-strong)]">
                    <input
                      type="checkbox"
                      checked={jobUseBranding}
                      onChange={(e) => setJobUseBranding(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-[var(--primary)]"
                    />
                    <span>
                      <strong className="block text-sm text-[var(--text-strong)]">Use company branding</strong>
                      <span className="text-xs text-[var(--text-secondary)]">
                        Display {hiringBrand?.hiring_org_name || org?.display_name || 'your company'}&apos;s published cover, logo, projects, culture and benefits on this JD.
                      </span>
                    </span>
                  </label>

                  {jobUseBranding && (
                    <div className="space-y-3 pt-1">
                      {!publishedBrand ? (
                        <div className="chip-warning rounded-[10px] p-3 text-xs space-y-2">
                          <p>
                            <strong>No published company brand yet</strong> for{' '}
                            <strong>{hiringBrand?.hiring_org_name || org?.display_name}</strong>. This listing will
                            display in standard unbranded format until a brand is published.
                          </p>
                          {hiringBrand?.can_manage_brand ? (
                            <button
                              type="button"
                              onClick={() => openModule('brand')}
                              className="btn-secondary text-xs min-h-[34px] px-3"
                            >
                              <Palette className="w-3.5 h-3.5" aria-hidden="true" />
                              Open Brand Studio
                            </button>
                          ) : (
                            <p>
                              {hiringBrand?.is_client_brand
                                ? 'Only the client company owner can create or publish their company brand.'
                                : 'Ask an Organization Owner to publish your company brand in Brand Studio.'}
                            </p>
                          )}
                        </div>
                      ) : (
                        <div className="chip-success rounded-[10px] p-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
                          <span>
                            Using <strong>{displayLabel(hiringBrand.hiring_org_name)}</strong> published brand v
                            {publishedBrand.published_version}.
                          </span>
                          {hiringBrand?.can_manage_brand && (
                            <button
                              type="button"
                              onClick={() => openModule('brand')}
                              className="underline font-semibold"
                            >
                              Edit in Brand Studio
                            </button>
                          )}
                        </div>
                      )}

                      <label>
                        Job-specific introduction (English, optional)
                        <textarea
                          rows={2}
                          value={jobBrandIntro}
                          onChange={(e) => setJobBrandIntro(e.target.value)}
                          placeholder="Highlight why this specific team or shift is a great fit..."
                          className="input-field min-h-[68px]"
                        />
                      </label>

                      <label>
                        Job-specific introduction (Hindi, optional)
                        <textarea
                          rows={2}
                          value={jobBrandIntroHi}
                          onChange={(e) => setJobBrandIntroHi(e.target.value)}
                          placeholder="इस भूमिका के बारे में संक्षिप्त परिचय (वैकल्पिक)..."
                          className="input-field min-h-[64px]"
                        />
                      </label>

                      {publishedProjects.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-xs font-semibold text-[var(--text-secondary)]">
                            Relevant published projects (optional — leave unchecked to show all)
                          </div>
                          <div className="space-y-1.5">
                            {publishedProjects.map((proj) => {
                              const checked = jobSelectedProjectIds.includes(proj.id);
                              return (
                                <label
                                  key={proj.id}
                                  className="!flex items-center gap-2 p-2 rounded-[8px] bg-[var(--surface-alt)] border border-[var(--border-decorative)] cursor-pointer text-xs text-[var(--text-strong)]"
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) =>
                                      setJobSelectedProjectIds((prev) =>
                                        e.target.checked
                                          ? [...prev, proj.id]
                                          : prev.filter((id) => id !== proj.id),
                                      )
                                    }
                                    className="accent-[var(--primary)]"
                                  />
                                  <span className="font-semibold">{displayLabel(proj.title)}</span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {publishedBrand && (
                        <button
                          type="button"
                          onClick={() => setShowJobBrandPreview((v) => !v)}
                          aria-pressed={showJobBrandPreview}
                          className="btn-secondary w-full text-xs"
                        >
                          <Eye className="w-4 h-4" aria-hidden="true" />
                          {showJobBrandPreview ? 'Hide Candidate Preview' : 'Preview Candidate Branded JD'}
                        </button>
                      )}
                    </div>
                  )}
                </fieldset>

                <button type="submit" className="btn-primary w-full">
                  <Plus className="w-4 h-4" /> Save Job Draft
                </button>
              </form>}

              {view === 'list' && <div className="space-y-3">
                <div className="employer-list-toolbar">
                  <h2>Organization jobs <span>{visibleOrgJobs.length}</span></h2>
                  <select aria-label="Filter jobs by status" value={jobStatusFilter} onChange={(event) => setJobStatusFilter(event.target.value)} className="input-field w-auto">
                    <option value="">All statuses</option>
                    {orgJobStatuses.map((status) => <option value={status} key={status}>{status.replaceAll('_', ' ').toLowerCase()}</option>)}
                  </select>
                </div>
                {visibleOrgJobs.length === 0 && <p className="card p-5 text-sm">No jobs match this status.</p>}
                {visibleOrgJobs.map((j) => (
                  <div key={j.id} className="card p-4 space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="font-bold flex flex-wrap items-center gap-2">
                          <span>{displayLabel(j.title)}</span>
                          {j.use_company_branding && (
                            <span className="chip-info text-[11px] font-semibold px-2 py-0.5 rounded">
                              Branded JD
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-[var(--text-secondary)]">
                          v{j.version_no} · {formatInrMinor(j.fixed_pay_min_minor, j.fixed_pay_max_minor, j.pay_period, 'en')} ·{' '}
                          {j.applications_count} applicant(s)
                          {j.hiring_org_id !== j.org_id && ` · Client: ${displayLabel(j.hiring_org_name)}`}
                        </div>
                      </div>
                      <span className={`text-xs font-bold px-2.5 py-0.5 rounded ${j.status === 'PUBLISHED' ? 'chip-success' : 'chip-warning'}`}>
                        {j.status}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {j.status === 'DRAFT' && (
                        <button type="button" onClick={() => transitionJob(j.id, 'PUBLISHED')} className="btn-primary text-xs">
                          Publish Now
                        </button>
                      )}
                      {j.status === 'PUBLISHED' && (
                        <>
                          <Link href={`/jobs/${j.public_slug}`} className="btn-secondary text-xs">
                            View public listing
                          </Link>
                          <details className="employer-job-actions">
                            <summary>Manage listing</summary>
                            <div>
                              <button type="button" onClick={() => transitionJob(j.id, 'PAUSED')} className="btn-secondary text-xs">Pause</button>
                              <button type="button" onClick={() => bumpPayMaterialChange(j)} className="btn-secondary text-xs">Increase pay by ₹1,000</button>
                              <button type="button" className="btn-secondary text-xs" onClick={async () => {
                                try {
                                  await apiFetch(`/organizations/${selectedOrgId}/jobs/${j.id}/reconfirm`, { method: 'POST', body: JSON.stringify({}) });
                                  notify('success', 'Vacancy reconfirmed.');
                                  await loadOrgWorkspace();
                                } catch (error) {
                                  notify('error', error instanceof Error ? error.message : 'Could not reconfirm the vacancy.');
                                }
                              }}>
                                <RefreshCw size={14} aria-hidden="true" /> Reconfirm
                              </button>
                            </div>
                          </details>
                        </>
                      )}
                      {j.status === 'PAUSED' && (
                        <button type="button" onClick={() => transitionJob(j.id, 'PUBLISHED')} className="btn-primary text-xs">
                          Resume Published
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>}
            </div>

            {/* Candidate-Facing Live Preview of Current Job Draft */}
            {view === 'create' && jobUseBranding && showJobBrandPreview && publishedBrand && (
              <section className="card p-5 space-y-4 border-2 border-[var(--primary)]" aria-label="Job draft branded preview">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-base text-[var(--text-strong)]">
                      Live Candidate Preview — Draft Branded JD
                    </h3>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Uses your current job draft fields with {displayLabel(hiringBrand.hiring_org_name)}&apos;s published brand v
                      {publishedBrand.published_version}.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5" role="group" aria-label="Job preview viewport width">
                    <button
                      type="button"
                      aria-pressed={jobPreviewViewport === 'desktop'}
                      onClick={() => setJobPreviewViewport('desktop')}
                      className={jobPreviewViewport === 'desktop' ? 'btn-primary text-xs px-3 min-h-[36px]' : 'btn-secondary text-xs px-3 min-h-[36px]'}
                    >
                      <Monitor className="w-3.5 h-3.5" aria-hidden="true" />
                      Desktop
                    </button>
                    <button
                      type="button"
                      aria-pressed={jobPreviewViewport === 'mobile'}
                      onClick={() => setJobPreviewViewport('mobile')}
                      className={jobPreviewViewport === 'mobile' ? 'btn-primary text-xs px-3 min-h-[36px]' : 'btn-secondary text-xs px-3 min-h-[36px]'}
                    >
                      <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                      Mobile (375px)
                    </button>
                  </div>
                </div>

                <div className={jobPreviewViewport === 'mobile' ? 'brand-preview-mobile-shell' : ''}>
                  <BrandedJobView
                    job={{
                      title: jobTitle || 'Untitled Role Draft',
                      title_hi: jobTitleHi,
                      description: jobDesc || 'Enter a role description to preview candidate view.',
                      brand_intro: jobBrandIntro,
                      brand_intro_hi: jobBrandIntroHi,
                      fixed_pay_min_minor: Number(jobPayMin || 0) * 100,
                      fixed_pay_max_minor: Number(jobPayMax || 0) * 100,
                      pay_period: 'MONTHLY',
                      pay_basis: 'TAKE_HOME_ESTIMATE',
                      shift_details: jobShift,
                      weekly_offs: '1 weekly off',
                      work_mode: 'ONSITE',
                      employment_type: 'FULL_TIME',
                      openings: 5,
                      apply_mode: jobApplyMode,
                      version_no: 1,
                      hiring_org_name: hiringBrand.hiring_org_name,
                      hiring_org_slug: hiringBrand.hiring_org_slug,
                      hiring_org_status: hiringBrand.hiring_org_status,
                      posted_by_agency: Boolean(hiringBrand.is_client_brand),
                      posting_org_name: org?.display_name || '',
                    }}
                    brand={{ ...publishedBrand, projects: previewBrandProjects }}
                    sites={
                      selectedBranchObj
                        ? [
                            {
                              site_id: selectedBranchObj.id,
                              label: selectedBranchObj.label,
                              public_landmark: selectedBranchObj.public_landmark,
                              locality_name: selectedBranchObj.locality_name,
                              city_name: selectedBranchObj.city_name,
                            },
                          ]
                        : []
                    }
                    locale={locale}
                    mode="preview"
                    previewViewport={jobPreviewViewport}
                  />
                </div>
              </section>
            )}
            </div>
            );
          })()}

          {/* EMPLOYER BRAND STUDIO */}
          {tab === 'brand' && (
            <EmployerBrandStudio
              orgId={selectedOrgId}
              locale={locale}
              sampleJob={jobs[0]}
              onNotify={notify}
            />
          )}

          {/* APPLICANTS (BOARD & TABLE VIEWS + BULK ACTIONS + SCHEDULE) */}
          {tab === 'applicants' && (
            <div className="space-y-4">
              <div className="employer-list-toolbar">
                <h2>Applicants <span>{visibleApplications.length}</span></h2>
                <input type="search" aria-label="Search applicants" placeholder="Candidate or job title" className="input-field" value={appSearch} onChange={(event) => setAppSearch(event.target.value)} />
                <select aria-label="Filter applicants by status" className="input-field" value={appStatus} onChange={(event) => setAppStatus(event.target.value)}>
                  <option value="">All statuses</option>
                  {appStatuses.map((status) => <option key={status} value={status}>{status.replaceAll('_', ' ').toLowerCase()}</option>)}
                </select>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex gap-2">
                  <button type="button" aria-pressed={appViewMode === 'table'} onClick={() => setAppViewMode('table')} className={appViewMode === 'table' ? 'btn-primary text-xs' : 'btn-secondary text-xs'}>
                    Accessible Table View
                  </button>
                  <button type="button" aria-pressed={appViewMode === 'board'} onClick={() => setAppViewMode('board')} className={appViewMode === 'board' ? 'btn-primary text-xs' : 'btn-secondary text-xs'}>
                    Pipeline Board View
                  </button>
                </div>
                {selectedAppIds.length > 0 && (
                  <button type="button" onClick={bulkShortlist} className="btn-primary text-xs">
                    Bulk Shortlist ({selectedAppIds.length})
                  </button>
                )}
              </div>

              {visibleApplications.length === 0 ? (
                <p className="card p-5 text-sm">{applications.length ? 'No applicants match these filters.' : 'No applications yet.'}</p>
              ) : appViewMode === 'table' ? (
                <div className="card p-4 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-[var(--border-decorative)] text-left">
                        <th className="p-2">Select</th>
                        <th className="p-2">Candidate</th>
                        <th className="p-2">Job</th>
                        <th className="p-2">Status</th>
                        <th className="p-2">Actions & Private Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-decorative)]">
                      {visibleApplications.map((a) => (
                        <tr key={a.id}>
                          <td className="p-2">
                            <input
                              type="checkbox"
                              checked={selectedAppIds.includes(a.id)}
                              onChange={(e) =>
                                setSelectedAppIds((prev) =>
                                  e.target.checked ? [...prev, a.id] : prev.filter((id) => id !== a.id),
                                )
                              }
                            />
                          </td>
                          <td className="p-2">
                            <div className="font-bold">{a.candidate_name}</div>
                            <div className="text-xs text-[var(--text-secondary)]">{a.candidate_headline}</div>
                          </td>
                          <td className="p-2 text-xs">{displayLabel(a.job_title)} (v{a.applied_version_no})</td>
                          <td className="p-2">
                            <span className="chip-info text-xs font-bold px-2 py-0.5 rounded">{a.status}</span>
                          </td>
                          <td className="p-2 space-y-2">
                            <div className="flex flex-wrap gap-1.5">
                              {a.status === 'SUBMITTED' && (
                                <button type="button" onClick={() => transitionApp(a.id, 'SHORTLISTED')} className="btn-primary text-xs px-2.5 min-h-[36px]">
                                  Shortlist
                                </button>
                              )}
                              {slots.filter((s) => s.job_id === a.job_id && s.status === 'OPEN')[0] && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    scheduleApplicant(a.id, slots.filter((s) => s.job_id === a.job_id && s.status === 'OPEN')[0].id)
                                  }
                                  className="btn-secondary text-xs px-2.5 min-h-[36px]"
                                >
                                  Schedule Interview
                                </button>
                              )}
                              {['SHORTLISTED', 'INTERVIEW'].includes(a.status) && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await apiFetch(`/organizations/${selectedOrgId}/offers`, {
                                      method: 'POST',
                                      body: JSON.stringify({
                                        application_id: a.id,
                                        compensation_json: { fixed_monthly_inr: 22000 },
                                        effective_start_date: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
                                        expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
                                        send_immediately: true,
                                      }),
                                    });
                                    notify('success', 'Offer v1 issued to candidate.');
                                    await loadOrgWorkspace();
                                  }}
                                  className="btn-secondary text-xs px-2.5 min-h-[36px]"
                                >
                                  Send Offer
                                </button>
                              )}
                              {a.status === 'ACCEPTED' && (
                                <button type="button" onClick={() => transitionApp(a.id, 'HIRED')} className="btn-primary text-xs px-2.5 min-h-[36px]">
                                  Confirm Hired
                                </button>
                              )}
                            </div>
                            <div className="flex gap-1.5">
                              <input
                                value={noteInputs[a.id] || ''}
                                onChange={(e) => setNoteInputs((p) => ({ ...p, [a.id]: e.target.value }))}
                                placeholder="Private recruiter note..."
                                className="input-field min-h-[36px] text-xs"
                              />
                              <button type="button" onClick={() => addNote(a.id)} className="btn-secondary text-xs min-h-[36px] px-2.5">
                                Add Note
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="employer-pipeline">
                  {appStatuses.filter((stage) => visibleApplications.some((application) => application.status === stage)).map((stage) => (
                    <div key={stage} className="card p-3 bg-[var(--surface-alt)] space-y-2">
                      <h3 className="font-bold text-xs uppercase">{stage}</h3>
                      {visibleApplications
                        .filter((a) => a.status === stage)
                        .map((a) => (
                          <div key={a.id} className="card p-3 text-xs space-y-1">
                            <div className="font-bold">{a.candidate_name}</div>
                            <div className="text-[var(--text-secondary)]">{displayLabel(a.job_title)}</div>
                          </div>
                        ))}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TALENT SEARCH (OPT-IN ONLY) */}
          {tab === 'talent' && (
            <div className="space-y-4">
              <div className="employer-list-toolbar">
                <h2>Talent search <span>{talent.length}</span></h2>
                <label className="employer-field">
                  Invite for job
                  <select className="input-field" value={inviteJob?.id ?? ''} onChange={(event) => setInviteJobId(event.target.value)}>
                    <option value="">{sourcingJobs.length ? 'Choose a published job' : 'No published jobs available'}</option>
                    {sourcingJobs.map((job) => <option key={job.id} value={job.id}>{displayLabel(job.title)}</option>)}
                  </select>
                </label>
              </div>
              <div className="chip-info rounded-[12px] p-3 text-xs">
                Only candidates who explicitly opted into recruiter discovery appear here. Contact details remain hidden until the candidate accepts your invitation.
              </div>
              {talent.length === 0 && <p className="card p-5 text-sm">No opted-in candidates to show.</p>}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {talent.map((c) => (
                  <div key={c.candidate_id} className="card p-5 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="font-bold text-lg">{displayLabel(c.display_name)}</div>
                      <span className="chip-highlight text-xs px-2 py-0.5 rounded font-semibold">Contact Hidden</span>
                    </div>
                    <div className="text-sm text-[var(--text-secondary)]">{c.headline}</div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      {c.city_name} · Window: {c.outreach_window}
                    </div>
                    <button type="button" disabled={!inviteJob} onClick={() => inviteJob && sendInvite(c.candidate_id, inviteJob.id)} className="btn-primary text-xs mt-2">
                      Send invitation
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* INTERVIEWS & WALK-IN CHECK-IN */}
          {tab === 'interviews' && (
            <div className="space-y-4">
              {view === 'create' && <form onSubmit={createSlot} className="card p-5 space-y-3 employer-form-panel">
                <h2 className="font-bold text-lg">Create Interview Slot</h2>
                <label className="employer-field">Job
                <select value={slotJobId} onChange={(e) => setSlotJobId(e.target.value)} className="input-field" required>
                  <option value="">Choose a job</option>
                  {jobs.map((j) => (
                    <option key={j.id} value={j.id}>{displayLabel(j.title)}</option>
                  ))}
                </select>
                </label>
                <div className="employer-form-grid">
                  <label className="employer-field">Starts (IST)<input type="datetime-local" required value={slotStart} onChange={(event) => setSlotStart(event.target.value)} className="input-field" /></label>
                  <label className="employer-field">Ends (IST)<input type="datetime-local" required value={slotEnd} onChange={(event) => setSlotEnd(event.target.value)} className="input-field" /></label>
                </div>
                <label className="employer-field">Venue<input value={slotVenue} onChange={(e) => setSlotVenue(e.target.value)} placeholder="Main Office HR Desk" className="input-field" /></label>
                <label className="employer-field">Capacity<input type="number" min="1" required value={slotCap} onChange={(e) => setSlotCap(e.target.value)} className="input-field" /></label>
                <button type="submit" className="btn-primary" disabled={!jobs.length}>Create walk-in slot</button>
              </form>}

              {view === 'schedule' && <div className="space-y-3">
                <h2 className="font-bold text-lg">Slots & walk-in check-in</h2>
                {slots.length > 0 && (
                  <p className="text-sm text-[var(--text-secondary)]">Use the candidate’s Walk-in Pass code to record arrival, or use Staff check-in if the pass is unavailable.</p>
                )}
                {slots.length === 0 && <p className="card p-5 text-sm">No interview slots yet.</p>}
                {slots.map((s) => (
                  <div key={s.id} className="card p-4 space-y-3">
                    <div className="flex justify-between items-start">
                      <div>
                        <div className="font-bold">{displayLabel(s.job_title)}</div>
                        <div className="text-xs text-[var(--text-secondary)]">
                          {new Date(s.start_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST · {s.venue_summary}
                        </div>
                      </div>
                      <span className="chip-info text-xs font-bold px-2.5 py-1 rounded tabular-nums">
                        {s.booked_count} / {s.capacity} booked
                      </span>
                    </div>
                    {(s.bookings || []).map((b: any) => (
                      <div key={b.booking_id} className="p-3 rounded-[10px] bg-[var(--surface-alt)] flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div>
                          <strong>{b.candidate_name}</strong>
                          {b.checkin_at ? (
                            <span className="ml-2 chip-success px-1.5 py-0.5 rounded">Checked in</span>
                          ) : (
                            <span className="ml-2 capitalize text-[var(--text-secondary)]">{String(b.status).replaceAll('_', ' ').toLowerCase()}</span>
                          )}
                        </div>
                        {!b.checkin_at && b.status !== 'CANCELLED' && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <input
                              value={checkinInputs[b.booking_id] || ''}
                              onChange={(e) => setCheckinInputs((p) => ({ ...p, [b.booking_id]: e.target.value }))}
                              placeholder="Walk-in Pass code"
                              aria-label={`Check-in code for ${b.candidate_name}`}
                              className="input-field min-h-[36px] w-44 text-xs"
                            />
                            <button type="button" disabled={!checkinInputs[b.booking_id]?.trim()} onClick={() => checkinBooking(b.booking_id, 'SIGNED_CODE')} className="btn-primary text-xs min-h-[36px] px-2.5">
                              Check in with code
                            </button>
                            <button type="button" onClick={() => checkinBooking(b.booking_id, 'STAFFED_FALLBACK')} className="btn-secondary text-xs min-h-[36px] px-2.5">
                              Staff Check-in
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ))}
              </div>}
            </div>
          )}

          {/* TEAM, BRANCHES, CAMPAIGNS & AGENCY GRANTS */}
          {tab === 'team' && (
            <div className="space-y-4">
              {view === 'branches' && <form onSubmit={createBranch} className="card p-5 space-y-3 employer-form-panel">
                <h2 className="font-bold text-lg">Add Worksite Branch</h2>
                <label className="employer-field">City
                <select value={branchCityId} onChange={(e) => setBranchCityId(e.target.value)} className="input-field">
                  {cities.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                </label>
                <label className="employer-field">Branch name<input required value={branchLabel} onChange={(e) => setBranchLabel(e.target.value)} className="input-field" /></label>
                <label className="employer-field">Public landmark<input required value={branchLandmark} onChange={(e) => setBranchLandmark(e.target.value)} className="input-field" /></label>
                <label className="employer-field">Private street address<input required value={branchAddr} onChange={(e) => setBranchAddr(e.target.value)} className="input-field" /></label>
                <button type="submit" className="btn-primary">Add Branch</button>
              </form>}
              {view === 'branches' && <section className="card p-5 space-y-3">
                <h2 className="font-bold text-lg">Worksites <span className="text-[var(--text-secondary)]">{branches.length}</span></h2>
                {!branches.length && <p className="text-sm text-[var(--text-secondary)]">No worksites yet.</p>}
                  {branches.map((b) => (
                    <div key={b.id} className="employer-data-row">
                      <strong>{b.label}</strong> — {b.public_landmark} ({b.city_name})
                    </div>
                  ))}
              </section>}

              <div className="space-y-4">
                {view === 'members' && <div className="card p-5 space-y-2">
                  <h2 className="font-bold text-lg">Team Members ({members.length})</h2>
                  {!members.length && <p className="text-sm text-[var(--text-secondary)]">No team members to show.</p>}
                  {members.map((m) => (
                    <div key={m.id} className="p-2.5 rounded bg-[var(--surface-alt)] text-xs flex justify-between">
                      <span><strong>{displayLabel(m.display_name)}</strong> ({m.identity_masked})</span>
                      <span className="font-semibold">{(m.roles || []).join(', ')}</span>
                    </div>
                  ))}
                </div>}
                {view === 'grants' && <div className="card p-5 space-y-2">
                  <h2 className="font-bold text-lg">Agency Client Grants ({agencyGrants.length})</h2>
                  {agencyGrants.length === 0 ? (
                    <p className="text-xs text-[var(--text-secondary)]">No active agency grants.</p>
                  ) : (
                    agencyGrants.map((g) => (
                      <div key={g.id} className="p-2.5 rounded bg-[var(--surface-alt)] text-xs">
                        <strong>{displayLabel(g.agency_name)}</strong> → <strong>{displayLabel(g.client_name)}</strong> · {g.revoked_at ? 'Revoked' : Date.parse(g.expires_at) <= Date.now() ? 'Expired' : 'Active'}
                      </div>
                    ))
                  )}
                </div>}
                {view === 'campaigns' && <div className="card p-5 space-y-2">
                  <h2 className="font-bold text-lg">Bulk Hiring Campaigns ({campaigns.length})</h2>
                  {!campaigns.length && <p className="text-sm text-[var(--text-secondary)]">No campaigns yet.</p>}
                  {campaigns.map((c) => (
                    <div key={c.id} className="p-2.5 rounded bg-[var(--surface-alt)] text-xs">
                      <strong>{c.name}</strong> · {c.jobs_count} jobs · {c.applications_count} apps
                    </div>
                  ))}
                </div>}
              </div>
            </div>
          )}

          {/* BILLING & DEMO HOSTED CHECKOUT */}
          {tab === 'billing' && (
            <div className="space-y-5">
              {view === 'plans' && <div className="chip-info rounded-[12px] p-3 text-xs">
                <strong>Test checkout.</strong> No payment is collected.
              </div>}
              {view === 'plans' && <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {plans.map((p) => (
                  <div key={p.id} className="card p-5 flex flex-col justify-between gap-4">
                    <div>
                      <div className="font-bold text-lg">{p.label}</div>
                      <div className="text-2xl font-bold tabular-nums text-[var(--primary)] mt-1">
                        {formatInrMinor(p.price_minor, p.price_minor, p.interval, 'en')}
                      </div>
                      <dl className="employer-plan-features">
                        {Object.entries(p.entitlements_json ?? {}).map(([key, value]) => (
                          <div key={key}><dt>{key === 'sso' ? 'SSO' : key.replaceAll('_', ' ')}</dt><dd>{typeof value === 'boolean' ? (value ? 'Included' : 'Unavailable') : String(value)}</dd></div>
                        ))}
                      </dl>
                    </div>
                    <button type="button" onClick={() => buyPlanDemo(p.plan_version_id)} className="btn-primary text-sm">
                      Activate via test checkout
                    </button>
                  </div>
                ))}
              </div>}
              {view === 'invoices' && (
                <div className="card p-5 space-y-2">
                  <h3 className="font-bold">Invoices</h3>
                  {!billing?.invoices?.length && <p className="text-sm text-[var(--text-secondary)]">No invoices yet.</p>}
                  {(billing?.invoices ?? []).map((inv: any) => (
                    <div key={inv.id} className="p-2.5 rounded bg-[var(--surface-alt)] text-xs flex justify-between">
                      <span><strong>{inv.invoice_number}</strong> · {inv.order_type}</span>
                      <span className="tabular-nums font-bold">₹{(inv.breakdown_json?.total_minor || 0) / 100} ({inv.order_status})</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ENTERPRISE INTEGRATIONS (SSO, WEBHOOKS & V2.3 ATS/HRMS SYNC) */}
          {tab === 'integrations' && (
            <div className="space-y-6">
              {view === 'ats' && <EmployerAtsSyncPanel orgId={selectedOrgId} locale={locale} onNotify={notify} />}

              <div className="space-y-4">
                {view === 'sign-in' && <form onSubmit={saveSso} className="card p-5 space-y-3">
                  <h2 className="font-bold text-lg">Enterprise sign-in setup</h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    External OIDC/SAML IdP credentials (Okta/Azure AD) required for production. The test adapter lets you verify domain-scoped SSO login locally.
                  </p>
                  <input value={ssoDomain} onChange={(e) => setSsoDomain(e.target.value)} placeholder="Corporate email domain" className="input-field" />
                  <button type="submit" className="btn-primary text-sm">Enable test SSO</button>
                  {ssoConfig && (
                    <div className="chip-success p-2.5 rounded text-xs">
                      Active SSO: {ssoConfig.provider} for domain @{ssoConfig.email_domain}
                    </div>
                  )}
                </form>}

                <div className="space-y-4">
                  {view === 'webhooks' && <form onSubmit={createWebhook} className="card p-5 space-y-3">
                    <h2 className="font-bold text-lg">Outbound Webhooks</h2>
                    <label className="employer-field">Endpoint URL<input type="url" required value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} className="input-field" /></label>
                    <button type="submit" className="btn-primary text-sm">Register Webhook</button>
                    <div className="text-xs space-y-1">
                      {(webhooks.items || []).map((h: any) => (
                        <div key={h.id} className="p-2 rounded bg-[var(--surface-alt)]">{h.target_url}</div>
                      ))}
                    </div>
                  </form>}

                  {view === 'ats' && <div className="card p-5 space-y-2">
                    <h2 className="font-bold text-lg">ATS Connector Export (Scoped to Your Org)</h2>
                    <button type="button" onClick={runAtsExport} className="btn-secondary text-sm">
                      Run test ATS export
                    </button>
                  </div>}
                </div>
              </div>
            </div>
          )}
            </>
            )}
          </WorkspaceLayout>
        </>
      )}
    </div>
  );
}


















