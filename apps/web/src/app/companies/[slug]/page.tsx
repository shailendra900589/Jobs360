import { searchSiteUrl } from '@/lib/search-site';
import { VerifiedBadge } from '@/components/VerifiedBadge';
import { displayLabel, isDemoLabel } from '@/lib/display-label';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  Building2,
  CheckCircle2,
  FolderKanban,
  Gift,
  Globe,
  HeartHandshake,
  MapPin,
  TrendingUp,
} from 'lucide-react';
import { SERVER_API_URL } from '@/lib/api';
import { formatInrMinor } from '@/lib/i18n';
import type { PublicBrandView } from '@/lib/brand';
import { resolveAbsoluteSeoImageUrl } from '@/lib/brand';
import { BrandImage } from '@/components/BrandImage';
import { BrandVideoCard } from '@/components/BrandVideoCard';

async function fetchCompany(slug: string) {
  try {
    const res = await fetch(`${SERVER_API_URL}/companies/${slug}`, { cache: 'no-store' });
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const data = await fetchCompany(slug);
  if (!data?.organization) return { title: 'Company Not Found | KaamSetu' };
  const brand: PublicBrandView | null = data.published_brand || null;
  const siteUrl = searchSiteUrl() || 'http://localhost:3000';
  const description = (
    brand?.overview ||
    data.organization.overview ||
    `Active jobs at ${displayLabel(data.organization.display_name)}`
  ).slice(0, 160);
  const ogImageUrl = resolveAbsoluteSeoImageUrl(brand?.cover_image_url || brand?.logo_url, siteUrl);
  const ogImageAlt =
    brand?.cover_image_alt ||
    brand?.logo_alt ||
    `${displayLabel(data.organization.display_name)} employer profile`;

  return {
    title: `${displayLabel(data.organization.display_name)} — Verified Employer Profile | KaamSetu`,
    description,
    robots: { index: Boolean(searchSiteUrl() && !brand?.is_demo_brand && !isDemoLabel(data.organization.display_name, data.organization.legal_name)), follow: true },
    alternates: { canonical: `${siteUrl}/companies/${slug}` },
    openGraph: {
      title: `${displayLabel(data.organization.display_name)} — Verified Employer Profile`,
      description,
      url: `${siteUrl}/companies/${slug}`,
      type: 'website',
      ...(ogImageUrl ? { images: [{ url: ogImageUrl, alt: ogImageAlt }] } : {}),
    },
    ...(ogImageUrl
      ? {
          twitter: {
            card: 'summary_large_image',
            title: `${displayLabel(data.organization.display_name)} — Verified Employer Profile`,
            description,
            images: [ogImageUrl],
          },
        }
      : {}),
  };
}

export default async function CompanyPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const data = await fetchCompany(slug);
  if (!data?.organization) notFound();

  const {
    organization: org,
    branches,
    active_jobs: activeJobs,
    hiring_metrics: metrics,
    published_brand: brand,
  }: {
    organization: any;
    branches: any[];
    active_jobs: any[];
    hiring_metrics: any;
    published_brand: PublicBrandView | null;
  } = data;

  const siteUrl = searchSiteUrl() || 'http://localhost:3000';
  const overviewEn = brand?.overview || org.overview || '';
  const overviewHi = brand?.overview_hi || org.overview_hi || '';
  const projects = (brand?.projects || []).filter((p) => p?.title?.trim());
  const culture = (brand?.culture_highlights || []).filter((c) => c?.title?.trim() || c?.description?.trim());
  const benefits = (brand?.benefits || []).filter((b) => typeof b === 'string' && b.trim());
  const growth = (brand?.growth_opportunities || []).filter((g) => typeof g === 'string' && g.trim());

  const schemaLogoUrl = resolveAbsoluteSeoImageUrl(brand?.logo_url, siteUrl);
  const schemaCoverUrl = resolveAbsoluteSeoImageUrl(brand?.cover_image_url, siteUrl);
  const orgJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: org.display_name,
    legalName: org.legal_name,
    url: `${siteUrl}/companies/${slug}`,
    ...(overviewEn ? { description: overviewEn } : {}),
    ...(schemaLogoUrl ? { logo: schemaLogoUrl } : {}),
    ...(schemaCoverUrl ? { image: schemaCoverUrl } : {}),
    ...(org.website ? { sameAs: [org.website] } : {}),
  };

  return (
    <div className="market-wrap py-8 space-y-5">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(orgJsonLd).replace(/</g, '\\u003c') }}
      />
      <Link href="/jobs" className="public-back-link">
        ← Browse jobs
      </Link>

      {/* Company Header — Uses published brand cover & logo when available, preserving all verification metadata */}
      <section className="card listing-header overflow-hidden">
        {brand && (brand.cover_image_url || brand.logo_url) && (
          <div className="branded-cover-wrap">
            <BrandImage
              src={brand.cover_image_url}
              alt={brand.cover_image_alt || `${displayLabel(org.display_name)} cover image`}
              variant="cover"
              orgName={displayLabel(org.display_name)}
              className="w-full h-full object-contain"
            />
          </div>
        )}

        <div className="p-5 sm:p-8 space-y-3">
          <div className="flex flex-wrap items-start gap-4">
            {brand && (
              <div className="branded-logo-frame shrink-0 !mt-0">
                <BrandImage
                  src={brand.logo_url}
                  alt={brand.logo_alt || `${displayLabel(org.display_name)} logo`}
                  variant="logo"
                  orgName={displayLabel(org.display_name)}
                  className="w-full h-full object-contain"
                />
              </div>
            )}

            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="chip-info text-xs font-semibold px-2.5 py-1 rounded-md">
                  {org.type === 'AGENCY' ? 'Staffing Agency' : 'Direct Employer'}
                </span>
              {org.status === 'VERIFIED' ? (
                  <VerifiedBadge scope={org.verification_scope} />
                ) : (
                  <span className="chip-warning text-xs font-semibold px-2.5 py-1 rounded-md">
                    Verification Status: {org.status}
                  </span>
                )}
              </div>

              <h1 className="text-3xl font-bold flex items-center gap-2.5">
                {!brand && <Building2 className="w-7 h-7 text-[var(--primary)]" aria-hidden="true" />}
                {displayLabel(org.display_name)}
              </h1>
              <p className="text-xs text-[var(--text-secondary)]">Legal Entity: {displayLabel(org.legal_name)}</p>
            </div>
          </div>

          {overviewEn && <p className="text-base text-[var(--text-strong)] whitespace-pre-line">{overviewEn}</p>}
          {overviewHi && <p className="text-sm text-[var(--text-secondary)] whitespace-pre-line">{overviewHi}</p>}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {activeJobs.length > 0 && (
              <a href="#openings" className="btn-primary">
                View open jobs ({activeJobs.length})
              </a>
            )}
            {org.website && (
              <a
                href={org.website}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--primary)] hover:underline"
              >
                <Globe className="w-4 h-4" aria-hidden="true" />
                {org.website}
              </a>
            )}
          </div>
        </div>
      </section>

      <div className="public-detail-layout">
        <div className="public-detail-main">
          {/* Active Roles */}
          <section id="openings" className="space-y-3">
            <h2 className="font-bold text-xl">Active Openings ({activeJobs.length})</h2>
            {activeJobs.length === 0 ? (
              <div className="card p-5 text-sm text-[var(--text-secondary)]">No active jobs right now.</div>
            ) : (
              <div className="grid gap-3">
                {activeJobs.map((j: any) => (
                  <div key={j.id} className="card company-opening p-5">
                    <div>
                      <h3 className="font-bold text-lg">
                        <Link href={`/jobs/${j.public_slug}`} className="hover:underline">
                          {displayLabel(j.title)}
                        </Link>
                      </h3>
                      <div className="text-base font-bold tabular-nums text-[var(--primary)] mt-1">
                        {formatInrMinor(j.fixed_pay_min_minor, j.fixed_pay_max_minor, j.pay_period, 'en')}
                      </div>
                      <div className="text-xs text-[var(--text-secondary)] mt-1">
                        {j.shift_details} · {j.work_mode} · {j.openings} openings
                      </div>
                    </div>
                    <Link href={`/jobs/${j.public_slug}`} className="btn-secondary text-sm w-fit">
                      View Terms & Apply
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Published Brand Projects (omitted if empty) */}
          {projects.length > 0 && (
            <section className="card p-5 sm:p-6 space-y-4">
              <h2 className="font-bold text-xl flex items-center gap-2">
                <FolderKanban className="w-5 h-5 text-[var(--primary)]" aria-hidden="true" />
                Projects & Work Highlights
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {projects.map((p) => (
                  <article
                    key={p.id || p.title}
                    className="rounded-[12px] border border-[var(--border-decorative)] overflow-hidden bg-[var(--surface-alt)] flex flex-col"
                  >
                    {p.image_url && (
                      <div className="aspect-[16/9] w-full overflow-hidden bg-[var(--surface)]">
                        <BrandImage
                          src={p.image_url}
                          alt={p.image_alt || p.title}
                          variant="project"
                          className="w-full h-full object-cover"
                        />
                      </div>
                    )}
                    <div className="p-4 space-y-1.5 flex-1">
                      <h3 className="font-bold text-base text-[var(--text-strong)]">{displayLabel(p.title)}</h3>
                      {p.description && <p className="text-sm text-[var(--text-secondary)]">{p.description}</p>}
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}

          {/* Published Culture Highlights (omitted if empty) */}
          {culture.length > 0 && (
            <section className="card p-5 sm:p-6 space-y-4">
              <h2 className="font-bold text-xl flex items-center gap-2">
                <HeartHandshake className="w-5 h-5 text-[var(--primary)]" aria-hidden="true" />
                Workplace Culture
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {culture.map((item) => (
                  <div
                    key={item.id || item.title}
                    className="p-4 rounded-[12px] bg-[var(--surface-alt)] border border-[var(--border-decorative)] space-y-1"
                  >
                    {item.title && <h3 className="font-bold text-sm text-[var(--text-strong)]">{displayLabel(item.title)}</h3>}
                    {item.description && <p className="text-xs sm:text-sm text-[var(--text-secondary)]">{item.description}</p>}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Published Benefits & Growth Opportunities (each omitted if empty) */}
          {(benefits.length > 0 || growth.length > 0) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {benefits.length > 0 && (
                <section className="card p-5 space-y-3">
                  <h2 className="font-bold text-lg flex items-center gap-2">
                    <Gift className="w-5 h-5 text-[var(--primary)]" aria-hidden="true" />
                    Benefits & Support
                  </h2>
                  <ul className="space-y-2">
                    {benefits.map((b, idx) => (
                      <li key={idx} className="flex items-start gap-2 text-sm text-[var(--text-strong)]">
                        <CheckCircle2 className="w-4 h-4 text-[var(--success-text)] shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{b}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {growth.length > 0 && (
                <section className="card p-5 space-y-3">
                  <h2 className="font-bold text-lg flex items-center gap-2">
                    <TrendingUp className="w-5 h-5 text-[var(--primary)]" aria-hidden="true" />
                    Growth Opportunities
                  </h2>
                  <ul className="space-y-2">
                    {growth.map((g, idx) => (
                      <li key={idx} className="flex items-start gap-2 text-sm text-[var(--text-strong)]">
                        <TrendingUp className="w-4 h-4 text-[var(--primary)] shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{g}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}

          {/* Published Company Video (poster/link first, no autoplay; omitted if empty) */}
          {brand?.video && (
            <section className="card p-5 sm:p-6 space-y-3">
              <h2 className="font-bold text-xl">Inside {displayLabel(org.display_name)}</h2>
              <BrandVideoCard video={brand.video} orgName={displayLabel(org.display_name)} />
            </section>
          )}
        </div>

        <aside className="public-detail-aside" aria-label="Company information">
          {/* Hiring Activity Metrics */}
          <section className="card p-5">
            <h2 className="font-bold text-lg mb-2">Hiring Activity & Responsiveness</h2>
            {metrics?.eligible ? (
              <div className="flex flex-wrap gap-6 text-sm">
                <div>
                  <div className="text-2xl font-bold tabular-nums text-[var(--primary)]">{metrics.response_rate_pct}%</div>
                  <div className="text-xs text-[var(--text-secondary)]">Employer response rate (n={metrics.sample_size})</div>
                </div>
                <div>
                  <div className="text-2xl font-bold tabular-nums">{activeJobs.length}</div>
                  <div className="text-xs text-[var(--text-secondary)]">Active verified openings</div>
                </div>
              </div>
            ) : (
              <p className="text-sm text-[var(--text-secondary)]">
                {metrics?.note || 'Metrics display once minimum application sample is reached.'}
              </p>
            )}
          </section>

          {/* Branches */}
          <section className="card p-5 space-y-3">
            <h2 className="font-bold text-lg">Worksite Branches</h2>
            {branches.length === 0 ? (
              <p className="text-sm text-[var(--text-secondary)]">No public branches listed.</p>
            ) : (
              <div className="grid gap-3">
                {branches.map((b: any) => (
                  <div key={b.id} className="p-3.5 rounded-[12px] bg-[var(--surface-alt)] text-sm">
                    <div className="font-semibold flex items-center gap-1.5">
                      <MapPin className="w-4 h-4 text-[var(--primary)]" aria-hidden="true" />
                      {b.label}
                    </div>
                    <div className="text-xs text-[var(--text-secondary)] mt-1">
                      {b.public_landmark} · {b.locality_name ? `${b.locality_name}, ` : ''}
                      {b.city_name}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}





