'use client';

import { displayLabel } from '@/lib/display-label';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  Eye,
  Globe,
  Info,
  Loader2,
  Monitor,
  Palette,
  Plus,
  Save,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import {
  type BrandContent,
  type BrandCultureHighlight,
  type BrandProject,
  type PublicBrandView,
  isInternalBrandMediaPath,
  isValidBrandImageUrl,
  parseBrandVideoClient,
} from '@/lib/brand';
import type { Locale } from '@/lib/i18n';
import { BrandImage } from './BrandImage';
import { BrandVideoCard } from './BrandVideoCard';
import { BrandedJobView } from './BrandedJobView';

interface EmployerBrandStudioProps {
  orgId: string;
  locale: Locale;
  sampleJob?: any;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

const EMPTY_BRAND: BrandContent = {
  logo_url: '',
  logo_alt: '',
  cover_image_url: '',
  cover_image_alt: '',
  overview: '',
  overview_hi: '',
  culture_highlights: [],
  projects: [],
  benefits: [],
  growth_opportunities: [],
  video_url: '',
  video_title: '',
};

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function EmployerBrandStudio({ orgId, locale, sampleJob, onNotify }: EmployerBrandStudioProps) {
  const [loading, setLoading] = useState(true);
  const [savingDraft, setSavingDraft] = useState(false);
  const [publishing, setPublishing] = useState(false);

  const [orgInfo, setOrgInfo] = useState<any>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [draft, setDraft] = useState<BrandContent>(EMPTY_BRAND);
  const [published, setPublished] = useState<PublicBrandView | null>(null);
  const [publishedVersion, setPublishedVersion] = useState(0);
  const [publishedAt, setPublishedAt] = useState<string | null>(null);
  const [draftUpdatedAt, setDraftUpdatedAt] = useState<string | null>(null);
  const [hasUnpublishedChanges, setHasUnpublishedChanges] = useState(false);

  const [showPreview, setShowPreview] = useState(false);
  const [previewViewport, setPreviewViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [newBenefit, setNewBenefit] = useState('');
  const [newGrowth, setNewGrowth] = useState('');
  const [uploadingSlot, setUploadingSlot] = useState<string | null>(null);
  const [uploadMeta, setUploadMeta] = useState<
    Record<string, { filename: string; original_format: string; width: number; height: number; savings_pct: number }>
  >({});
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  const loadBrand = useCallback(async () => {
    if (!orgId) return;
    setLoading(true);
    try {
      const res = await apiFetch(`/organizations/${orgId}/brand`);
      setOrgInfo(res.organization);
      setCanEdit(Boolean(res.can_edit));
      setPublished(res.published || null);
      setPublishedVersion(Number(res.published_version || 0));
      setPublishedAt(res.published_at || null);
      setDraftUpdatedAt(res.draft_updated_at || null);
      setHasUnpublishedChanges(Boolean(res.has_unpublished_changes));
      if (res.draft) {
        setDraft({ ...EMPTY_BRAND, ...res.draft });
      } else if (res.published) {
        setDraft({ ...EMPTY_BRAND, ...res.published });
      } else {
        setDraft(EMPTY_BRAND);
      }
    } catch (err: any) {
      onNotifyRef.current('error', err.message || 'Could not load Brand Studio.');
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    loadBrand();
  }, [loadBrand]);

  const handleUploadBrandImage = async (
    file: File | undefined,
    assetKind: 'logo' | 'cover' | 'project',
    projectIdx?: number,
  ) => {
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      onNotify('error', 'Image file must be 8 MB or smaller.');
      return;
    }

    const slotKey = assetKind === 'project' && projectIdx !== undefined ? `project-${projectIdx}` : assetKind;
    setUploadingSlot(slotKey);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('asset_kind', assetKind);
      const seoLabel =
        assetKind === 'logo'
          ? draft.logo_alt.trim()
          : assetKind === 'cover'
            ? draft.cover_image_alt.trim()
            : projectIdx !== undefined
              ? (draft.projects[projectIdx]?.title || draft.projects[projectIdx]?.image_alt || '').trim()
              : '';
      if (seoLabel) {
        formData.append('seo_label', seoLabel);
      }

      const uploaded = await apiFetch<{
        url: string;
        filename: string;
        seo_alt: string;
        width: number;
        height: number;
        original_format: string;
        savings_pct: number;
      }>(`/organizations/${orgId}/brand/upload`, {
        method: 'POST',
        body: formData,
      });

      if (assetKind === 'logo') {
        setDraft((p) => ({
          ...p,
          logo_url: uploaded.url,
          logo_alt: p.logo_alt.trim() ? p.logo_alt : uploaded.seo_alt,
        }));
      } else if (assetKind === 'cover') {
        setDraft((p) => ({
          ...p,
          cover_image_url: uploaded.url,
          cover_image_alt: p.cover_image_alt.trim() ? p.cover_image_alt : uploaded.seo_alt,
        }));
      } else if (assetKind === 'project' && projectIdx !== undefined) {
        setDraft((p) => ({
          ...p,
          projects: p.projects.map((proj, i) =>
            i === projectIdx
              ? {
                  ...proj,
                  image_url: uploaded.url,
                  image_alt: proj.image_alt.trim() ? proj.image_alt : uploaded.seo_alt,
                }
              : proj,
          ),
        }));
      }

      setUploadMeta((prev) => ({
        ...prev,
        [slotKey]: {
          filename: uploaded.filename,
          original_format: uploaded.original_format.toUpperCase(),
          width: uploaded.width,
          height: uploaded.height,
          savings_pct: uploaded.savings_pct,
        },
      }));
      setHasUnpublishedChanges(true);
      onNotify(
        'success',
        `Uploaded & auto-converted ${uploaded.original_format.toUpperCase()} → WebP (${uploaded.width}×${uploaded.height}) with SEO filename & alt text. Save or Publish to apply.`,
      );
    } catch (err: any) {
      onNotify('error', err.message || 'Image upload failed.');
    } finally {
      setUploadingSlot(null);
    }
  };

  const validateClientSide = (): string | null => {
    if (draft.logo_url.trim() && !isValidBrandImageUrl(draft.logo_url)) {
      return 'Logo image must be an uploaded WebP image or a valid public HTTPS URL (https://...).';
    }
    if (draft.cover_image_url.trim() && !isValidBrandImageUrl(draft.cover_image_url)) {
      return 'Cover image must be an uploaded WebP image or a valid public HTTPS URL (https://...).';
    }
    for (let i = 0; i < draft.projects.length; i++) {
      if (draft.projects[i].image_url.trim() && !isValidBrandImageUrl(draft.projects[i].image_url)) {
        return `Project #${i + 1} image must be an uploaded WebP image or a valid public HTTPS URL (https://...).`;
      }
    }
    if (draft.video_url.trim() && !parseBrandVideoClient(draft.video_url, draft.video_title)) {
      return 'Company video link must be a valid HTTPS YouTube or Vimeo URL.';
    }
    return null;
  };

  const handleSaveDraft = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const errMsg = validateClientSide();
    if (errMsg) {
      onNotify('error', errMsg);
      return;
    }
    setSavingDraft(true);
    try {
      const res = await apiFetch(`/organizations/${orgId}/brand/draft`, {
        method: 'PUT',
        body: JSON.stringify(draft),
      });
      setDraft({ ...EMPTY_BRAND, ...res.draft });
      setPublished(res.published || null);
      setPublishedVersion(Number(res.published_version || 0));
      setPublishedAt(res.published_at || null);
      setDraftUpdatedAt(res.draft_updated_at || null);
      setHasUnpublishedChanges(Boolean(res.has_unpublished_changes));
      onNotify('success', 'Brand draft saved privately. Candidates will not see changes until you publish.');
    } catch (err: any) {
      onNotify('error', err.message || 'Could not save brand draft.');
    } finally {
      setSavingDraft(false);
    }
  };

