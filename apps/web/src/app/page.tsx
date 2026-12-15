'use client';

import { workspaceRole } from '@/lib/workspace-role';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowRight,
  Building2,
  FileText,
  MapPin,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { useApp } from '@/lib/auth-context';
import { dict } from '@/lib/i18n';
import { apiFetch } from '@/lib/api';
import { JobCard } from '@/components/JobCard';

export default function HomePage() {
  const { me, locale } = useApp();
  const router = useRouter();
  const t = dict[locale];
  const hi = locale === 'hi';
  const role = workspaceRole(me);

  const [query, setQuery] = useState('');
  const [city, setCity] = useState('');
  const [jobs, setJobs] = useState<any[]>([]);
  const [cities, setCities] = useState<any[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [jobsUnavailable, setJobsUnavailable] = useState(false);

  useEffect(() => {
    let current = true;
    Promise.all([
      apiFetch('/jobs').catch(() => null),
      apiFetch('/taxonomy/cities').catch(() => ({ cities: [] })),
      apiFetch('/taxonomy/roles').catch(() => ({ roles: [] })),
    ]).then(([jData, cData, rData]) => {
      if (!current) return;
      setJobs(jData?.items || []);
      setJobsUnavailable(jData === null);
      setCities(cData.cities || []);
      setRoles(rData.roles || []);
      setLoading(false);
    });
    return () => {
      current = false;
    };
  }, []);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const params = new URLSearchParams();
    if (query.trim()) params.set('query', query.trim());
    if (city) params.set('city', city);
    router.push(`/jobs?${params.toString()}`);
  };

  return (
    <div className="market-home">
      <section className="market-hero">
        <div className="market-wrap portal-hero">
          <div className="market-intro">
            <div className="market-trust"><ShieldCheck size={17} aria-hidden="true" />{hi ? 'उम्मीदवारों से कोई शुल्क नहीं' : 'Zero fees for job seekers'}</div>
            <h1>{hi ? 'अपनी अगली नौकरी खोजें' : 'Find your next job'}</h1>
            <p>{hi ? 'आवेदन से पहले वेतन, शिफ़्ट और स्थान जानें।' : 'See pay, shifts and locations before applying.'}</p>

            <form onSubmit={handleSearch} role="search" className="market-search">
              <label htmlFor="home-search-query">
                <Search size={20} aria-hidden="true" />
                <span className="sr-only">{t.searchPlaceholder}</span>
                <input id="home-search-query" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={hi ? 'पद या कौशल खोजें' : 'Job title or skill'} />
              </label>
              <label htmlFor="home-search-city">
                <MapPin size={19} aria-hidden="true" />
                <span className="sr-only">{hi ? 'शहर' : 'City'}</span>
                <select id="home-search-city" value={city} onChange={(e) => setCity(e.target.value)}>
                  <option value="">{t.cityAll}</option>
                  {cities.map((item) => <option key={item.id} value={item.slug}>{hi ? item.name_hi || item.name : item.name}</option>)}
                </select>
              </label>
              <button type="submit">{t.searchBtn}<ArrowRight size={17} aria-hidden="true" /></button>
            </form>
            {roles.length > 0 && (
              <nav className="portal-role-links" aria-label={hi ? 'लोकप्रिय भूमिकाएँ' : 'Popular roles'}>
                <span>{hi ? 'लोकप्रिय' : 'Popular'}</span>
                {roles.slice(0, 4).map((item) => (
                  <Link key={item.id} href={`/jobs?role=${encodeURIComponent(item.slug)}`}>
                    {hi ? item.label_hi || item.label_en : item.label_en}
                  </Link>
                ))}
              </nav>
            )}

          </div>

        </div>
      </section>

      <div className="market-wrap market-content">
        {/* FRESH VERIFIED OPENINGS */}
        <section aria-labelledby="active-jobs-heading" className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 id="active-jobs-heading" className="market-section-title">
                {hi ? 'ताज़ा सत्यापित नौकरियाँ' : 'Open jobs'}
              </h2>
            </div>
            <Link href="/jobs" className="btn-secondary text-sm">
              <span>{hi ? 'सभी नौकरियाँ देखें' : 'Browse all jobs'}</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="card p-6 h-48 animate-pulse bg-[var(--surface-subtle)]" />
              ))}
            </div>
          ) : jobs.length === 0 ? (
            <div className="card p-8 text-center text-sm text-[var(--text-secondary)]">
              {jobsUnavailable
                ? (hi ? 'नौकरियाँ लोड नहीं हो सकीं।' : 'Job listings could not be loaded.')
                : (hi ? 'फ़िलहाल कोई सक्रिय नौकरी उपलब्ध नहीं है।' : 'No active openings found right now.')}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {jobs.slice(0, 6).map((job) => (
                <JobCard key={job.id} job={job} locale={locale} />
              ))}
            </div>
          )}
        </section>

        {/* EXPLORE BY CITY & LOCALITY */}
        <section aria-labelledby="cities-heading" className="space-y-4">
          <div className="flex items-end justify-between gap-4">
            <div>
              <h2 id="cities-heading" className="market-section-title">
                {hi ? 'शहर और क्षेत्र के अनुसार नौकरियाँ' : 'Jobs by city'}
              </h2>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {cities.map((c) => (
              <Link
                key={c.id}
                href={`/jobs?city=${c.slug}`}
                className="card card-interactive p-5 flex items-start justify-between gap-3 group"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center gap-2 font-bold text-base text-[var(--text-strong)] group-hover:text-[var(--primary)] transition-colors">
                    <span className="w-8 h-8 rounded-[10px] bg-[var(--primary-soft)] text-[var(--primary)] inline-flex items-center justify-center shrink-0">
                      <MapPin className="w-4 h-4" aria-hidden="true" />
                    </span>
                    <span>{hi ? c.name_hi : c.name}</span>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed pl-10">
                    {(c.localities || [])
                      .map((l: any) => (hi ? l.name_hi : l.name))
                      .join(' · ')}
                  </p>
                </div>
                <ArrowRight className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--primary)] group-hover:translate-x-0.5 transition-all shrink-0 mt-2" />
              </Link>
            ))}
          </div>
        </section>

        {role !== 'admin' && (
          <nav className="home-shortcuts" aria-label={hi ? 'और विकल्प' : 'More options'}>
            {(role === 'candidate' || role === 'guest') && (
              <Link href="/profile">
                <FileText size={20} aria-hidden="true" />
                <span>{hi ? 'रिज़्यूमे बनाएं' : 'Build a resume'}</span>
                <ArrowRight size={17} aria-hidden="true" />
              </Link>
            )}
            {(role === 'employer' || role === 'guest') && (
              <Link href="/employer">
                <Building2 size={20} aria-hidden="true" />
                <span>{hi ? 'भर्ती करें' : 'Hire talent'}</span>
                <ArrowRight size={17} aria-hidden="true" />
              </Link>
            )}
          </nav>
        )}
      </div>
    </div>
  );
}












