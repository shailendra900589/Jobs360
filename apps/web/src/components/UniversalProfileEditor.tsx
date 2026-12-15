'use client';

import { workspaceRole } from '@/lib/workspace-role';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Briefcase,
  Building2,
  CheckCircle2,
  Download,
  GraduationCap,
  Languages,
  Palette,
  Plus,
  Save,
  Shield,
  Sparkles,
  Trash2,
  User,
} from 'lucide-react';
import { useApp } from '@/lib/auth-context';
import { apiFetch } from '@/lib/api';

export interface ExperienceItem {
  employer_text: string;
  role_text: string;
  start_date: string;
  end_date: string;
  summary: string;
}

export interface EducationItem {
  level: string;
  institution: string;
  qualification: string;
  completion_year: string;
}

export interface LanguageItem {
  code: string;
  proficiency: 'BASIC' | 'CONVERSATIONAL' | 'FLUENT' | 'NATIVE';
}

export interface ProfileSnapshot {
  profile: any;
  preferences: any;
  skills: any[];
  languages: any[];
  desired_roles: any[];
  experience: any[];
  education: any[];
  resumes: any[];
}

interface Props {
  onProfileSaved?: (snapshot: ProfileSnapshot) => void;
  onOpenResumeBuilder?: () => void;
}

const EDU_LEVELS = ['10th', '12th', 'Diploma / ITI', 'Graduate', 'Postgraduate', 'Certification'];
const WORK_MODES = ['ON_SITE', 'HYBRID', 'REMOTE'];
const SHIFTS = ['DAY', 'ROTATIONAL', 'NIGHT'];