  const handlePublish = async () => {
    const errMsg = validateClientSide();
    if (errMsg) {
      onNotify('error', errMsg);
      return;
    }
    setPublishing(true);
    try {
      const res = await apiFetch(`/organizations/${orgId}/brand/publish`, {
        method: 'POST',
        body: JSON.stringify(draft),
      });
      setDraft({ ...EMPTY_BRAND, ...res.draft });
      setPublished(res.published || null);
      setPublishedVersion(Number(res.published_version || 0));
      setPublishedAt(res.published_at || null);
      setDraftUpdatedAt(res.draft_updated_at || null);
      setHasUnpublishedChanges(false);
      onNotify(
        'success',
        `Brand v${res.published_version} published! Your Company Page and opted-in Branded JDs now show it without modifying live job terms.`,
      );
    } catch (err: any) {
      onNotify('error', err.message || 'Could not publish brand.');
    } finally {
      setPublishing(false);
    }
  };

  const addCultureItem = () => {
    setDraft((prev) => ({
      ...prev,
      culture_highlights: [...prev.culture_highlights, { id: makeId(), title: '', description: '' }],
    }));
  };

  const updateCultureItem = (idx: number, patch: Partial<BrandCultureHighlight>) => {
    setDraft((prev) => ({
      ...prev,
      culture_highlights: prev.culture_highlights.map((item, i) => (i === idx ? { ...item, ...patch } : item)),
    }));
  };

