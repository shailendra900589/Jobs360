'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Printer,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useApp } from '@/lib/auth-context';
import { apiFetch } from '@/lib/api';
import type { ProfileSnapshot } from './UniversalProfileEditor';

type TemplateKey = 'MODERN_EMERALD' | 'EXECUTIVE_CLASSIC' | 'ATS_COMPACT';

interface Props {
  snapshot?: ProfileSnapshot | null;
  onResumesUpdated?: () => void;
}

export function ProfessionalResumeBuilder({ snapshot, onResumesUpdated }: Props) {
  const { me, locale, announce } = useApp();

  const [profileData, setProfileData] = useState<ProfileSnapshot | null>(snapshot || null);
  const [template, setTemplate] = useState<TemplateKey>('MODERN_EMERALD');
  const [resumeLabel, setResumeLabel] = useState('');
  const [careerObjective, setCareerObjective] = useState('');
  const [phoneDisplay, setPhoneDisplay] = useState('');
  const [emailDisplay, setEmailDisplay] = useState('');

  // Active previewed structured resume (either live from profile or loaded saved resume)
  const [previewDoc, setPreviewDoc] = useState<any>(null);
  const [atsText, setAtsText] = useState('');
  const [generating, setGenerating] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Manual paste/upload fallback + Demo parser
  const [manualLabel, setManualLabel] = useState('');
  const [manualText, setManualText] = useState('');
  const [parsedSuggestion, setParsedSuggestion] = useState<{ resumeId: string; data: any } | null>(null);

  const loadSnapshot = useCallback(async () => {
    try {
      const data = await apiFetch('/me/candidate-profile');
      setProfileData(data);
    } catch {
      // handled gracefully
    }
  }, []);

  useEffect(() => {
    if (snapshot) {
      setProfileData(snapshot);
    } else {
      loadSnapshot();
    }
  }, [snapshot, loadSnapshot]);

  // Build live structured preview directly from candidate details whenever profile changes
  const buildLiveDoc = useCallback(() => {
    const p = profileData?.profile || {};
    const pref = profileData?.preferences || {};
    const name = String(p.display_name || me?.candidate_profile?.display_name || 'Your Name');
    const headline = String(p.headline || 'Job Seeker');
    const location = [pref.start_locality_name, p.city_name].filter(Boolean).join(', ') || 'India';
    const months = Number(p.years_equivalent_months || 0);
    const expLabel =
      months >= 12
        ? `${(months / 12).toFixed(months % 12 === 0 ? 0 : 1)} years`
        : months > 0
          ? `${months} months`
          : 'Fresher / Entry Level';

    const defaultPhone = me?.identities?.find((i: any) => i.type === 'PHONE')?.display_masked || '';
    const defaultEmail =
      me?.identities?.find((i: any) => i.type === 'EMAIL' || i.type === 'SSO')?.display_masked || '';

    const skills = (profileData?.skills || []).map((s: any) => s.label_en).filter(Boolean);
    const desiredRoles = (profileData?.desired_roles || []).map((r: any) => r.label_en).filter(Boolean);
    const languages = (profileData?.languages || [])
      .map((l: any) => `${l.label} (${l.proficiency})`)
      .filter(Boolean);
    const experience = (profileData?.experience || []).map((e: any) => ({
      employer: e.employer_text,
      role: e.role_text,
      start_date: String(e.start_date || '').slice(0, 10),
      end_date: e.end_date ? String(e.end_date).slice(0, 10) : 'Present',
      summary: e.summary || '',
    }));
    const education = (profileData?.education || []).map((ed: any) => ({
      level: ed.level,
      institution: ed.institution,
      qualification: ed.qualification,
      completion_year: ed.completion_year,
    }));

    return {
      template,
      generated_at: new Date().toISOString(),
      candidate: {
        display_name: name,
        headline,
        location,
        experience_label: expLabel,
        summary:
          careerObjective.trim() ||
          p.summary ||
          `Motivated professional (${expLabel}) seeking ${desiredRoles.length ? desiredRoles.join(', ') : 'career growth opportunities'} in ${location}.`,
      },
      contact: {
        phone: phoneDisplay.trim() || defaultPhone,
        email: emailDisplay.trim() || defaultEmail,
      },
      skills,
      desired_roles: desiredRoles,
      languages,
      experience,
      education,
      preferences: {
        work_modes: pref.work_modes || [],
        shift_preferences: pref.shift_preferences || [],
        salary_floor_minor: pref.salary_floor_minor ?? null,
      },
    };
  }, [profileData, me, template, careerObjective, phoneDisplay, emailDisplay]);

  const activeDoc = previewDoc || buildLiveDoc();

  const handleGenerateProfessional = async () => {
    setGenerating(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/me/resumes/generate-professional', {
        method: 'POST',
        body: JSON.stringify({
          label: resumeLabel.trim() || undefined,
          template,
          career_objective: careerObjective.trim() || undefined,
          phone_display: phoneDisplay.trim() || undefined,
          email_display: emailDisplay.trim() || undefined,
        }),
      });
      setPreviewDoc(res.structured_resume);
      setAtsText(res.ats_text || '');
      await loadSnapshot();
      onResumesUpdated?.();
      const msg =
        locale === 'hi'
          ? 'प्रोफेशनल रिज़्यूमे सफलतापूर्वक बन गया और सहेजा गया! अब आप इसे जॉब आवेदन में इस्तेमाल या PDF प्रिंट कर सकते हैं।'
          : 'Professional Resume generated & saved! You can now attach it to job applications or Print/Save as PDF.';
      setFeedback({ type: 'success', text: msg });
      announce(msg);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message || 'Could not generate professional resume.' });
    } finally {
      setGenerating(false);
    }
  };

  const handlePreviewSaved = async (resumeId: string) => {
    try {
      const res = await apiFetch(`/me/resumes/${resumeId}/preview`);
      if (res.structured_resume) {
        setPreviewDoc(res.structured_resume);
        if (res.structured_resume.template) {
          setTemplate(res.structured_resume.template);
        }
      }
      setAtsText(res.ats_text || '');
      setFeedback({ type: 'success', text: `Loaded saved resume: ${res.resume?.label}` });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message || 'Could not load resume preview.' });
    }
  };

  const handleDownloadTxt = () => {
    const doc = activeDoc;
    const text =
      atsText ||
      [
        doc.candidate.display_name.toUpperCase(),
        doc.candidate.headline,
        [doc.candidate.location, doc.contact.phone, doc.contact.email].filter(Boolean).join(' | '),
        '',
        'PROFESSIONAL SUMMARY',
        doc.candidate.summary,
        '',
        doc.skills.length ? `CORE SKILLS\n${doc.skills.join(' • ')}\n` : '',
        doc.experience.length
          ? `WORK EXPERIENCE\n${doc.experience
              .map(
                (e: any) =>
                  `${e.role} — ${e.employer} (${e.start_date} to ${e.end_date})${e.summary ? `\n  • ${e.summary}` : ''}`,
              )
              .join('\n')}\n`
          : '',
        doc.education.length
          ? `EDUCATION\n${doc.education
              .map(
                (ed: any) =>
                  `${ed.qualification} (${ed.level}) — ${ed.institution}${ed.completion_year ? ` (${ed.completion_year})` : ''}`,
              )
              .join('\n')}\n`
          : '',
        doc.languages.length ? `LANGUAGES\n${doc.languages.join(' • ')}\n` : '',
      ]
        .filter(Boolean)
        .join('\n');

    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${doc.candidate.display_name.replace(/\s+/g, '_')}_Professional_Resume.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePrintPdf = () => {
    window.print();
  };

  const addManualResume = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualLabel.trim()) return;
    try {
      await apiFetch('/me/resumes', {
        method: 'POST',
        body: JSON.stringify({
          label: manualLabel.trim(),
          raw_text: manualText,
          source_type: 'UPLOADED',
        }),
      });
      setManualLabel('');
      setManualText('');
      await loadSnapshot();
      onResumesUpdated?.();
      setFeedback({ type: 'success', text: 'Private text resume saved.' });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message || 'Could not save resume.' });
    }
  };

  const runDemoParser = async (resumeId: string) => {
    try {
      const data = await apiFetch(`/me/resumes/${resumeId}/parse-demo`, { method: 'POST' });
      setParsedSuggestion({ resumeId, data });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message || 'Parser failed.' });
    }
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
    await loadSnapshot();
    onResumesUpdated?.();
    setFeedback({ type: 'success', text: 'Parsed suggestions applied to your profile.' });
  };

  const activeTemplate: TemplateKey = (previewDoc?.template as TemplateKey) || template;

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          role="status"
          className={`no-print ${feedback.type === 'success' ? 'chip-success' : 'chip-error'} rounded-[12px] p-3.5 text-sm font-medium flex items-center gap-2`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="resume-workbench">
        {/* LEFT CONTROLS */}
        <div className="min-w-0 space-y-5 no-print">
          <div className="card p-6 space-y-4">
            <h2 className="text-xl font-bold flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-[var(--primary)]" />
              {locale === 'hi' ? 'प्रोफेशनल रिज़्यूमे बिल्डर' : 'Professional Resume Studio'}
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              {locale === 'hi'
                ? 'आपकी प्रोफ़ाइल के सभी विवरण (स्किल्स, अनुभव, शिक्षा, भाषाएँ) से तुरंत ATS-रेडी प्रोफेशनल रिज़्यूमे तैयार करें।'
                : 'Instantly builds an ATS-friendly Professional Resume from your saved profile details — ready for one-click job applications and PDF printing.'}
            </p>

            {/* Template Picker */}
            <div>
              <p id="resume-template-label" className="block text-sm font-semibold mb-2">Resume template</p>
              <div className="resume-template-picker" role="group" aria-labelledby="resume-template-label">
                {(
                  [
                    { id: 'MODERN_EMERALD', label: 'Modern Emerald' },
                    { id: 'EXECUTIVE_CLASSIC', label: 'Executive Classic' },
                    { id: 'ATS_COMPACT', label: 'ATS Compact' },
                  ] as const
                ).map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    aria-pressed={activeTemplate === tpl.id}
                    onClick={() => {
                      setTemplate(tpl.id);
                      setPreviewDoc(null);
                    }}
                    className={`p-2.5 rounded-[10px] text-xs font-semibold border text-center transition-colors ${
                      activeTemplate === tpl.id
                        ? 'bg-[var(--primary)] text-[var(--on-primary)] border-transparent'
                        : 'bg-[var(--surface-alt)] text-[var(--text-strong)] border-[var(--border-decorative)]'
                    }`}
                  >
                    <span className="resume-template-sample" data-template={tpl.id} aria-hidden="true"><i /><i /><i /></span>
                    {tpl.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold mb-1">Resume Title / Label</label>
              <input
                value={resumeLabel}
                onChange={(e) => setResumeLabel(e.target.value)}
                placeholder={`Professional Resume — ${activeDoc.candidate.display_name}`}
                className="input-field"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Phone on Resume (optional override)</label>
                <input
                  value={phoneDisplay}
                  onChange={(e) => {
                    setPhoneDisplay(e.target.value);
                    setPreviewDoc(null);
                  }}
                  placeholder={activeDoc.contact.phone || '+91 98XXXXXX10'}
                  className="input-field text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Email on Resume (optional override)</label>
                <input
                  value={emailDisplay}
                  onChange={(e) => {
                    setEmailDisplay(e.target.value);
                    setPreviewDoc(null);
                  }}
                  placeholder={activeDoc.contact.email || 'name@example.com'}
                  className="input-field text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Custom Career Objective (optional)</label>
              <textarea
                value={careerObjective}
                onChange={(e) => {
                  setCareerObjective(e.target.value);
                  setPreviewDoc(null);
                }}
                rows={2}
                placeholder="Uses your profile summary by default. Customize here for a specific role..."
                className="input-field min-h-[68px] text-sm"
              />
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={handleGenerateProfessional}
                disabled={generating}
                className="btn-primary flex-1"
              >
                <Sparkles className="w-4 h-4" />
                {generating
                  ? 'Generating...'
                  : locale === 'hi'
                    ? 'प्रोफेशनल रिज़्यूमे जनरेट व सेव करें'
                    : 'Generate & Save Resume'}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={handlePrintPdf} className="btn-secondary text-xs">
                <Printer className="w-4 h-4" />
                Print / Save PDF
              </button>
              <button type="button" onClick={handleDownloadTxt} className="btn-secondary text-xs">
                <Download className="w-4 h-4" />
                Download ATS (.txt)
              </button>
            </div>
          </div>

          {/* SAVED RESUMES LIST */}
          <div className="card p-5 space-y-3">
            <h3 className="font-bold flex items-center gap-2">
              <FileText className="w-4 h-4 text-[var(--primary)]" />
              Saved Resumes ({(profileData?.resumes || []).length})
            </h3>
            {(profileData?.resumes || []).length === 0 && (
              <p className="text-xs text-[var(--text-secondary)]">
                No resumes saved yet. Click &ldquo;Generate &amp; Save Resume&rdquo; above to create your first professional resume!
              </p>
            )}
            {(profileData?.resumes || []).map((r: any) => (
              <div
                key={r.id}
                className="p-3 rounded-[10px] bg-[var(--surface-alt)] flex flex-wrap items-center justify-between gap-2 text-sm"
              >
                <div className="min-w-0">
                  <div className="font-bold truncate">{r.label}</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {r.source_type === 'BUILDER' ? 'Professional Builder' : 'Uploaded'} · Scan: {r.scan_status} · v
                    {r.version}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handlePreviewSaved(r.id)}
                    className="btn-secondary text-xs px-2.5 min-h-[36px]"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => runDemoParser(r.id)}
                    className="btn-secondary text-xs px-2.5 min-h-[36px]"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Parse
                  </button>
                </div>
              </div>
            ))}

            {parsedSuggestion && (
              <div className="chip-highlight rounded-[12px] p-4 space-y-2 text-sm">
                <div className="font-bold">Review parsed resume details</div>
                <div>Headline: {parsedSuggestion.data.suggested_headline}</div>
                <div>Experience: {parsedSuggestion.data.suggested_experience_months} months</div>
                <div>
                  Skills:{' '}
                  {(parsedSuggestion.data.suggested_skills || []).map((s: any) => s.label_en).join(', ') || 'None'}
                </div>
                <div className="flex gap-2 pt-1">
                  <button type="button" onClick={confirmParsed} className="btn-primary text-xs">
                    Confirm &amp; Apply
                  </button>
                  <button
                    type="button"
                    onClick={() => setParsedSuggestion(null)}
                    className="btn-secondary text-xs"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* QUICK MANUAL TEXT RESUME UPLOAD */}
          <form onSubmit={addManualResume} className="card p-5 space-y-3">
            <h3 className="font-bold text-sm flex items-center gap-2">
              <Upload className="w-4 h-4 text-[var(--primary)]" />
              Or Paste Existing Resume Text
            </h3>
            <input
              value={manualLabel}
              onChange={(e) => setManualLabel(e.target.value)}
              placeholder="Label (e.g., Retail Manager CV 2026)"
              className="input-field text-sm"
            />
            <textarea
              value={manualText}
              onChange={(e) => setManualText(e.target.value)}
              placeholder="Paste resume text..."
              rows={3}
              className="input-field min-h-[75px] text-sm"
            />
            <button type="submit" className="btn-secondary text-xs">
              Save Uploaded Resume
            </button>
          </form>
        </div>

        {/* RIGHT LIVE A4 PROFESSIONAL RESUME PREVIEW SHEET */}
        <div className="min-w-0">
          <div className="no-print flex items-center justify-between mb-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
              Live A4 Print-Ready Preview · {activeTemplate.replace('_', ' ')}
            </span>
            {previewDoc && (
              <button
                type="button"
                onClick={() => setPreviewDoc(null)}
                className="text-xs font-semibold text-[var(--primary)] underline"
              >
                Switch back to Live Profile Sync
              </button>
            )}
          </div>

          <article
            id="printable-resume-sheet"
            className="resume-print-sheet bg-white text-[#16261D] rounded-[16px] border border-[#D6E1D8] shadow-sm overflow-hidden"
          >
            {/* TEMPLATE HEADER */}
            {activeTemplate === 'MODERN_EMERALD' && (
              <div className="bg-[#14604B] text-white px-8 py-7">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h1 className="text-3xl font-bold tracking-tight">{activeDoc.candidate.display_name}</h1>
                    <p className="text-[#DFF5E7] font-medium text-base mt-1">{activeDoc.candidate.headline}</p>
                  </div>
                  <div className="text-right text-xs space-y-1 text-[#EDF4EF]">
                    <div>{activeDoc.candidate.location}</div>
                    {activeDoc.contact.phone && <div>{activeDoc.contact.phone}</div>}
                    {activeDoc.contact.email && <div>{activeDoc.contact.email}</div>}
                    <div className="inline-block bg-white/15 px-2.5 py-0.5 rounded-full font-semibold mt-1">
                      Experience: {activeDoc.candidate.experience_label}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTemplate === 'EXECUTIVE_CLASSIC' && (
              <div className="px-8 pt-8 pb-5 border-b-2 border-[#16261D]">
                <h1 className="text-3xl font-serif font-bold tracking-wide text-center uppercase">
                  {activeDoc.candidate.display_name}
                </h1>
                <p className="text-center text-sm font-semibold text-[#405548] mt-1">
                  {activeDoc.candidate.headline}
                </p>
                <p className="text-center text-xs text-[#405548] mt-2">
                  {[
                    activeDoc.candidate.location,
                    activeDoc.contact.phone,
                    activeDoc.contact.email,
                    `Exp: ${activeDoc.candidate.experience_label}`,
                  ]
                    .filter(Boolean)
                    .join('  •  ')}
                </p>
              </div>
            )}

            {activeTemplate === 'ATS_COMPACT' && (
              <div className="px-8 pt-6 pb-4 border-b border-[#D6E1D8]">
                <h1 className="text-2xl font-bold">{activeDoc.candidate.display_name}</h1>
                <div className="text-sm font-semibold text-[#14604B]">{activeDoc.candidate.headline}</div>
                <div className="text-xs text-[#405548] mt-1">
                  {[
                    activeDoc.candidate.location,
                    activeDoc.contact.phone,
                    activeDoc.contact.email,
                    activeDoc.candidate.experience_label,
                  ]
                    .filter(Boolean)
                    .join(' | ')}
                </div>
              </div>
            )}

            {/* RESUME BODY */}
            <div className="p-8 space-y-6 text-sm leading-relaxed">
              {/* Summary */}
              <section>
                <h2 className="text-xs font-bold uppercase tracking-widest text-[#14604B] border-b border-[#D6E1D8] pb-1 mb-2">
                  Professional Summary
                </h2>
                <p className="text-[#16261D]">{activeDoc.candidate.summary}</p>
              </section>

              {/* Core Skills */}
              {activeDoc.skills.length > 0 && (
                <section>
                  <h2 className="text-xs font-bold uppercase tracking-widest text-[#14604B] border-b border-[#D6E1D8] pb-1 mb-2.5">
                    Core Skills
                  </h2>
                  <div className="flex flex-wrap gap-1.5">
                    {activeDoc.skills.map((sk: string, idx: number) => (
                      <span
                        key={idx}
                        className="px-2.5 py-1 rounded-md bg-[#EDF4EF] text-[#14604B] text-xs font-semibold"
                      >
                        {sk}
                      </span>
                    ))}
                  </div>
                </section>
              )}

              {/* Work Experience */}
              <section>
                <h2 className="text-xs font-bold uppercase tracking-widest text-[#14604B] border-b border-[#D6E1D8] pb-1 mb-3">
                  Work Experience
                </h2>
                {activeDoc.experience.length === 0 ? (
                  <p className="text-xs text-[#405548] italic">
                    Entry-level / Fresher — Ready to contribute immediately. Add work experience in &ldquo;Edit Profile&rdquo; to display roles here.
                  </p>
                ) : (
                  <div className="space-y-4">
                    {activeDoc.experience.map((exp: any, idx: number) => (
                      <div key={idx}>
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <div className="font-bold text-[#16261D]">
                            {exp.role} <span className="font-normal text-[#405548]">— {exp.employer}</span>
                          </div>
                          <div className="text-xs font-semibold text-[#405548] tabular-nums">
                            {exp.start_date} – {exp.end_date || 'Present'}
                          </div>
                        </div>
                        {exp.summary && <p className="text-xs text-[#405548] mt-1">{exp.summary}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Education */}
              <section>
                <h2 className="text-xs font-bold uppercase tracking-widest text-[#14604B] border-b border-[#D6E1D8] pb-1 mb-3">
                  Education
                </h2>
                {activeDoc.education.length === 0 ? (
                  <p className="text-xs text-[#405548] italic">
                    Add your education details in &ldquo;Edit Profile&rdquo; to display qualifications here.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {activeDoc.education.map((ed: any, idx: number) => (
                      <div key={idx} className="flex flex-wrap items-baseline justify-between gap-2">
                        <div>
                          <span className="font-bold text-[#16261D]">{ed.qualification}</span>{' '}
                          <span className="text-xs text-[#405548]">({ed.level})</span> — {ed.institution}
                        </div>
                        {ed.completion_year && (
                          <span className="text-xs font-semibold text-[#405548] tabular-nums">
                            {ed.completion_year}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Languages & Preferences */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-1">
                {activeDoc.languages.length > 0 && (
                  <section>
                    <h2 className="text-xs font-bold uppercase tracking-widest text-[#14604B] border-b border-[#D6E1D8] pb-1 mb-2">
                      Languages
                    </h2>
                    <ul className="text-xs space-y-1 text-[#16261D]">
                      {activeDoc.languages.map((l: string, idx: number) => (
                        <li key={idx}>• {l}</li>
                      ))}
                    </ul>
                  </section>
                )}

                {(activeDoc.desired_roles.length > 0 ||
                  (activeDoc.preferences?.work_modes || []).length > 0) && (
                  <section>
                    <h2 className="text-xs font-bold uppercase tracking-widest text-[#14604B] border-b border-[#D6E1D8] pb-1 mb-2">
                      Role &amp; Shift Preferences
                    </h2>
                    <div className="text-xs space-y-1 text-[#405548]">
                      {activeDoc.desired_roles.length > 0 && (
                        <div>
                          <strong className="text-[#16261D]">Target Roles:</strong>{' '}
                          {activeDoc.desired_roles.join(', ')}
                        </div>
                      )}
                      {(activeDoc.preferences?.work_modes || []).length > 0 && (
                        <div>
                          <strong className="text-[#16261D]">Work Modes:</strong>{' '}
                          {activeDoc.preferences.work_modes.join(', ')}
                        </div>
                      )}
                      {(activeDoc.preferences?.shift_preferences || []).length > 0 && (
                        <div>
                          <strong className="text-[#16261D]">Shifts:</strong>{' '}
                          {activeDoc.preferences.shift_preferences.join(', ')}
                        </div>
                      )}
                    </div>
                  </section>
                )}
              </div>
            </div>
          </article>
        </div>
      </div>
    </div>
  );
}