export function UniversalProfileEditor({ onProfileSaved, onOpenResumeBuilder }: Props) {
  const { me, locale, setLocale, refreshMe, announce } = useApp();

  const [loadingData, setLoadingData] = useState(true);
  const [savingAccount, setSavingAccount] = useState(false);
  const [savingCandidate, setSavingCandidate] = useState(false);
  const [savingOrg, setSavingOrg] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Taxonomy
  const [cities, setCities] = useState<any[]>([]);
  const [allSkills, setAllSkills] = useState<any[]>([]);
  const [allRoles, setAllRoles] = useState<any[]>([]);
  const [allLanguages, setAllLanguages] = useState<any[]>([]);
  const [skillSearch, setSkillSearch] = useState('');

  // Account & Basic Profile (ALL roles)
  const [displayName, setDisplayName] = useState('');
  const [headline, setHeadline] = useState('');
  const [summary, setSummary] = useState('');
  const [currentCityId, setCurrentCityId] = useState('');
  const [preferredLocale, setPreferredLocale] = useState<'en' | 'hi'>(locale);

  // Candidate structured details
  const [expMonths, setExpMonths] = useState('0');
  const [selectedSkillIds, setSelectedSkillIds] = useState<string[]>([]);
  const [selectedRoleIds, setSelectedRoleIds] = useState<string[]>([]);
  const [languages, setLanguages] = useState<LanguageItem[]>([]);
  const [experience, setExperience] = useState<ExperienceItem[]>([]);
  const [education, setEducation] = useState<EducationItem[]>([]);

  // Preferences & privacy
  const [startLocalityId, setStartLocalityId] = useState('');
  const [salaryFloorInr, setSalaryFloorInr] = useState('');
  const [workModes, setWorkModes] = useState<string[]>([]);
  const [shiftPrefs, setShiftPrefs] = useState<string[]>([]);
  const [discoverability, setDiscoverability] = useState<'PRIVATE' | 'OPT_IN_SEARCH'>('PRIVATE');
  const [outreachEnabled, setOutreachEnabled] = useState(false);
  const [exportJson, setExportJson] = useState<any>(null);

  const role = workspaceRole(me);
  const isCandidate = role === 'candidate';

  // Organization Profile Edit (for ORG_OWNER users)
  const ownerOrgs = useMemo(
    () => role === 'employer' ? (me?.organizations || []).filter((m) => m.roles.includes('ORG_OWNER')) : [],
    [me, role],
  );
  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [orgDisplayName, setOrgDisplayName] = useState('');
  const [orgWebsite, setOrgWebsite] = useState('');
  const [orgOverview, setOrgOverview] = useState('');
  const [orgOverviewHi, setOrgOverviewHi] = useState('');

  const allLocalities = useMemo(
    () =>
      cities.flatMap((c: any) =>
        (c.localities || []).map((l: any) => ({
          ...l,
          cityName: c.name,
        })),
      ),
    [cities],
  );

  const userId = me?.user?.id || null;
  const onProfileSavedRef = useRef(onProfileSaved);
  onProfileSavedRef.current = onProfileSaved;
  const loadedUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    setPreferredLocale(locale);
  }, [locale]);

  useEffect(() => {
    if (!userId) return;
    if (loadedUserIdRef.current === userId) return;

    let cancelled = false;
    setLoadingData(true);

    (async () => {
      try {
        const [profRes, cityRes, taxRes] = await Promise.all([
          apiFetch('/me/candidate-profile'),
          apiFetch('/taxonomy/cities').catch(() => ({ cities: [] })),
          apiFetch('/taxonomy/roles').catch(() => ({ roles: [], skills: [], languages: [] })),
        ]);

        if (cancelled) return;

        setCities(cityRes.cities || []);
        setAllSkills(taxRes.skills || []);
        setAllRoles(taxRes.roles || []);
        setAllLanguages(taxRes.languages || []);

        const p = profRes.profile || {};
        const pref = profRes.preferences || {};

        setDisplayName(p.display_name || '');
        setHeadline(p.headline || '');
        setSummary(p.summary || '');
        setCurrentCityId(p.current_city_id || '');

        setExpMonths(String(p.years_equivalent_months ?? 0));
        setSelectedSkillIds((profRes.skills || []).map((s: any) => s.skill_id));
        setSelectedRoleIds((profRes.desired_roles || []).map((r: any) => r.role_id));
        setLanguages(
          (profRes.languages || []).map((l: any) => ({
            code: l.language_code,
            proficiency: l.proficiency,
          })),
        );
        setExperience(
          (profRes.experience || []).map((e: any) => ({
            employer_text: e.employer_text || '',
            role_text: e.role_text || '',
            start_date: String(e.start_date || '').slice(0, 10),
            end_date: e.end_date ? String(e.end_date).slice(0, 10) : '',
            summary: e.summary || '',
          })),
        );
        setEducation(
          (profRes.education || []).map((ed: any) => ({
            level: ed.level || 'Graduate',
            institution: ed.institution || '',
            qualification: ed.qualification || '',
            completion_year: ed.completion_year ? String(ed.completion_year) : '',
          })),
        );

        setStartLocalityId(pref.start_locality_id || '');
        setSalaryFloorInr(pref.salary_floor_minor ? String(Math.round(Number(pref.salary_floor_minor) / 100)) : '');
        setWorkModes(pref.work_modes || []);
        setShiftPrefs(pref.shift_preferences || []);
        setDiscoverability(p.discoverability === 'OPT_IN_SEARCH' ? 'OPT_IN_SEARCH' : 'PRIVATE');
        setOutreachEnabled(Boolean(pref.outreach_enabled));

        loadedUserIdRef.current = userId;
        onProfileSavedRef.current?.(profRes);
      } catch (err: any) {
        if (!cancelled) {
          setFeedback({ type: 'error', text: err.message || 'Could not load profile details.' });
        }
      } finally {
        if (!cancelled) {
          setLoadingData(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [userId]);

  useEffect(() => {
    if (ownerOrgs.length > 0 && !selectedOrgId) {
      setSelectedOrgId(ownerOrgs[0].org_id);
    }
  }, [ownerOrgs, selectedOrgId]);

  useEffect(() => {
    if (!selectedOrgId) return;
    apiFetch(`/organizations/${selectedOrgId}`)
      .then((res) => {
        const org = res.organization || {};
        setOrgDisplayName(org.display_name || '');
        setOrgWebsite(org.website || '');
        setOrgOverview(org.overview || '');
        setOrgOverviewHi(org.overview_hi || '');
      })
      .catch(() => {});
  }, [selectedOrgId]);

  const showStatus = (type: 'success' | 'error', text: string) => {
    setFeedback({ type, text });
    announce(text);
  };

  // Universal account profile save (works for Admin, Employer, Agency, Candidate)
  const saveBasicAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) {
      showStatus('error', locale === 'hi' ? 'कृपया अपना नाम दर्ज करें।' : 'Please enter your display name.');
      return;
    }
    setSavingAccount(true);
    try {
      await apiFetch('/me', {
        method: 'PATCH',
        body: JSON.stringify({
          display_name: displayName.trim(),
          headline: headline.trim(),
          summary: summary.trim(),
          current_city_id: currentCityId || null,
          locale: preferredLocale,
        }),
      });
      if (preferredLocale !== locale) {
        await setLocale(preferredLocale);
      } else {
        await refreshMe();
      }
      if (onProfileSaved) onProfileSaved(await apiFetch('/me/candidate-profile'));
      showStatus(
        'success',
        locale === 'hi' ? 'आपकी प्रोफ़ाइल सफलतापूर्वक अपडेट हो गई!' : 'Your account profile has been updated!',
      );
    } catch (err: any) {
      showStatus('error', err.message || 'Failed to update profile.');
    } finally {
      setSavingAccount(false);
    }
  };

  // Save complete structured candidate details (Skills, Roles, Languages, Experience, Education, Preferences)
  const saveCandidateDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCandidate(true);
    try {
      const cleanExp = experience
        .filter((x) => x.employer_text.trim() && x.role_text.trim() && x.start_date)
        .map((x) => ({
          employer_text: x.employer_text.trim(),
          role_text: x.role_text.trim(),
          start_date: x.start_date,
          end_date: x.end_date || null,
          summary: x.summary.trim(),
        }));

      const cleanEdu = education
        .filter((x) => x.level.trim() && x.institution.trim() && x.qualification.trim())
        .map((x) => ({
          level: x.level.trim(),
          institution: x.institution.trim(),
          qualification: x.qualification.trim(),
          completion_year: x.completion_year ? Number(x.completion_year) : null,
        }));

      const cleanLangs = languages.filter((l) => l.code && l.proficiency);

      await apiFetch('/me', {
        method: 'PATCH',
        body: JSON.stringify({
          display_name: displayName.trim() || 'User',
          headline: headline.trim(),
          summary: summary.trim(),
          current_city_id: currentCityId || null,
          locale: preferredLocale,
        }),
      });

      const updatedProfile = await apiFetch('/me/candidate-profile', {
        method: 'PATCH',
        body: JSON.stringify({
          display_name: displayName.trim() || 'Candidate',
          headline: headline.trim(),
          summary: summary.trim(),
          years_equivalent_months: Math.max(0, Number(expMonths) || 0),
          current_city_id: currentCityId || null,
          discoverability,
          skill_ids: selectedSkillIds,
          desired_role_ids: selectedRoleIds,
          languages: cleanLangs,
          experience: cleanExp,
          education: cleanEdu,
        }),
      });

      await apiFetch('/me/preferences', {
        method: 'PATCH',
        body: JSON.stringify({
          start_locality_id: startLocalityId || null,
          salary_floor_minor: salaryFloorInr ? Math.round(Number(salaryFloorInr) * 100) : null,
          salary_period: salaryFloorInr ? 'MONTHLY' : null,
          work_modes: workModes,
          shift_preferences: shiftPrefs,
          outreach_enabled: outreachEnabled,
          locale: preferredLocale,
        }),
      });

      await refreshMe();
      const latest = await apiFetch('/me/candidate-profile');
      onProfileSaved?.(latest || updatedProfile);

      showStatus(
        'success',
        locale === 'hi'
          ? 'प्रोफ़ाइल, स्किल्स, अनुभव और शिक्षा सहेजे गए! अब आप प्रोफेशनल रिज़्यूमे बना सकते हैं।'
          : 'Full candidate details saved! You can now generate your Professional Resume.',
      );
    } catch (err: any) {
      showStatus('error', err.message || 'Could not save candidate details.');
    } finally {
      setSavingCandidate(false);
    }
  };

  // Organization Profile Save (ORG_OWNER)
  const saveOrganizationProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrgId) return;
    setSavingOrg(true);
    try {
      await apiFetch(`/organizations/${selectedOrgId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          display_name: orgDisplayName.trim(),
          website: orgWebsite.trim(),
          overview: orgOverview.trim(),
          overview_hi: orgOverviewHi.trim(),
        }),
      });
      await refreshMe();
      showStatus(
        'success',
        locale === 'hi' ? 'कंपनी / संस्था प्रोफ़ाइल अपडेट हो गई।' : 'Organization profile updated successfully.',
      );
    } catch (err: any) {
      showStatus('error', err.message || 'Could not update organization profile.');
    } finally {
      setSavingOrg(false);
    }
  };

  const requestExport = async () => {
    try {
      const data = await apiFetch('/me/export', { method: 'POST' });
      setExportJson(data);
      showStatus('success', 'Personal data export generated.');
    } catch (err: any) {
      showStatus('error', err.message || 'Export failed.');
    }
  };

  const toggleId = (list: string[], setList: (v: string[]) => void, id: string) => {
    setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const filteredSkills = useMemo(() => {
    const q = skillSearch.trim().toLowerCase();
    if (!q) return allSkills;
    return allSkills.filter(
      (s) =>
        String(s.label_en || '').toLowerCase().includes(q) ||
        String(s.label_hi || '').toLowerCase().includes(q),
    );
  }, [allSkills, skillSearch]);

  const completeness = useMemo(() => {
    let score = 0;
    if (displayName.trim()) score += 15;
    if (headline.trim()) score += 15;
    if (summary.trim()) score += 15;
    if (currentCityId) score += 10;
    if (selectedSkillIds.length > 0) score += 15;
    if (experience.some((e) => e.employer_text && e.role_text)) score += 15;
    if (education.some((e) => e.institution && e.qualification)) score += 10;
    if (languages.length > 0) score += 5;
    return Math.min(100, score);
  }, [displayName, headline, summary, currentCityId, selectedSkillIds, experience, education, languages]);

  if (loadingData) {
    return (
      <div className="card p-6 text-sm text-[var(--text-secondary)]">
        {locale === 'hi' ? 'प्रोफ़ाइल लोड हो रही है...' : 'Loading your profile editor...'}
      </div>
    );
  }

  const roleBadges = [
    me?.user?.platform_role && me.user.platform_role !== 'USER' ? me.user.platform_role : (role === 'employer' ? 'EMPLOYER' : 'CANDIDATE'),
    ...(me?.organizations || []).map((m) => `${m.display_name} (${(m.roles || []).join(', ')})`),
  ];

  return (
    <div className="space-y-6">
      {/* Header Banner with Role Info & Completeness */}
      <div className="card p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-bold flex items-center gap-2">
              <User className="w-5 h-5 text-[var(--primary)]" />
              {displayName || (locale === 'hi' ? 'मेरी प्रोफ़ाइल' : 'My Profile')}
            </h2>
            {roleBadges.map((b, i) => (
              <span key={i} className="chip-info text-xs font-semibold px-2.5 py-1 rounded-full">
                {b}
              </span>
            ))}
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            {me?.identities?.map((id: any) => `${id.type}: ${id.display_masked}`).join(' · ')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {isCandidate && <div className="min-w-[160px]">
            <div className="flex justify-between text-xs font-semibold mb-1">
              <span>{locale === 'hi' ? 'प्रोफ़ाइल पूर्णता' : 'Resume Readiness'}</span>
              <span className="tabular-nums text-[var(--primary)]">{completeness}%</span>
            </div>
            <div className="h-2 rounded-full bg-[var(--surface-alt)] overflow-hidden">
              <div
                className="h-full bg-[var(--primary)] transition-all"
                style={{ width: `${completeness}%` }}
              />
            </div>
          </div>}

          {isCandidate && onOpenResumeBuilder && (
            <button type="button" onClick={onOpenResumeBuilder} className="btn-primary text-sm">
              <Sparkles className="w-4 h-4" />
              {locale === 'hi' ? 'प्रोफेशनल रिज़्यूमे बनाएं' : 'Create Professional Resume'}
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`${feedback.type === 'success' ? 'chip-success' : 'chip-error'} rounded-[12px] p-3.5 text-sm font-medium flex items-center gap-2`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback.text}</span>
        </div>
      )}

      <nav className="profile-jump-links" aria-label={locale === 'hi' ? 'प्रोफ़ाइल फ़ॉर्म' : 'Profile forms'}>
        <a href="#profile-account">{locale === 'hi' ? 'व्यक्तिगत खाता' : 'Personal account'}</a>
        {ownerOrgs.length > 0 && <a href="#profile-organization">{locale === 'hi' ? 'संस्था प्रोफ़ाइल' : 'Company profile'}</a>}
        {isCandidate && <a href="#profile-career">{locale === 'hi' ? 'करियर विवरण' : 'Career details'}</a>}
      </nav>

      <form id="profile-account" onSubmit={saveBasicAccount} className="card profile-form space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-lg font-bold">
              {locale === 'hi' ? 'व्यक्तिगत खाता' : 'Personal account'}
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              {locale === 'hi'
                ? 'कैंडिडेट, एम्प्लॉयर, एजेंसी और एडमिन — हर कोई अपना नाम, हेडलाइन, शहर और भाषा यहाँ से बदल सकता है।'
                : 'Available for Candidates, Employers, Agencies, and Admins to edit personal identity, headline, bio, city, and language.'}
            </p>
          </div>
          <button type="submit" disabled={savingAccount} className="btn-primary text-sm">
            <Save className="w-4 h-4" />
            {savingAccount
              ? locale === 'hi'
                ? 'सहेजा जा रहा है...'
                : 'Saving...'
              : locale === 'hi'
                ? 'खाता प्रोफ़ाइल सहेजें'
                : 'Save profile'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-semibold mb-1">
              {locale === 'hi' ? 'पूरा नाम (Display Name) *' : 'Full / Display Name *'}
            </label>
            <input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g., Rahul Sharma"
              className="input-field"
              required
            />
          </div>
          <div>
            <label className="block text-sm font-semibold mb-1">
              {locale === 'hi' ? 'प्रोफेशनल हेडलाइन / पद' : 'Professional Headline / Role'}
            </label>
            <input
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              placeholder="e.g., Senior Customer Support Executive | CRM & Hindi/English"
              className="input-field"
            />
          </div>
          <div>
            <label className="block text-sm font-semibold mb-1">
              {locale === 'hi' ? 'वर्तमान शहर' : 'Current City'}
            </label>
            <select
              value={currentCityId}
              onChange={(e) => setCurrentCityId(e.target.value)}
              className="input-field"
            >
              <option value="">{locale === 'hi' ? 'शहर चुनें' : 'Select city'}</option>
              {cities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.name_hi ? `(${c.name_hi})` : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-semibold mb-1">
              {locale === 'hi' ? 'पसंदीदा भाषा (App Language)' : 'Preferred App Language'}
            </label>
            <select
              value={preferredLocale}
              onChange={(e) => setPreferredLocale(e.target.value as 'en' | 'hi')}
              className="input-field"
            >
              <option value="en">English</option>
              <option value="hi">हिंदी (Hindi)</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-sm font-semibold mb-1">
            {locale === 'hi' ? 'प्रोफेशनल सारांश / परिचय (Resume Summary)' : 'Professional Summary / Bio'}
          </label>
          <textarea
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            rows={3}
            placeholder="Write 2-3 lines about your background, strengths, and career focus..."
            className="input-field min-h-[84px]"
          />
        </div>
      </form>

      {/* SECTION 2: ORGANIZATION PROFILE (For Employers / Agencies with ORG_OWNER) */}
      {ownerOrgs.length > 0 && (
        <form id="profile-organization" onSubmit={saveOrganizationProfile} className="card profile-form space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-lg font-bold flex items-center gap-2">
                <Building2 className="w-5 h-5 text-[var(--primary)]" />
                {locale === 'hi' ? 'कंपनी प्रोफ़ाइल' : 'Company profile'}
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Updates your public company brand page shown to candidates.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {selectedOrgId && (
                <Link
                  href={`/employer?tab=brand&orgId=${selectedOrgId}`}
                  className="btn-secondary text-sm"
                >
                  <Palette className="w-4 h-4" aria-hidden="true" />
                  {locale === 'hi' ? 'ब्रांड स्टूडियो खोलें' : 'Open Brand Studio'}
                </Link>
              )}
              <button type="submit" disabled={savingOrg} className="btn-primary text-sm">
                <Save className="w-4 h-4" />
                {savingOrg ? 'Saving...' : 'Save company profile'}
              </button>
            </div>
          </div>

          {ownerOrgs.length > 1 && (
            <div>
              <label className="block text-sm font-semibold mb-1">Select Organization</label>
              <select
                value={selectedOrgId}
                onChange={(e) => setSelectedOrgId(e.target.value)}
                className="input-field"
              >
                {ownerOrgs.map((o) => (
                  <option key={o.org_id} value={o.org_id}>
                    {o.display_name} ({o.org_type})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-semibold mb-1">Company Display Name</label>
              <input
                value={orgDisplayName}
                onChange={(e) => setOrgDisplayName(e.target.value)}
                className="input-field"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-semibold mb-1">Company Website</label>
              <input
                value={orgWebsite}
                onChange={(e) => setOrgWebsite(e.target.value)}
                placeholder="https://company.in"
                className="input-field"
              />
            </div>
            <div>
              <label className="block text-sm font-semibold mb-1">Company Overview (English)</label>
              <textarea
                value={orgOverview}
                onChange={(e) => setOrgOverview(e.target.value)}
                rows={3}
                className="input-field min-h-[80px]"
              />
            </div>
            <div>
              <label className="block text-sm font-semibold mb-1">कंपनी विवरण (हिंदी)</label>
              <textarea
                value={orgOverviewHi}
                onChange={(e) => setOrgOverviewHi(e.target.value)}
                rows={3}
                className="input-field min-h-[80px]"
              />
            </div>
          </div>
        </form>
      )}

      {/* SECTION 3: FULL CANDIDATE CAREER DETAILS FOR PROFESSIONAL RESUME */}
      {isCandidate && <form id="profile-career" onSubmit={saveCandidateDetails} className="card profile-form space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-decorative)] pb-4">
          <div>
            <h3 className="text-lg font-bold flex items-center gap-2">
              <Briefcase className="w-5 h-5 text-[var(--primary)]" />
              {locale === 'hi'
                ? 'कैंडिडेट करियर विवरण (रिज़्यूमे और जॉब मैचिंग के लिए)'
                : 'Career details'}
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              {locale === 'hi'
                ? 'यहाँ भरी गई स्किल्स, अनुभव, शिक्षा और भाषाएं सीधे आपके प्रोफेशनल रिज़्यूमे में जुड़ जाएंगी।'
                : 'Skills, work experience, education, languages, and preferences entered here auto-populate your Professional Resume.'}
            </p>
          </div>
          <button type="submit" disabled={savingCandidate} className="btn-primary text-sm">
            <Save className="w-4 h-4" />
            {savingCandidate
              ? locale === 'hi'
                ? 'सहेजा जा रहा है...'
                : 'Saving...'
              : locale === 'hi'
                ? 'सभी कैंडिडेट विवरण सहेजें'
                : 'Save All Candidate Details'}
          </button>
        </div>

        {/* Experience months, salary floor, commute locality */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-sm font-semibold mb-1">
              {locale === 'hi' ? 'कुल अनुभव (महीनों में)' : 'Total Experience (in months)'}
            </label>
            <input
              type="number"
              min={0}
              max={600}
              value={expMonths}
              onChange={(e) => setExpMonths(e.target.value)}
              className="input-field tabular-nums"
            />
            <span className="text-xs text-[var(--text-secondary)]">
              {Number(expMonths) >= 12
                ? `${(Number(expMonths) / 12).toFixed(1)} years`
                : Number(expMonths) > 0
                  ? `${expMonths} months`
                  : 'Fresher'}
            </span>
          </div>

          <div>
            <label className="block text-sm font-semibold mb-1">
              {locale === 'hi' ? 'न्यूनतम मासिक वेतन अपेक्षा (₹)' : 'Expected Monthly Salary Floor (₹)'}
            </label>
            <input
              type="number"
              min={0}
              step={500}
              value={salaryFloorInr}
              onChange={(e) => setSalaryFloorInr(e.target.value)}
              placeholder="e.g., 22000"
              className="input-field tabular-nums"
            />
          </div>

          <div>
            <label className="block text-sm font-semibold mb-1">
              {locale === 'hi' ? 'प्रारंभिक लोकेलिटी (कम्यूट अनुमान हेतु, निजी)' : 'Starting Locality (Private Commute Est.)'}
            </label>
            <select
              value={startLocalityId}
              onChange={(e) => setStartLocalityId(e.target.value)}
              className="input-field"
            >
              <option value="">Not selected</option>
              {allLocalities.map((l: any) => (
                <option key={l.id} value={l.id}>
                  {l.name}, {l.cityName}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Work modes & shifts */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <div className="text-sm font-semibold mb-2">Preferred Work Modes</div>
            <div className="flex flex-wrap gap-2">
              {WORK_MODES.map((m) => {
                const active = workModes.includes(m);
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => toggleId(workModes, setWorkModes, m)}
                    className={active ? 'btn-primary text-xs px-3 min-h-[38px]' : 'btn-secondary text-xs px-3 min-h-[38px]'}
                  >
                    {m.replace('_', ' ')}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="text-sm font-semibold mb-2">Preferred Shifts</div>
            <div className="flex flex-wrap gap-2">
              {SHIFTS.map((s) => {
                const active = shiftPrefs.includes(s);
                return (
                  <button
                    key={s}
                    type="button"
                    onClick={() => toggleId(shiftPrefs, setShiftPrefs, s)}
                    className={active ? 'btn-primary text-xs px-3 min-h-[38px]' : 'btn-secondary text-xs px-3 min-h-[38px]'}
                  >
                    {s}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Skills selector */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-sm font-bold">
              {locale === 'hi' ? 'कौशल (Skills)' : 'Core Skills'} ({selectedSkillIds.length} selected)
            </label>
            <input
              value={skillSearch}
              onChange={(e) => setSkillSearch(e.target.value)}
              placeholder="Filter skills..."
              className="input-field max-w-[240px] min-h-[38px] text-xs"
            />
          </div>
          <div className="flex flex-wrap gap-2 max-h-44 overflow-auto p-3 rounded-[12px] bg-[var(--surface-alt)]">
            {filteredSkills.map((s) => {
              const active = selectedSkillIds.includes(s.id);
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => toggleId(selectedSkillIds, setSelectedSkillIds, s.id)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                    active
                      ? 'bg-[var(--primary)] text-[var(--on-primary)] border-transparent'
                      : 'bg-[var(--surface)] text-[var(--text-strong)] border-[var(--border-decorative)] hover:border-[var(--primary)]'
                  }`}
                >
                  {active ? '✓ ' : '+ '}
                  {locale === 'hi' && s.label_hi ? `${s.label_en} (${s.label_hi})` : s.label_en}
                </button>
              );
            })}
          </div>
        </div>

        {/* Desired Roles */}
        <div className="space-y-2">
          <label className="text-sm font-bold block">
            {locale === 'hi' ? 'वांछित जॉब रोल्स (Target Roles)' : 'Desired Job Roles'} ({selectedRoleIds.length} selected)
          </label>
          <div className="flex flex-wrap gap-2 max-h-36 overflow-auto p-3 rounded-[12px] bg-[var(--surface-alt)]">
            {allRoles.map((r) => {
              const active = selectedRoleIds.includes(r.id);
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => toggleId(selectedRoleIds, setSelectedRoleIds, r.id)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                    active
                      ? 'bg-[var(--primary)] text-[var(--on-primary)] border-transparent'
                      : 'bg-[var(--surface)] text-[var(--text-strong)] border-[var(--border-decorative)] hover:border-[var(--primary)]'
                  }`}
                >
                  {active ? '✓ ' : '+ '}
                  {r.label_en}
                </button>
              );
            })}
          </div>
        </div>

        {/* Work Experience CRUD */}
        <div className="space-y-3 pt-2 border-t border-[var(--border-decorative)]">
          <div className="flex items-center justify-between">
            <h4 className="font-bold text-base flex items-center gap-2">
              <Briefcase className="w-4 h-4 text-[var(--primary)]" />
              {locale === 'hi' ? 'कार्य अनुभव (Work Experience)' : 'Work Experience'}
            </h4>
            <button
              type="button"
              onClick={() =>
                setExperience([
                  ...experience,
                  { employer_text: '', role_text: '', start_date: '2024-01-01', end_date: '', summary: '' },
                ])
              }
              className="btn-secondary text-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Experience
            </button>
          </div>

          {experience.length === 0 && (
            <p className="text-xs text-[var(--text-secondary)]">
              No work experience added yet. Freshers can skip or add internships/part-time roles.
            </p>
          )}

          {experience.map((exp, idx) => (
            <div key={idx} className="p-4 rounded-[12px] bg-[var(--surface-alt)] space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase text-[var(--primary)]">Experience #{idx + 1}</span>
                <button
                  type="button"
                  onClick={() => setExperience(experience.filter((_, i) => i !== idx))}
                  className="text-xs font-semibold text-[var(--error-text)] inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <input
                  value={exp.role_text}
                  onChange={(e) => {
                    const next = [...experience];
                    next[idx] = { ...exp, role_text: e.target.value };
                    setExperience(next);
                  }}
                  placeholder="Job Role / Designation *"
                  className="input-field"
                />
                <input
                  value={exp.employer_text}
                  onChange={(e) => {
                    const next = [...experience];
                    next[idx] = { ...exp, employer_text: e.target.value };
                    setExperience(next);
                  }}
                  placeholder="Company / Employer Name *"
                  className="input-field"
                />
                <div>
                  <label className="block text-xs font-semibold mb-1">Start Date *</label>
                  <input
                    type="date"
                    value={exp.start_date}
                    onChange={(e) => {
                      const next = [...experience];
                      next[idx] = { ...exp, start_date: e.target.value };
                      setExperience(next);
                    }}
                    className="input-field"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">End Date (leave blank if Present)</label>
                  <input
                    type="date"
                    value={exp.end_date}
                    onChange={(e) => {
                      const next = [...experience];
                      next[idx] = { ...exp, end_date: e.target.value };
                      setExperience(next);
                    }}
                    className="input-field"
                  />
                </div>
              </div>
              <textarea
                value={exp.summary}
                onChange={(e) => {
                  const next = [...experience];
                  next[idx] = { ...exp, summary: e.target.value };
                  setExperience(next);
                }}
                placeholder="Key responsibilities & measurable achievements (e.g., Handled 60+ daily customer calls with 95% CSAT)..."
                rows={2}
                className="input-field min-h-[68px]"
              />
            </div>
          ))}
        </div>

        {/* Education CRUD */}
        <div className="space-y-3 pt-2 border-t border-[var(--border-decorative)]">
          <div className="flex items-center justify-between">
            <h4 className="font-bold text-base flex items-center gap-2">
              <GraduationCap className="w-4 h-4 text-[var(--primary)]" />
              {locale === 'hi' ? 'शिक्षा (Education)' : 'Education'}
            </h4>
            <button
              type="button"
              onClick={() =>
                setEducation([
                  ...education,
                  { level: 'Graduate', institution: '', qualification: '', completion_year: '2024' },
                ])
              }
              className="btn-secondary text-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Education
            </button>
          </div>

          {education.length === 0 && (
            <p className="text-xs text-[var(--text-secondary)]">
              Add your highest qualification (10th, 12th, ITI/Diploma, Graduate, Postgraduate, etc.).
            </p>
          )}

          {education.map((ed, idx) => (
            <div key={idx} className="p-4 rounded-[12px] bg-[var(--surface-alt)] space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase text-[var(--primary)]">Education #{idx + 1}</span>
                <button
                  type="button"
                  onClick={() => setEducation(education.filter((_, i) => i !== idx))}
                  className="text-xs font-semibold text-[var(--error-text)] inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <select
                  value={ed.level}
                  onChange={(e) => {
                    const next = [...education];
                    next[idx] = { ...ed, level: e.target.value };
                    setEducation(next);
                  }}
                  className="input-field"
                >
                  {EDU_LEVELS.map((lv) => (
                    <option key={lv} value={lv}>
                      {lv}
                    </option>
                  ))}
                </select>
                <input
                  value={ed.qualification}
                  onChange={(e) => {
                    const next = [...education];
                    next[idx] = { ...ed, qualification: e.target.value };
                    setEducation(next);
                  }}
                  placeholder="Degree / Course (e.g., B.Com, ITI Electrician) *"
                  className="input-field"
                />
                <input
                  value={ed.institution}
                  onChange={(e) => {
                    const next = [...education];
                    next[idx] = { ...ed, institution: e.target.value };
                    setEducation(next);
                  }}
                  placeholder="School / College / University *"
                  className="input-field"
                />
                <input
                  type="number"
                  min={1950}
                  max={2100}
                  value={ed.completion_year}
                  onChange={(e) => {
                    const next = [...education];
                    next[idx] = { ...ed, completion_year: e.target.value };
                    setEducation(next);
                  }}
                  placeholder="Year (e.g., 2023)"
                  className="input-field tabular-nums"
                />
              </div>
            </div>
          ))}
        </div>

        {/* Languages CRUD */}
        <div className="space-y-3 pt-2 border-t border-[var(--border-decorative)]">
          <div className="flex items-center justify-between">
            <h4 className="font-bold text-base flex items-center gap-2">
              <Languages className="w-4 h-4 text-[var(--primary)]" />
              {locale === 'hi' ? 'भाषाएँ (Languages Known)' : 'Languages Known'}
            </h4>
            <button
              type="button"
              onClick={() => {
                const unused = allLanguages.find((l) => !languages.some((x) => x.code === l.code));
                if (!unused) return;
                setLanguages([...languages, { code: unused.code, proficiency: 'CONVERSATIONAL' }]);
              }}
              className="btn-secondary text-xs"
              disabled={allLanguages.length === 0 || languages.length >= allLanguages.length}
            >
              <Plus className="w-3.5 h-3.5" />
              Add Language
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {languages.map((lang, idx) => (
              <div key={idx} className="p-3 rounded-[12px] bg-[var(--surface-alt)] flex items-center gap-2">
                <select
                  value={lang.code}
                  onChange={(e) => {
                    const next = [...languages];
                    next[idx] = { ...lang, code: e.target.value };
                    setLanguages(next);
                  }}
                  className="input-field"
                >
                  {allLanguages.map((al) => (
                    <option key={al.code} value={al.code}>
                      {al.label} ({al.label_hi})
                    </option>
                  ))}
                </select>
                <select
                  value={lang.proficiency}
                  onChange={(e) => {
                    const next = [...languages];
                    next[idx] = { ...lang, proficiency: e.target.value as LanguageItem['proficiency'] };
                    setLanguages(next);
                  }}
                  className="input-field"
                >
                  <option value="BASIC">Basic</option>
                  <option value="CONVERSATIONAL">Conversational</option>
                  <option value="FLUENT">Fluent</option>
                  <option value="NATIVE">Native</option>
                </select>
                <button
                  type="button"
                  onClick={() => setLanguages(languages.filter((_, i) => i !== idx))}
                  className="btn-secondary px-2.5 text-[var(--error-text)]"
                  aria-label="Remove language"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Privacy & Discoverability */}
        <div className="space-y-3 pt-2 border-t border-[var(--border-decorative)]">
          <h4 className="font-bold text-base flex items-center gap-2">
            <Shield className="w-4 h-4 text-[var(--primary)]" />
            {locale === 'hi' ? 'गोपनीयता और डेटा अधिकार' : 'Privacy, Discoverability & Data Rights'}
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
            <div>
              <label className="block text-sm font-semibold mb-1">Talent Search Discoverability</label>
              <select
                value={discoverability}
                onChange={(e) => setDiscoverability(e.target.value as 'PRIVATE' | 'OPT_IN_SEARCH')}
                className="input-field"
              >
                <option value="PRIVATE">Private (hidden from recruiter search)</option>
                <option value="OPT_IN_SEARCH">Opt-in (verified employers may send invites; contact stays hidden)</option>
              </select>
            </div>
            <label className="flex items-center gap-2 min-h-[44px] text-sm cursor-pointer pt-5">
              <input
                type="checkbox"
                checked={outreachEnabled}
                onChange={(e) => setOutreachEnabled(e.target.checked)}
                className="w-5 h-5"
              />
              <span>Allow verified employers to send sourcing invitations</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button type="button" onClick={requestExport} className="btn-secondary text-xs">
              <Download className="w-3.5 h-3.5" />
              Export My Data (JSON)
            </button>
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={savingCandidate} className="btn-primary">
                <Save className="w-4 h-4" />
                {savingCandidate ? 'Saving...' : 'Save Complete Profile'}
              </button>
              {isCandidate && onOpenResumeBuilder && (
                <button type="button" onClick={onOpenResumeBuilder} className="btn-secondary">
                  <Sparkles className="w-4 h-4 text-[var(--primary)]" />
                  Build Professional Resume →
                </button>
              )}
            </div>
          </div>

          {exportJson && (
            <pre className="text-xs bg-[var(--surface-alt)] p-3 rounded max-h-40 overflow-auto">
              {JSON.stringify(exportJson, null, 2)}
            </pre>
          )}
        </div>
      </form>}
    </div>
  );
}


