'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { BadgeCheck, FileCheck2, Filter, Scale, Search, X } from 'lucide-react';
import { useApp } from '@/lib/auth-context';
import { dict, formatInrMinor } from '@/lib/i18n';
import { apiFetch } from '@/lib/api';
import { JobCard } from '@/components/JobCard';

function JobsSearchInner() {
  const { locale, announce } = useApp();
  const t = dict[locale];
  const searchParams = useSearchParams();

  const [query, setQuery] = useState(searchParams.get('query') || '');
  const [submittedQuery, setSubmittedQuery] = useState(query);
  const [city, setCity] = useState(searchParams.get('city') || '');
  const [locality, setLocality] = useState(searchParams.get('locality') || '');
  const [radiusKm, setRadiusKm] = useState(searchParams.get('radius_km') || '');
  const [role, setRole] = useState(searchParams.get('role') || '');
  const [shift, setShift] = useState('');
  const [workMode, setWorkMode] = useState('');
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [noResumeOnly, setNoResumeOnly] = useState(false);
  const [sort, setSort] = useState('relevance');
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const [jobs, setJobs] = useState<any[]>([]);
  const [cities, setCities] = useState<any[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [searchRevision, setSearchRevision] = useState(0);
  const [compareList, setCompareList] = useState<any[]>([]);
  const [showCompareModal, setShowCompareModal] = useState(false);
  const compareDialog = useRef<HTMLDialogElement>(null);
  const activeFilterCount = [city, locality, radiusKm, role, shift, workMode, verifiedOnly, noResumeOnly].filter(Boolean).length;

  const resetFilters = () => {
    setCity('');
    setLocality('');
    setRadiusKm('');
    setRole('');
    setShift('');
    setWorkMode('');
    setVerifiedOnly(false);
    setNoResumeOnly(false);
  };

  useEffect(() => {
    const dialog = compareDialog.current;
    if (showCompareModal && dialog && !dialog.open) dialog.showModal();
  }, [showCompareModal]);

  useEffect(() => {
    Promise.all([
      apiFetch('/taxonomy/cities').catch(() => ({ cities: [] })),
      apiFetch('/taxonomy/roles').catch(() => ({ roles: [] })),
    ]).then(([cData, rData]) => {
      setCities(cData.cities || []);
      setRoles(rData.roles || []);
    });
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setSubmittedQuery(query), 250);
    return () => window.clearTimeout(timer);
  }, [query, searchRevision]);

  const loadJobs = useCallback(async (isCurrent: () => boolean) => {
    setLoading(true);
    setLoadFailed(false);
    const params = new URLSearchParams();
    if (submittedQuery.trim()) params.set('query', submittedQuery.trim());
    if (city) params.set('city', city);
    if (locality) params.set('locality', locality);
    if (radiusKm) params.set('radius_km', radiusKm);
    if (role) params.set('role', role);
    if (shift) params.set('shift', shift);
    if (workMode) params.set('work_mode', workMode);
    if (verifiedOnly) params.set('verified_only', 'true');
    if (noResumeOnly) params.set('resume_required', 'false');
    if (sort) params.set('sort', sort);

    try {
      const data = await apiFetch(`/jobs?${params.toString()}`);
      if (!isCurrent()) return;
      setJobs(data.items || []);
      announce(`Found ${(data.items || []).length} open jobs`);
    } catch {
      if (isCurrent()) {
        setJobs([]);
        setLoadFailed(true);
      }
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [submittedQuery, city, locality, radiusKm, role, shift, workMode, verifiedOnly, noResumeOnly, sort, announce]);

  useEffect(() => {
    let current = true;
    void loadJobs(() => current);
    return () => {
      current = false;
    };
  }, [loadJobs, searchRevision]);

  const toggleCompare = (job: any) => {
    setCompareList((prev) => {
      if (prev.some((j) => j.id === job.id)) return prev.filter((j) => j.id !== job.id);
      if (prev.length >= 3) return prev;
      return [...prev, job];
    });
  };

  const selectedCityObj = cities.find((c) => c.slug === city);
  const localities = selectedCityObj ? selectedCityObj.localities : cities.flatMap((c) => c.localities || []);

  const filterForm = (
    <div className="space-y-4">
      <div>
        <label htmlFor="filter-city" className="block text-sm font-semibold mb-1">
          {locale === 'hi' ? 'शहर' : 'City'}
        </label>
        <select
          id="filter-city"
          value={city}
          onChange={(e) => {
            setCity(e.target.value);
            setLocality('');
            setRadiusKm('');
          }}
          className="input-field"
        >
          <option value="">{t.cityAll}</option>
          {cities.map((c) => (
            <option key={c.id} value={c.slug}>
              {locale === 'hi' ? c.name_hi : c.name}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="filter-locality" className="block text-sm font-semibold mb-1">
          {locale === 'hi' ? 'क्षेत्र / लोकैलिटी' : 'Starting Locality'}
        </label>
        <select id="filter-locality" value={locality} onChange={(e) => {
          setLocality(e.target.value);
          if (!e.target.value) setRadiusKm('');
        }} className="input-field">
          <option value="">{locale === 'hi' ? 'सभी क्षेत्र' : 'Any Locality'}</option>
          {localities.map((l: any) => (
            <option key={l.id} value={l.slug}>
              {locale === 'hi' ? l.name_hi : l.name}
            </option>
          ))}
        </select>
      </div>

      {locality && (
        <div>
          <label htmlFor="filter-radius" className="block text-sm font-semibold mb-1">
            {locale === 'hi' ? 'अधिकतम दूरी (किमी)' : 'Max Radius (km)'}
          </label>
          <select id="filter-radius" value={radiusKm} onChange={(e) => setRadiusKm(e.target.value)} className="input-field">
            <option value="">Any distance</option>
            <option value="5">Within 5 km</option>
            <option value="10">Within 10 km</option>
            <option value="20">Within 20 km</option>
          </select>
        </div>
      )}

      <div>
        <label htmlFor="filter-role" className="block text-sm font-semibold mb-1">
          {locale === 'hi' ? 'रोल' : 'Role'}
        </label>
        <select id="filter-role" value={role} onChange={(e) => setRole(e.target.value)} className="input-field">
          <option value="">{locale === 'hi' ? 'सभी रोल' : 'All Roles'}</option>
          {roles.map((r) => (
            <option key={r.id} value={r.slug}>
              {locale === 'hi' ? r.label_hi : r.label_en}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="filter-shift" className="block text-sm font-semibold mb-1">
          {t.shift}
        </label>
        <select id="filter-shift" value={shift} onChange={(e) => setShift(e.target.value)} className="input-field">
          <option value="">All Shifts</option>
          <option value="DAY">Day Shift</option>
          <option value="NIGHT">Night Shift</option>
          <option value="ROTATIONAL">Rotational</option>
          <option value="FLEXIBLE">Flexible</option>
        </select>
      </div>

      <div>
        <label htmlFor="filter-workmode" className="block text-sm font-semibold mb-1">
          {t.workMode}
        </label>
        <select id="filter-workmode" value={workMode} onChange={(e) => setWorkMode(e.target.value)} className="input-field">
          <option value="">All Modes</option>
          <option value="ONSITE">On-site</option>
          <option value="HYBRID">Hybrid</option>
          <option value="REMOTE">Remote</option>
          <option value="FIELD">Field</option>
        </select>
      </div>

    </div>
  );

  return (
    <div className="market-wrap py-8 space-y-6">
      <header className="job-search-header">
        <h1>{locale === 'hi' ? 'नौकरियाँ खोजें' : 'Find jobs'}</h1>
        <p>{locale === 'hi' ? 'वेतन, शिफ़्ट और काम की जगह के आधार पर नौकरियाँ देखें।' : 'Pay, shifts and location upfront.'}</p>

        <div className="job-search-toolbar">
          <form role="search" className="flex-1 flex gap-2 min-w-0" onSubmit={(event) => {
            event.preventDefault();
            setSubmittedQuery(query);
            setSearchRevision((revision) => revision + 1);
          }}>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t.searchPlaceholder}
              aria-label={t.searchPlaceholder}
              className="input-field border-transparent shadow-none bg-[var(--surface-subtle)]"
            />
            <button type="submit" aria-label={t.searchBtn} className="btn-primary shrink-0 rounded-[12px]">
              <Search className="w-4 h-4" aria-hidden="true" />
              <span className="hidden sm:inline">{t.searchBtn}</span>
            </button>
          </form>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setMobileFiltersOpen((v) => !v)}
              aria-expanded={mobileFiltersOpen}
              aria-controls="job-filters"
              className="btn-secondary lg:hidden"
            >
              <Filter className="w-4 h-4" aria-hidden="true" />
              {t.filters}{activeFilterCount > 0 && <span className="filter-count">{activeFilterCount}</span>}
            </button>

            <select
              aria-label={t.sortBy}
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              className="input-field w-auto border-transparent shadow-none bg-[var(--surface-subtle)] font-semibold text-sm"
            >
              <option value="relevance">{t.sortRelevance}</option>
              <option value="freshness">{t.sortFreshness}</option>
              <option value="pay">{t.sortPay}</option>
              <option value="distance">{t.sortDistance}</option>
            </select>
          </div>
        </div>
        <div className="portal-quick-filters" role="group" aria-label={locale === 'hi' ? 'त्वरित फ़िल्टर' : 'Quick filters'}>
          <button type="button" aria-pressed={verifiedOnly} onClick={() => setVerifiedOnly(!verifiedOnly)}>
            <BadgeCheck size={17} aria-hidden="true" />{t.verifiedOnly}
          </button>
          <button type="button" aria-pressed={noResumeOnly} onClick={() => setNoResumeOnly(!noResumeOnly)}>
            <FileCheck2 size={17} aria-hidden="true" />{t.noResumeOnly}
          </button>
          {activeFilterCount > 0 && (
            <button type="button" className="portal-reset" onClick={resetFilters}>
              <X size={15} aria-hidden="true" />{locale === 'hi' ? 'फ़िल्टर हटाएँ' : 'Clear filters'}
            </button>
          )}
        </div>
      </header>

      {/* Compare Tray */}
      {compareList.length > 0 && (
        <div className="comparison-tray">
          <div className="text-sm font-semibold flex items-center gap-2">
            <Scale className="w-4 h-4" aria-hidden="true" />
            <span>
              {t.compareJobs} ({compareList.length}/3)
            </span>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => setShowCompareModal(true)} className="btn-primary text-xs">
              Compare selected
            </button>
            <button type="button" onClick={() => setCompareList([])} className="btn-secondary text-xs">
              Clear
            </button>
          </div>
        </div>
      )}

      {/* Main Split Layout: Desktop Side Rail + Results */}
      <div className="job-results-layout">
        <aside id="job-filters" className={`${mobileFiltersOpen ? 'block' : 'hidden'} lg:block card p-5 h-fit lg:sticky lg:top-24`}>
          <div className="flex items-center gap-2 mb-4">
            <Filter size={17} className="text-[var(--primary)]" aria-hidden="true" />
            <h2 className="font-bold text-lg">{t.filters}</h2>
          </div>
          {filterForm}
        </aside>

        <section className="min-w-0 space-y-4" aria-busy={loading}>
          <div className="portal-results-heading">
            <h2>{locale === 'hi' ? 'खोज के नतीजे' : 'Search results'}</h2>
            <span role="status">
              {loading ? (locale === 'hi' ? 'खोज जारी है…' : 'Searching…') :
                !loadFailed && `${jobs.length} ${locale === 'hi' ? 'नौकरियाँ' : jobs.length === 1 ? 'job' : 'jobs'}`}
            </span>
          </div>

          {loadFailed ? (
            <div role="alert" className="card p-8 text-center space-y-3">
              <p>{locale === 'hi' ? 'नौकरियाँ लोड नहीं हो सकीं।' : 'Job listings could not be loaded.'}</p>
              <button type="button" className="btn-secondary" onClick={() => setSearchRevision((revision) => revision + 1)}>
                {locale === 'hi' ? 'फिर कोशिश करें' : 'Try again'}
              </button>
            </div>
          ) : !loading && jobs.length === 0 ? (
            <div className="card p-8 text-center space-y-2">
              <p className="font-semibold text-[var(--text-strong)]">
                {locale === 'hi' ? 'कोई मिलती-जुलती नौकरी नहीं मिली' : 'No matching jobs'}
              </p>
              <p className="text-sm text-[var(--text-secondary)]">
                {locale === 'hi'
                  ? 'कृपया फ़िल्टर हटाकर या हिंदी/अंग्रेज़ी में दूसरा कीवर्ड खोजें।'
                  : 'Try another keyword or clear your filters.'}
              </p>
            </div>
          ) : (
            <div className="job-results-list">
              {jobs.map((job) => (
                <JobCard
                  key={job.id}
                  job={job}
                  locale={locale}
                  variant="featured"
                  showPayTag
                  onCompareToggle={toggleCompare}
                  isCompared={compareList.some((j) => j.id === job.id)}
                />
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Compare Modal (Up to 3 Roles) */}
      {showCompareModal && (
        <dialog
          ref={compareDialog}
          aria-label="Job comparison"
          onClose={() => setShowCompareModal(false)}
          className="card m-auto w-[calc(100%_-_2rem)] max-w-5xl max-h-[85vh] overflow-auto p-4 sm:p-6 text-[var(--text-strong)] backdrop:bg-black/55"
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold">{t.compareJobs}</h2>
              <button type="button" onClick={() => compareDialog.current?.close()} className="btn-secondary px-3" aria-label={locale === 'hi' ? 'तुलना बंद करें' : 'Close comparison'}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-x-auto" tabIndex={0} aria-label={t.compareJobs}>
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border-decorative)]">
                    <th className="text-left p-2.5">Term</th>
                    {compareList.map((j) => (
                      <th key={j.id} className="text-left p-2.5 font-bold">
                        <Link href={`/jobs/${j.public_slug}`} className="text-[var(--primary)] hover:underline">
                          {locale === 'hi' && j.title_hi ? j.title_hi : j.title}
                        </Link>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-decorative)]">
                  <tr>
                    <td className="p-2.5 font-semibold">{t.fixedPay}</td>
                    {compareList.map((j) => (
                      <td key={j.id} className="p-2.5 tabular-nums font-semibold">
                        {formatInrMinor(j.fixed_pay_min_minor, j.fixed_pay_max_minor, j.pay_period, locale)}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="p-2.5 font-semibold">{t.shift}</td>
                    {compareList.map((j) => (
                      <td key={j.id} className="p-2.5">{j.shift_details}</td>
                    ))}
                  </tr>
                  <tr>
                    <td className="p-2.5 font-semibold">{t.weeklyOffs}</td>
                    {compareList.map((j) => (
                      <td key={j.id} className="p-2.5">{j.weekly_offs}</td>
                    ))}
                  </tr>
                  <tr>
                    <td className="p-2.5 font-semibold">{t.workMode}</td>
                    {compareList.map((j) => (
                      <td key={j.id} className="p-2.5">{j.work_mode}</td>
                    ))}
                  </tr>
                  <tr>
                    <td className="p-2.5 font-semibold">Resume</td>
                    {compareList.map((j) => (
                      <td key={j.id} className="p-2.5">{j.apply_mode}</td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </dialog>
      )}
    </div>
  );
}

export default function JobsPage() {
  return (
    <Suspense fallback={<div className="max-w-7xl mx-auto p-6">Loading jobs...</div>}>
      <JobsSearchInner />
    </Suspense>
  );
}