  const removeCultureItem = (idx: number) => {
    setDraft((prev) => ({
      ...prev,
      culture_highlights: prev.culture_highlights.filter((_, i) => i !== idx),
    }));
  };

  const addProject = () => {
    setDraft((prev) => ({
      ...prev,
      projects: [...prev.projects, { id: makeId(), title: '', description: '', image_url: '', image_alt: '' }],
    }));
  };

  const updateProject = (idx: number, patch: Partial<BrandProject>) => {
    setDraft((prev) => ({
      ...prev,
      projects: prev.projects.map((p, i) => (i === idx ? { ...p, ...patch } : p)),
    }));
  };

  const removeProject = (idx: number) => {
    setDraft((prev) => ({
      ...prev,
      projects: prev.projects.filter((_, i) => i !== idx),
    }));
  };

  const addBenefit = () => {
    const val = newBenefit.trim();
    if (!val) return;
    setDraft((prev) => ({ ...prev, benefits: [...prev.benefits, val] }));
    setNewBenefit('');
  };

  const addGrowth = () => {
    const val = newGrowth.trim();
    if (!val) return;
    setDraft((prev) => ({ ...prev, growth_opportunities: [...prev.growth_opportunities, val] }));
    setNewGrowth('');
  };

  if (loading) {
    return (
      <div role="status" className="card p-6 text-sm text-[var(--text-secondary)]">
        Loading Brand Studio...
      </div>
    );
  }

  const parsedVideo = parseBrandVideoClient(draft.video_url, draft.video_title);
  const previewBrand: PublicBrandView = {
    ...draft,
    video: parsedVideo,
    published_version: publishedVersion || 1,
    published_at: publishedAt,
  };

  const previewJob = {
    title: sampleJob?.title || 'Operations Supervisor — Day Shift',
    title_hi: sampleJob?.title_hi || '',
    description:
      sampleJob?.description ||
      'Lead daily operations, coordinate shift schedules, maintain quality checklists, and support team members.',
    brand_intro:
      sampleJob?.brand_intro ||
      `Join ${orgInfo?.display_name || 'our team'} to build reliable operations with transparent pay and structured career growth.`,
    fixed_pay_min_minor: sampleJob?.fixed_pay_min_minor ?? 2200000,
    fixed_pay_max_minor: sampleJob?.fixed_pay_max_minor ?? 2800000,
    pay_period: sampleJob?.pay_period || 'MONTHLY',
    pay_basis: sampleJob?.pay_basis || 'TAKE_HOME_ESTIMATE',
    shift_details: sampleJob?.shift_details || 'Day Shift (09:30 - 18:30 IST)',
    weekly_offs: sampleJob?.weekly_offs || '1 weekly off',
    work_mode: sampleJob?.work_mode || 'ONSITE',
    employment_type: sampleJob?.employment_type || 'FULL_TIME',
    openings: sampleJob?.openings || 4,
    apply_mode: sampleJob?.apply_mode || 'PROFILE_OR_RESUME',
    version_no: sampleJob?.version_no || 1,
    hiring_org_name: orgInfo?.display_name || 'Your Organization',
    hiring_org_slug: orgInfo?.slug || '',
    hiring_org_status: orgInfo?.status || 'VERIFIED',
    hiring_org_verification_scope: 'GSTIN/CIN Verified',
    posted_by_agency: false,
  };

