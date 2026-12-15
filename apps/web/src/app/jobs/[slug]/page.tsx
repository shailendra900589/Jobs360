import { displayLabel } from '@/lib/display-label';
import { searchSiteUrl } from '@/lib/search-site';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SERVER_API_URL } from '@/lib/api';
import { resolveAbsoluteSeoImageUrl } from '@/lib/brand';
import { JobDetailClient } from './JobDetailClient';

async function fetchJob(slug: string) {
  const res = await fetch(`${SERVER_API_URL}/jobs/${encodeURIComponent(slug)}`, { cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('Job service unavailable');
  return res.json();
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const data = await fetchJob(slug);
  if (!data?.job) {
    return { title: 'Job Not Found | KaamSetu' };
  }
  const siteUrl = searchSiteUrl() || 'http://localhost:3000';
  const brand = data.company_brand || null;
  const ogImageUrl = resolveAbsoluteSeoImageUrl(
    brand?.cover_image_url || brand?.logo_url || data.job.hiring_org_logo_url,
    siteUrl,
  );
  const ogImageAlt =
    brand?.cover_image_alt ||
    brand?.logo_alt ||
    `${displayLabel(data.job.title)} at ${displayLabel(data.job.hiring_org_name)}`;
  const description = (brand && data.job.brand_intro?.trim()
    ? `${data.job.brand_intro.trim()} ${data.job.description}`
    : data.job.description
  ).slice(0, 155);

  return {
    title: `${displayLabel(data.job.title)} at ${displayLabel(data.job.hiring_org_name)} | KaamSetu`,
    description,
    robots: { index: Boolean(searchSiteUrl() && data.job.search_indexable), follow: true },
    alternates: { canonical: `${siteUrl}/jobs/${slug}` },
    openGraph: {
      title: `${displayLabel(data.job.title)} at ${displayLabel(data.job.hiring_org_name)}`,
      description,
      url: `${siteUrl}/jobs/${slug}`,
      type: 'website',
      ...(ogImageUrl ? { images: [{ url: ogImageUrl, alt: ogImageAlt }] } : {}),
    },
    ...(ogImageUrl
      ? {
          twitter: {
            card: 'summary_large_image',
            title: `${displayLabel(data.job.title)} at ${displayLabel(data.job.hiring_org_name)}`,
            description,
            images: [ogImageUrl],
          },
        }
      : {}),
  };
}

export default async function JobDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const data = await fetchJob(slug);
  if (!data?.job) {
    notFound();
  }

  const job = data.job;
  const firstSite = data.sites?.[0];
  const siteUrl = searchSiteUrl() || 'http://localhost:3000';
  const isEligibleForSchema = Boolean(searchSiteUrl() && job.search_indexable);
  const schemaDescription =
    data.company_brand && job.brand_intro?.trim()
      ? `${job.brand_intro.trim()}\n\n${job.description}`
      : job.description;
  const validLogoUrl = resolveAbsoluteSeoImageUrl(job.hiring_org_logo_url, siteUrl);

  // Section 09: JobPosting JSON-LD only on eligible active pages with visible matching fields
  const jsonLd = isEligibleForSchema
    ? {
        '@context': 'https://schema.org',
        '@type': 'JobPosting',
        title: displayLabel(job.title),
        description: schemaDescription,
        datePosted: job.first_published_at || job.published_at,
        ...(job.expires_at ? { validThrough: job.expires_at } : {}),
        employmentType: ({ CONTRACT: 'CONTRACTOR', INTERNSHIP: 'INTERN', APPRENTICESHIP: 'INTERN' } as Record<string, string>)[job.employment_type] || job.employment_type,
        hiringOrganization: {
          '@type': 'Organization',
          name: displayLabel(job.hiring_org_name),
          ...(validLogoUrl ? { logo: validLogoUrl } : {}),
        },
        ...(job.work_mode === 'REMOTE'
          ? { jobLocationType: 'TELECOMMUTE', applicantLocationRequirements: { '@type': 'Country', name: 'India' } }
          : firstSite
            ? {
                jobLocation: {
                  '@type': 'Place',
                  address: {
                    '@type': 'PostalAddress',
                    addressLocality: firstSite.city_name,

                    addressCountry: 'IN',
                  },
                },
              }
            : {}),
        ...(job.pay_employer_declared && job.pay_basis === 'GROSS' && job.pay_period &&
          (job.fixed_pay_min_minor != null || job.fixed_pay_max_minor != null)
          ? {
              baseSalary: {
                '@type': 'MonetaryAmount',
                currency: job.currency || 'INR',
                value: {
                  '@type': 'QuantitativeValue',
                  ...(job.fixed_pay_min_minor != null ? { minValue: Number(job.fixed_pay_min_minor) / 100 } : {}),
                  ...(job.fixed_pay_max_minor != null ? { maxValue: Number(job.fixed_pay_max_minor) / 100 } : {}),
                  unitText:
                    job.pay_period === 'MONTHLY'
                      ? 'MONTH'
                      : job.pay_period === 'ANNUAL'
                        ? 'YEAR'
                        : job.pay_period === 'DAILY'
                          ? 'DAY'
                          : 'HOUR',
                },
              },
            }
          : {}),
      }
    : null;

  return (
    <>
      {jsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
        />
      )}
      <JobDetailClient initialData={data} />
    </>
  );
}