  return (
    <div className="space-y-5">
      {/* Studio Header & Publication Status */}
      <section className="card p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-xl font-bold flex items-center gap-2 text-[var(--text-strong)]">
              <Palette className="w-5 h-5 text-[var(--primary)]" aria-hidden="true" />
              {locale === 'hi' ? 'ब्रांड स्टूडियो' : 'Brand Studio'}
            </h2>
            <p className="text-sm text-[var(--text-secondary)]">{orgInfo?.display_name}</p>
          </div>
          {orgInfo?.slug && (
            <Link href={`/companies/${orgInfo.slug}`} className="btn-secondary text-xs">
              <Globe className="w-4 h-4" aria-hidden="true" />
              Company page
            </Link>
          )}
        </div>

        {/* Public Version vs Draft Status Bar */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
          <div className="p-3.5 rounded-[12px] bg-[var(--surface-alt)] border border-[var(--border-decorative)] space-y-1">
            <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
              Public brand
            </div>
            {published && publishedVersion > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="chip-success text-xs font-semibold px-2 py-0.5 rounded inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Live · Version v{publishedVersion}
                </span>
                {publishedAt && (
                  <span className="text-xs text-[var(--text-secondary)]">
                    Published {new Date(publishedAt).toLocaleString('en-IN')}
                  </span>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="chip-warning text-xs font-semibold px-2 py-0.5 rounded">Not published yet</span>
                <span className="text-xs text-[var(--text-secondary)]">
                  Standard listings stay visible.
                </span>
              </div>
            )}
          </div>

          <div className="p-3.5 rounded-[12px] bg-[var(--surface-alt)] border border-[var(--border-decorative)] space-y-1">
            <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
              Private draft
            </div>
            {canEdit ? (
              <div className="flex flex-wrap items-center gap-2">
                {hasUnpublishedChanges ? (
                  <span className="chip-warning text-xs font-semibold px-2 py-0.5 rounded">
                    Unpublished changes
                  </span>
                ) : (
                  <span className="chip-info text-xs font-semibold px-2 py-0.5 rounded">
                    No unpublished changes
                  </span>
                )}
                {draftUpdatedAt && (
                  <span className="text-xs text-[var(--text-secondary)]">
                    Last saved {new Date(draftUpdatedAt).toLocaleString('en-IN')}
                  </span>
                )}
              </div>
            ) : (
              <p className="text-xs text-[var(--text-secondary)]">
                Read-only. Organization owners can edit and publish.
              </p>
            )}
          </div>
        </div>

        {/* Action Bar */}
        {canEdit && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border-decorative)]">
            <div className="text-xs text-[var(--text-secondary)] flex items-center gap-1.5">
              <Info className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
              Publishing brand updates never modifies live job pay, shift, or terms versions.
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowPreview((v) => !v)}
                aria-pressed={showPreview}
                className="btn-secondary text-sm"
              >
                <Eye className="w-4 h-4" aria-hidden="true" />
                {showPreview ? 'Hide Preview' : 'Preview Branded JD'}
              </button>
              <button
                type="button"
                onClick={() => handleSaveDraft()}
                disabled={savingDraft}
                className="btn-secondary text-sm"
              >
                <Save className="w-4 h-4" aria-hidden="true" />
                {savingDraft ? 'Saving draft...' : 'Save Draft'}
              </button>
              <button
                type="button"
                onClick={handlePublish}
                disabled={publishing}
                className="btn-primary text-sm"
              >
                <Sparkles className="w-4 h-4" aria-hidden="true" />
                {publishing ? 'Publishing...' : publishedVersion > 0 ? `Publish v${publishedVersion + 1}` : 'Publish Brand'}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Non-Owner Read-Only View */}
      {!canEdit && (
        <section className="card p-5 space-y-4">
          <div className="chip-info rounded-[12px] p-3.5 text-sm">
            Only <strong>Organization Owners</strong> can edit or publish branding for {orgInfo?.display_name}. Recruiters
            can still opt into the published brand when drafting jobs.
          </div>
          {published ? (
            <BrandedJobView
              job={previewJob}
              brand={published}
              locale={locale}
              mode="preview"
              previewViewport="desktop"
            />
          ) : (
            <p className="text-sm text-[var(--text-secondary)]">
              No published brand yet. Ask an Organization Owner to publish a brand in Brand Studio.
            </p>
          )}
        </section>
      )}

      {/* Live Preview Panel (Desktop / Mobile Toggle) */}
      {canEdit && showPreview && (
        <section className="card p-5 space-y-4 border-2 border-[var(--primary)]" aria-label="Branded JD draft preview">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-base text-[var(--text-strong)]">
                Draft Preview (Private — not live until published)
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Shows the actual candidate-facing Branded JD layout with your current draft brand.
              </p>
            </div>
            <div className="flex items-center gap-1.5" role="group" aria-label="Preview viewport width">
              <button
                type="button"
                aria-pressed={previewViewport === 'desktop'}
                onClick={() => setPreviewViewport('desktop')}
                className={previewViewport === 'desktop' ? 'btn-primary text-xs px-3 min-h-[36px]' : 'btn-secondary text-xs px-3 min-h-[36px]'}
              >
                <Monitor className="w-3.5 h-3.5" aria-hidden="true" />
                Desktop
              </button>
              <button
                type="button"
                aria-pressed={previewViewport === 'mobile'}
                onClick={() => setPreviewViewport('mobile')}
                className={previewViewport === 'mobile' ? 'btn-primary text-xs px-3 min-h-[36px]' : 'btn-secondary text-xs px-3 min-h-[36px]'}
              >
                <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                Mobile (375px)
              </button>
            </div>
          </div>

          <div className={previewViewport === 'mobile' ? 'brand-preview-mobile-shell' : ''}>
            <BrandedJobView
              job={previewJob}
              brand={previewBrand}
              locale={locale}
              mode="preview"
              previewViewport={previewViewport}
            />
          </div>
        </section>
      )}

      {/* Owner Editor Form */}
      {canEdit && (
        <form onSubmit={handleSaveDraft} className="space-y-5">
          <nav className="employer-module-nav" aria-label={locale === 'hi' ? 'ब्रांड अनुभाग' : 'Brand sections'}>
            <a href="#brand-visuals">{locale === 'hi' ? 'मीडिया' : 'Media'}</a>
            <a href="#brand-overview">{locale === 'hi' ? 'कंपनी परिचय' : 'Overview'}</a>
            <a href="#brand-projects">{locale === 'hi' ? 'प्रोजेक्ट' : 'Projects'}</a>
            <a href="#brand-culture">{locale === 'hi' ? 'संस्कृति' : 'Culture'}</a>
            <a href="#brand-benefits">{locale === 'hi' ? 'लाभ' : 'Benefits'}</a>
            <a href="#brand-growth">{locale === 'hi' ? 'विकास' : 'Growth'}</a>
            <a href="#brand-video">{locale === 'hi' ? 'वीडियो' : 'Video'}</a>
          </nav>
          {/* 1. Brand Media (File Upload -> Auto WebP + SEO, OR Public HTTPS Image URL) */}
          <section className="card p-5 space-y-4">
            <div>
              <h3 id="brand-visuals" className="font-bold text-lg text-[var(--text-strong)]">
                Brand media
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Upload PNG, JPG, WebP, GIF, or AVIF files directly (up to 8 MB) — KaamSetu automatically converts
                uploads to lightweight <strong>WebP</strong>, strips camera metadata, and generates an{' '}
                <strong>SEO-friendly filename &amp; alt text</strong>. Or paste any public <code>https://</code> image
                URL.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Logo */}
              <div className="space-y-3 p-4 rounded-[12px] bg-[var(--surface-alt)] border border-[var(--border-decorative)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[var(--text-strong)]">Company Logo</span>
                  <label className="btn-secondary text-xs px-3 min-h-[36px] cursor-pointer">
                    {uploadingSlot === 'logo' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{uploadingSlot === 'logo' ? 'Converting to WebP...' : 'Upload Logo (Auto WebP + SEO)'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                      className="sr-only"
                      disabled={uploadingSlot !== null}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.currentTarget.value = '';
                        void handleUploadBrandImage(file, 'logo');
                      }}
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-[var(--text-secondary)]">
                    Or Logo Image URL (HTTPS or uploaded WebP path)
                  </span>
                  <input
                    type="text"
                    inputMode="url"
                    value={draft.logo_url}
                    onChange={(e) => setDraft((p) => ({ ...p, logo_url: e.target.value }))}
                    placeholder="https://cdn.yourcompany.in/brand/logo.png"
                    className="input-field"
                  />
                </label>
                {draft.logo_url.trim() && !isValidBrandImageUrl(draft.logo_url) && (
                  <p className="text-xs text-[var(--error-text)] font-medium">
                    Must be an uploaded WebP image or a valid public HTTPS URL (https://...).
                  </p>
                )}
                {(uploadMeta.logo || isInternalBrandMediaPath(draft.logo_url)) && (
                  <p className="text-xs text-[var(--success-text)] font-medium flex items-center gap-1.5 flex-wrap">
                    <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    {uploadMeta.logo
                      ? `Auto-converted ${uploadMeta.logo.original_format} → WebP · ${uploadMeta.logo.width}×${uploadMeta.logo.height} · ${uploadMeta.logo.savings_pct}% smaller · SEO filename ready`
                      : 'Hosted as SEO-optimized WebP image'}
                  </p>
                )}
                <label className="block space-y-1">
                  <span className="text-sm font-semibold">Logo Alt Text (SEO)</span>
                  <input
                    type="text"
                    value={draft.logo_alt}
                    onChange={(e) => setDraft((p) => ({ ...p, logo_alt: e.target.value }))}
                    placeholder={`${orgInfo?.display_name || 'Company'} official company logo`}
                    className="input-field"
                  />
                </label>
                <div className="flex items-center gap-3 pt-1">
                  <div className="w-16 h-16 rounded-[12px] overflow-hidden border border-[var(--border-decorative)] bg-[var(--surface)] shrink-0">
                    <BrandImage
                      src={draft.logo_url}
                      alt={draft.logo_alt || `${orgInfo?.display_name} logo preview`}
                      variant="logo"
                      orgName={orgInfo?.display_name}
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    Live logo preview (resized up to 512×512 WebP on upload; falls back to company initials if URL fails).
                  </div>
                </div>
              </div>

              {/* Cover */}
              <div className="space-y-3 p-4 rounded-[12px] bg-[var(--surface-alt)] border border-[var(--border-decorative)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[var(--text-strong)]">Cover Image</span>
                  <label className="btn-secondary text-xs px-3 min-h-[36px] cursor-pointer">
                    {uploadingSlot === 'cover' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{uploadingSlot === 'cover' ? 'Converting to WebP...' : 'Upload Cover (Auto WebP + SEO)'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                      className="sr-only"
                      disabled={uploadingSlot !== null}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.currentTarget.value = '';
                        void handleUploadBrandImage(file, 'cover');
                      }}
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-[var(--text-secondary)]">
                    Or Cover Image URL (HTTPS or uploaded WebP path)
                  </span>
                  <input
                    type="text"
                    inputMode="url"
                    value={draft.cover_image_url}
                    onChange={(e) => setDraft((p) => ({ ...p, cover_image_url: e.target.value }))}
                    placeholder="https://cdn.yourcompany.in/brand/workplace-cover.jpg"
                    className="input-field"
                  />
                </label>
                {draft.cover_image_url.trim() && !isValidBrandImageUrl(draft.cover_image_url) && (
                  <p className="text-xs text-[var(--error-text)] font-medium">
                    Must be an uploaded WebP image or a valid public HTTPS URL (https://...).
                  </p>
                )}
                {(uploadMeta.cover || isInternalBrandMediaPath(draft.cover_image_url)) && (
                  <p className="text-xs text-[var(--success-text)] font-medium flex items-center gap-1.5 flex-wrap">
                    <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    {uploadMeta.cover
                      ? `Auto-converted ${uploadMeta.cover.original_format} → WebP · ${uploadMeta.cover.width}×${uploadMeta.cover.height} · ${uploadMeta.cover.savings_pct}% smaller · SEO filename ready`
                      : 'Hosted as SEO-optimized WebP image'}
                  </p>
                )}
                <label className="block space-y-1">
                  <span className="text-sm font-semibold">Cover Image Alt Text (SEO)</span>
                  <input
                    type="text"
                    value={draft.cover_image_alt}
                    onChange={(e) => setDraft((p) => ({ ...p, cover_image_alt: e.target.value }))}
                    placeholder="Warehouse operations floor and team"
                    className="input-field"
                  />
                </label>
                <div className="h-24 rounded-[12px] overflow-hidden border border-[var(--border-decorative)]">
                  <BrandImage
                    src={draft.cover_image_url}
                    alt={draft.cover_image_alt || `${orgInfo?.display_name} cover preview`}
                    variant="cover"
                    orgName={orgInfo?.display_name}
                    showFallbackNote
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>
            </div>
          </section>

          {/* 2. Company Overview (EN & HI) */}
          <section className="card p-5 space-y-4">
            <h3 id="brand-overview" className="font-bold text-lg text-[var(--text-strong)]">Company overview</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="block space-y-1">
                <span className="text-sm font-semibold">Company Overview (English)</span>
                <textarea
                  rows={4}
                  value={draft.overview}
                  onChange={(e) => setDraft((p) => ({ ...p, overview: e.target.value }))}
                  placeholder="Describe your company mission, operations, and teams in plain language..."
                  className="input-field min-h-[100px]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-sm font-semibold">कंपनी विवरण (हिंदी / Hindi)</span>
                <textarea
                  rows={4}
                  value={draft.overview_hi}
                  onChange={(e) => setDraft((p) => ({ ...p, overview_hi: e.target.value }))}
                  placeholder="अपनी कंपनी, कार्यस्थल और टीम के बारे में हिंदी में लिखें..."
                  className="input-field min-h-[100px]"
                />
              </label>
            </div>
          </section>

          {/* 3. Projects */}
          <section className="card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 id="brand-projects" className="font-bold text-lg text-[var(--text-strong)]">Projects</h3>
                <p className="text-xs text-[var(--text-secondary)]">
                  Publish real initiatives, facilities, or client projects. Recruiters can select relevant projects per job.
                </p>
              </div>
              <button type="button" onClick={addProject} className="btn-secondary text-xs">
                <Plus className="w-4 h-4" aria-hidden="true" />
                Add Project
              </button>
            </div>

            {draft.projects.length === 0 ? (
              <p className="text-sm text-[var(--text-secondary)]">
                No projects added yet. Optional sections without content are hidden on public pages.
              </p>
            ) : (
              <div className="space-y-4">
                {draft.projects.map((proj, idx) => (
                  <div
                    key={proj.id || idx}
                    className="p-4 rounded-[12px] bg-[var(--surface-alt)] border border-[var(--border-decorative)] space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold uppercase tracking-wide text-[var(--text-secondary)]">
                        Project #{idx + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeProject(idx)}
                        className="text-xs font-semibold text-[var(--error-text)] inline-flex items-center gap-1 hover:underline"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Remove
                      </button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <label className="block space-y-1">
                        <span className="text-xs font-semibold">Project Title *</span>
                        <input
                          value={displayLabel(proj.title)}
                          onChange={(e) => updateProject(idx, { title: e.target.value })}
                          placeholder="e.g. Automated Hub Expansion — Bengaluru"
                          className="input-field"
                        />
                      </label>
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold">Project Image (Upload or HTTPS URL)</span>
                          <label className="btn-secondary text-xs px-2.5 min-h-[32px] cursor-pointer">
                            {uploadingSlot === `project-${idx}` ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            <span>
                              {uploadingSlot === `project-${idx}` ? 'Converting...' : 'Upload Image (WebP + SEO)'}
                            </span>
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                              className="sr-only"
                              disabled={uploadingSlot !== null}
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                e.currentTarget.value = '';
                                void handleUploadBrandImage(file, 'project', idx);
                              }}
                            />
                          </label>
                        </div>
                        <input
                          type="text"
                          inputMode="url"
                          aria-label={`Project #${idx + 1} image URL`}
                          value={proj.image_url}
                          onChange={(e) => updateProject(idx, { image_url: e.target.value })}
                          placeholder="https://cdn.yourcompany.in/projects/hub.jpg"
                          className="input-field"
                        />
                        {proj.image_url.trim() && !isValidBrandImageUrl(proj.image_url) && (
                          <p className="text-xs text-[var(--error-text)] font-medium">
                            Must be an uploaded WebP image or a valid public HTTPS URL.
                          </p>
                        )}
                        {(uploadMeta[`project-${idx}`] || isInternalBrandMediaPath(proj.image_url)) && (
                          <p className="text-xs text-[var(--success-text)] font-medium flex items-center gap-1">
                            <Sparkles className="w-3 h-3 shrink-0" aria-hidden="true" />
                            {uploadMeta[`project-${idx}`]
                              ? `${uploadMeta[`project-${idx}`].original_format} → WebP · ${uploadMeta[`project-${idx}`].width}×${uploadMeta[`project-${idx}`].height} · ${uploadMeta[`project-${idx}`].savings_pct}% smaller`
                              : 'SEO-optimized WebP image'}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <label className="block space-y-1">
                        <span className="text-xs font-semibold">Short Description</span>
                        <textarea
                          rows={2}
                          value={proj.description}
                          onChange={(e) => updateProject(idx, { description: e.target.value })}
                          placeholder="What this project builds and how teams contribute..."
                          className="input-field min-h-[70px]"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs font-semibold">Image Alt Text</span>
                        <input
                          value={proj.image_alt}
                          onChange={(e) => updateProject(idx, { image_alt: e.target.value })}
                          placeholder="Describe the project image for screen readers"
                          className="input-field"
                        />
                      </label>
                    </div>
                    {proj.image_url.trim() && (
                      <div className="h-28 max-w-xs rounded-[10px] overflow-hidden border border-[var(--border-decorative)]">
                        <BrandImage
                          src={proj.image_url}
                          alt={proj.image_alt || proj.title || 'Project preview'}
                          variant="project"
                          className="w-full h-full object-cover"
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 4. Culture Highlights */}
          <section className="card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 id="brand-culture" className="font-bold text-lg text-[var(--text-strong)]">Culture Highlights</h3>
                <p className="text-xs text-[var(--text-secondary)]">
                  Highlight day-to-day safety standards, team rituals, and transparent management practices.
                </p>
              </div>
              <button type="button" onClick={addCultureItem} className="btn-secondary text-xs">
                <Plus className="w-4 h-4" aria-hidden="true" />
                Add Culture Highlight
              </button>
            </div>
            {draft.culture_highlights.length === 0 ? (
              <p className="text-sm text-[var(--text-secondary)]">No culture highlights added yet.</p>
            ) : (
              <div className="space-y-3">
                {draft.culture_highlights.map((item, idx) => (
                  <div
                    key={item.id || idx}
                    className="p-3.5 rounded-[12px] bg-[var(--surface-alt)] border border-[var(--border-decorative)] grid grid-cols-1 md:grid-cols-12 gap-3 items-start"
                  >
                    <label className="md:col-span-4 space-y-1">
                      <span className="text-xs font-semibold">Highlight Title</span>
                      <input
                        value={displayLabel(item.title)}
                        onChange={(e) => updateCultureItem(idx, { title: e.target.value })}
                        placeholder="e.g. Safety-First Shift Handovers"
                        className="input-field"
                      />
                    </label>
                    <label className="md:col-span-7 space-y-1">
                      <span className="text-xs font-semibold">Description</span>
                      <input
                        value={item.description}
                        onChange={(e) => updateCultureItem(idx, { description: e.target.value })}
                        placeholder="Paid safety gear, daily 10-minute briefings, and on-time shift closure."
                        className="input-field"
                      />
                    </label>
                    <div className="md:col-span-1 flex md:justify-end md:pt-6">
                      <button
                        type="button"
                        onClick={() => removeCultureItem(idx)}
                        aria-label={`Remove culture highlight ${idx + 1}`}
                        className="text-xs text-[var(--error-text)] p-2 hover:underline"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 5. Benefits & Growth Opportunities */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <section className="card p-5 space-y-3">
              <h3 id="brand-benefits" className="font-bold text-lg text-[var(--text-strong)]">Benefits</h3>
              <div className="flex gap-2">
                <input
                  value={newBenefit}
                  onChange={(e) => setNewBenefit(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addBenefit();
                    }
                  }}
                  placeholder="e.g. ESIC & PF from Day 1, On-time salary on 1st"
                  aria-label="Add a benefit"
                  className="input-field"
                />
                <button type="button" onClick={addBenefit} className="btn-secondary text-xs shrink-0">
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  Add
                </button>
              </div>
              {draft.benefits.length > 0 && (
                <ul className="space-y-2">
                  {draft.benefits.map((b, idx) => (
                    <li
                      key={idx}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-[10px] bg-[var(--surface-alt)] text-sm"
                    >
                      <span>{b}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((p) => ({ ...p, benefits: p.benefits.filter((_, i) => i !== idx) }))
                        }
                        aria-label={`Remove benefit ${b}`}
                        className="text-[var(--error-text)] text-xs font-semibold hover:underline"
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="card p-5 space-y-3">
              <h3 id="brand-growth" className="font-bold text-lg text-[var(--text-strong)]">Growth Opportunities</h3>
              <div className="flex gap-2">
                <input
                  value={newGrowth}
                  onChange={(e) => setNewGrowth(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addGrowth();
                    }
                  }}
                  placeholder="e.g. Team Lead track within 12 months with paid training"
                  aria-label="Add a growth opportunity"
                  className="input-field"
                />
                <button type="button" onClick={addGrowth} className="btn-secondary text-xs shrink-0">
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  Add
                </button>
              </div>
              {draft.growth_opportunities.length > 0 && (
                <ul className="space-y-2">
                  {draft.growth_opportunities.map((g, idx) => (
                    <li
                      key={idx}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-[10px] bg-[var(--surface-alt)] text-sm"
                    >
                      <span>{g}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((p) => ({
                            ...p,
                            growth_opportunities: p.growth_opportunities.filter((_, i) => i !== idx),
                          }))
                        }
                        aria-label={`Remove growth opportunity ${g}`}
                        className="text-[var(--error-text)] text-xs font-semibold hover:underline"
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* 6. Company Video Link (YouTube / Vimeo HTTPS only, poster before playback, no autoplay) */}
          <section className="card p-5 space-y-4">
            <div>
              <h3 id="brand-video" className="font-bold text-lg text-[var(--text-strong)]">Company video</h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Supported providers: HTTPS YouTube or Vimeo links only. Candidates see a poster/link card first and
                choose to play — autoplay is always disabled.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="block space-y-1">
                <span className="text-sm font-semibold">Video URL (YouTube or Vimeo HTTPS)</span>
                <input
                  type="url"
                  value={draft.video_url}
                  onChange={(e) => setDraft((p) => ({ ...p, video_url: e.target.value }))}
                  placeholder="https://www.youtube.com/watch?v=..."
                  className="input-field"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-sm font-semibold">Video Title</span>
                <input
                  type="text"
                  value={draft.video_title}
                  onChange={(e) => setDraft((p) => ({ ...p, video_title: e.target.value }))}
                  placeholder="Inside our operations floor"
                  className="input-field"
                />
              </label>
            </div>
            {draft.video_url.trim() && !parsedVideo && (
              <p className="text-xs text-[var(--error-text)] font-medium">
                Please enter a valid HTTPS YouTube (youtube.com / youtu.be) or Vimeo (vimeo.com) video URL.
              </p>
            )}
            {parsedVideo && (
              <div className="max-w-lg">
                <BrandVideoCard video={parsedVideo} orgName={orgInfo?.display_name} />
              </div>
            )}
          </section>

          {/* Bottom Save / Publish Bar */}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button type="submit" disabled={savingDraft} className="btn-secondary">
              <Save className="w-4 h-4" aria-hidden="true" />
              {savingDraft ? 'Saving draft...' : 'Save Draft'}
            </button>
            <button type="button" onClick={handlePublish} disabled={publishing} className="btn-primary">
              <Sparkles className="w-4 h-4" aria-hidden="true" />
              {publishing ? 'Publishing...' : publishedVersion > 0 ? `Publish Brand v${publishedVersion + 1}` : 'Publish Brand'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}


