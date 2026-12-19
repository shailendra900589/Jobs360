'use client';

import { workspaceRole } from '@/lib/workspace-role';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import Link from 'next/link';
import {
  ArrowRight,
  BadgeCheck,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  ChevronLeft,
  ChevronRight,
  MapPin,
  Search,
  ShieldCheck,
  UsersRound,
} from 'lucide-react';
import { useApp } from '@/lib/auth-context';
import { dict } from '@/lib/i18n';
import { apiFetch } from '@/lib/api';
import { JobCard } from '@/components/JobCard';

const CITY_IMAGES: Record<string, string> = {
  bengaluru:
    'https://images.unsplash.com/photo-1596176530529-78163a4f7af2?auto=format&fit=crop&w=900&q=82',
  'delhi-ncr':
    'https://images.unsplash.com/photo-1587474260584-136574528ed5?auto=format&fit=crop&w=900&q=82',
  mumbai:
    'https://images.unsplash.com/photo-1570168007204-dfb528c6958f?auto=format&fit=crop&w=900&q=82',
};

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
  const [loading, setLoading] = useState(true);
  const [jobsUnavailable, setJobsUnavailable] = useState(false);
  const [canScrollJobsPrevious, setCanScrollJobsPrevious] = useState(false);
  const [canScrollJobsNext, setCanScrollJobsNext] = useState(false);
  const [journeyAudience, setJourneyAudience] = useState<'candidate' | 'employer'>('candidate');
  const jobsTrackRef = useRef<HTMLDivElement>(null);
  const typedText = hi ? 'यहीं से शुरू' : 'Starts Here';

  useEffect(() => {
    let current = true;
    Promise.all([
      apiFetch('/jobs').catch(() => null),
      apiFetch('/taxonomy/cities').catch(() => ({ cities: [] })),
    ]).then(([jData, cData]) => {
      if (!current) return;
      setJobs(jData?.items || []);
      setJobsUnavailable(jData === null);
      setCities(cData.cities || []);
      setLoading(false);
    });
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    const track = jobsTrackRef.current;
    if (!track) return;

    const updateScrollControls = () => {
      setCanScrollJobsPrevious(track.scrollLeft > 2);
      setCanScrollJobsNext(track.scrollLeft + track.clientWidth < track.scrollWidth - 2);
    };

    updateScrollControls();
    track.addEventListener('scroll', updateScrollControls, { passive: true });
    window.addEventListener('resize', updateScrollControls);
    return () => {
      track.removeEventListener('scroll', updateScrollControls);
      window.removeEventListener('resize', updateScrollControls);
    };
  }, [jobs, loading]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const params = new URLSearchParams();
    if (query.trim()) params.set('query', query.trim());
    if (city) params.set('city', city);
    router.push(`/jobs?${params.toString()}`);
  };

  const scrollJobs = (direction: -1 | 1) => {
    const track = jobsTrackRef.current;
    if (track) track.scrollBy({ left: direction * track.clientWidth, behavior: 'smooth' });
  };

  return (
    <div className="market-home">
      <section className="market-hero">
        <div className="market-wrap portal-hero">
          <div className="market-intro">
            <h1>
              <span>{hi ? 'आपका अगला करियर' : 'Your Next Career'}</span>
              <span className="hero-typed-line">
                <span className="hero-typed-text" aria-hidden="true">{typedText}</span>
                <span className="sr-only">
                  {hi ? 'यहीं से शुरू' : 'Starts Here'}
                </span>
              </span>
            </h1>
            <p>
              {hi
                ? 'आवेदन से पहले वेतन, शिफ़्ट और आने-जाने की जानकारी साफ़-साफ़ देखें।'
                : 'Know the pay, shift and commute details before you apply.'}
            </p>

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
            <div className="market-trust">
              <ShieldCheck size={17} aria-hidden="true" />
              {hi ? 'उम्मीदवारों से कोई शुल्क नहीं' : 'Zero fees for job seekers'}
            </div>
          </div>

          <aside className="hero-illustration" aria-label={hi ? 'कामसेतु पर नौकरी खोजें' : 'Find your next role on KaamSetu'}>
            <Image
              className="hero-professional-photo"
              fill
              unoptimized
              priority
              src="/hero-job-search.png"
              alt={hi ? 'नौकरी खोजने और करियर में आगे बढ़ने वाले लोगों का चित्रण' : 'Illustration of job seekers finding opportunities and progressing in their careers'}
            />
          </aside>
        </div>
      </section>

      <div className="market-wrap market-content">
        <section className="home-trust-ribbon" aria-label={hi ? 'कामसेतु की खास बातें' : 'KaamSetu commitments'}>
          <div className="home-trust-item">
            <span className="home-trust-icon home-trust-icon-green"><ShieldCheck size={19} aria-hidden="true" /></span>
            <span>
              <strong>{hi ? 'नौकरी खोजने वालों के लिए कोई शुल्क नहीं' : 'No fees for job seekers'}</strong>
              <small>{hi ? 'नौकरी खोजने के लिए आपसे कोई भुगतान नहीं' : 'Searching for work should stay free'}</small>
            </span>
          </div>
          <div className="home-trust-item">
            <span className="home-trust-icon home-trust-icon-blue"><BadgeCheck size={19} aria-hidden="true" /></span>
            <span>
              <strong>{hi ? 'सत्यापन की जानकारी' : 'Employer verification details'}</strong>
              <small>{hi ? 'जहाँ उपलब्ध हो, नियोक्ता सत्यापन देखें' : 'Verification status is shown on eligible listings'}</small>
            </span>
          </div>
          <div className="home-trust-item">
            <span className="home-trust-icon home-trust-icon-amber"><ClipboardCheck size={19} aria-hidden="true" /></span>
            <span>
              <strong>{hi ? 'आवेदन से पहले ज़रूरी शर्तें' : 'Important terms before applying'}</strong>
              <small>{hi ? 'वेतन, शिफ़्ट और लोकेशन की जानकारी देखें' : 'Review pay, shift and location details on listings'}</small>
            </span>
          </div>
        </section>

        {/* TRENDING JOBS */}
        <section aria-labelledby="active-jobs-heading" className="home-jobs-section space-y-5">
          <div className="home-section-heading">
            <div>
              <h2 id="active-jobs-heading" className="market-section-title">
                {hi ? 'ट्रेंडिंग नौकरियाँ' : 'Trending Jobs'}
              </h2>
              <p className="market-section-description">
                {hi ? 'वेतन और काम की ज़रूरी शर्तें एक नज़र में देखें।' : 'Compare clear job terms and find the right fit.'}
              </p>
            </div>
            <div className="home-jobs-heading-actions">
              <Link href="/jobs" className="home-jobs-browse">
                <span>{hi ? 'सभी नौकरियाँ देखें' : 'Browse all jobs'}</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          </div>

          {loading ? (
            <div className="home-jobs-track" id="home-jobs-track" ref={jobsTrackRef} aria-label={hi ? 'नौकरी लोड हो रही हैं' : 'Loading jobs'}>
              {[1, 2, 3].map((n) => (
                <div key={n} className="home-job-slide">
                  <div className="card p-6 h-48 animate-pulse bg-[var(--surface-subtle)]" />
                </div>
              ))}
            </div>
          ) : jobs.length === 0 ? (
            <div className="card p-8 text-center text-sm text-[var(--text-secondary)]">
              {jobsUnavailable
                ? (hi ? 'नौकरियाँ लोड नहीं हो सकीं।' : 'Job listings could not be loaded.')
                : (hi ? 'फ़िलहाल कोई सक्रिय नौकरी उपलब्ध नहीं है।' : 'No active openings found right now.')}
            </div>
          ) : (
            <div className="home-jobs-carousel">
                <div className="home-jobs-track" id="home-jobs-track" ref={jobsTrackRef} role="region" aria-label={hi ? 'उपलब्ध नौकरियाँ' : 'Available jobs'} tabIndex={0}>
                  {jobs.slice(0, 6).map((job) => (
                    <div key={job.id} className="home-job-slide">
                      <JobCard job={job} locale={locale} variant="featured" />
                    </div>
                  ))}
                </div>
                <div className="home-jobs-carousel-controls" aria-label={hi ? 'नौकरियाँ स्क्रॉल करें' : 'Scroll jobs'}>
                  <span className="home-jobs-carousel-control-slot">
                    {canScrollJobsPrevious && (
                      <button type="button" onClick={() => scrollJobs(-1)} aria-label={hi ? 'पिछली नौकरियाँ' : 'Previous jobs'} aria-controls="home-jobs-track">
                        <ChevronLeft size={18} aria-hidden="true" />
                      </button>
                    )}
                  </span>
                  <span className="home-jobs-carousel-control-slot">
                    {canScrollJobsNext && (
                      <button type="button" onClick={() => scrollJobs(1)} aria-label={hi ? 'अगली नौकरियाँ' : 'Next jobs'} aria-controls="home-jobs-track">
                        <ChevronRight size={18} aria-hidden="true" />
                      </button>
                    )}
                  </span>
                </div>
            </div>
          )}
        </section>

        {/* EXPLORE BY CITY & LOCALITY */}
        <section aria-labelledby="cities-heading" className="home-cities-section space-y-4">
          <div className="home-section-heading">
            <div>
              <h2 id="cities-heading" className="market-section-title">
                {hi ? 'शहर और क्षेत्र के अनुसार नौकरियाँ' : 'Jobs by city'}
              </h2>
              <p className="market-section-description">
                {hi ? 'अपने शहर और आसपास के क्षेत्रों में अवसर देखें।' : 'Browse opportunities in your city and nearby localities.'}
              </p>
            </div>
          </div>

          <div className="market-city-grid">
            {cities.map((c) => (
              <Link
                key={c.id}
                href={`/jobs?city=${c.slug}`}
                className="market-city-card"
                style={{
                  backgroundImage: CITY_IMAGES[c.slug]
                    ? `linear-gradient(180deg, rgba(10, 28, 22, .04) 18%, rgba(10, 28, 22, .76) 100%), url("${CITY_IMAGES[c.slug]}")`
                    : undefined,
                }}
              >
                <span className="market-city-content">
                  <span className="market-city-name">
                    <MapPin size={16} aria-hidden="true" />
                    {hi ? c.name_hi : c.name}
                  </span>
                  <span className="market-city-localities">
                    {(c.localities || [])
                      .map((l: any) => (hi ? l.name_hi : l.name))
                      .join(' · ')}
                  </span>
                </span>
                <span className="market-city-arrow"><ArrowRight size={17} aria-hidden="true" /></span>
              </Link>
            ))}
          </div>
        </section>

        <section className="home-journey" aria-labelledby="home-journey-heading">
          <div className="home-journey-heading">
            <span className="home-journey-mark"><CheckCircle2 size={20} aria-hidden="true" /></span>
            <div>
              <h2 id="home-journey-heading">{hi ? 'कामसेतु पर नौकरी खोजने का आसान तरीका' : 'A clearer way to find your next job'}</h2>
              <p>{hi ? 'सही भूमिका खोजें, शर्तें समझें और आत्मविश्वास से आवेदन करें।' : 'Find a role, understand the terms and apply with confidence.'}</p>
            </div>
          </div>
          <div className="home-journey-steps">
            <Link href="/jobs" className="home-journey-step">
              <span className="home-journey-number">01</span>
              <span className="home-journey-copy">
                <strong>{hi ? 'नौकरी खोजें' : 'Find relevant jobs'}</strong>
                <small>{hi ? 'भूमिका और शहर से खोजें।' : 'Search by role, skill or city.'}</small>
              </span>
              <ArrowRight size={17} aria-hidden="true" />
            </Link>
            <Link href="/jobs" className="home-journey-step">
              <span className="home-journey-number">02</span>
              <span className="home-journey-copy">
                <strong>{hi ? 'शर्तें ध्यान से देखें' : 'Review the job terms'}</strong>
                <small>{hi ? 'वेतन, शिफ़्ट और लोकेशन समझें।' : 'Check pay, shift and work location.'}</small>
              </span>
              <ArrowRight size={17} aria-hidden="true" />
            </Link>
            <Link href="/profile" className="home-journey-step">
              <span className="home-journey-number">03</span>
              <span className="home-journey-copy">
                <strong>{hi ? 'आवेदन के लिए तैयार हों' : 'Get ready to apply'}</strong>
                <small>{hi ? 'अपनी प्रोफ़ाइल और रिज़्यूमे तैयार करें।' : 'Prepare your profile and resume.'}</small>
              </span>
              <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </div>
        </section>

        {role !== 'admin' && (
          <section className="home-pathways" aria-labelledby="home-pathways-heading">
            <div className="home-pathways-heading">
              <h2 id="home-pathways-heading">{hi ? 'अपना सफ़र शुरू करें' : 'Start Your Journey'}</h2>
              <p>{hi ? 'अपना रास्ता चुनें—नौकरी खोजने वालों और नियोक्ताओं के लिए खास सुविधाएँ।' : 'Choose your path — tailored tools for job seekers and employers.'}</p>
            </div>

            <div className="home-pathways-tabs" role="group" aria-label={hi ? 'अपना रास्ता चुनें' : 'Choose your path'}>
              <button
                type="button"
                className={`home-pathways-tab${journeyAudience === 'candidate' ? ' is-active' : ''}`}
                aria-pressed={journeyAudience === 'candidate'}
                onClick={() => setJourneyAudience('candidate')}
              >
                <UsersRound size={18} aria-hidden="true" />
                {hi ? 'नौकरी खोजने वालों के लिए' : 'For Job Seekers'}
              </button>
              <button
                type="button"
                className={`home-pathways-tab${journeyAudience === 'employer' ? ' is-active' : ''}`}
                aria-pressed={journeyAudience === 'employer'}
                onClick={() => setJourneyAudience('employer')}
              >
                <Building2 size={18} aria-hidden="true" />
                {hi ? 'नियोक्ताओं के लिए' : 'For Employers'}
              </button>
            </div>

            <div className={`home-pathway-panel home-pathway-panel-${journeyAudience}`} aria-live="polite">
              <div className="home-pathway-background" aria-hidden="true" />
              <div className="home-pathway-copy">
                <h3>
                  {journeyAudience === 'candidate'
                    ? (hi ? 'अपना अगला अवसर खोजें' : 'Find Your Next Opportunity')
                    : (hi ? 'सही प्रतिभा को हायर करें' : 'Hire the Right Talent')}
                </h3>
                <p>
                  {journeyAudience === 'candidate'
                    ? (hi
                      ? 'सक्रिय नौकरियाँ खोजें, वेतन और काम की शर्तें देखें, और भरोसे के साथ आवेदन करें।'
                      : 'Explore active jobs across sectors and cities, compare pay and work details, and find roles that fit your skills.')
                    : (hi
                      ? 'अपनी टीम के लिए सही उम्मीदवार खोजें और एम्प्लॉयर पोर्टल से शुरुआत करें।'
                      : 'Find the right candidates for your team, reach people who fit your needs, and get started in the employer portal.')}
                </p>
                <div className="home-pathway-highlights">
                  <span>
                    <ShieldCheck size={16} aria-hidden="true" />
                    {journeyAudience === 'candidate'
                      ? (hi ? 'नौकरी खोजने वालों के लिए कोई शुल्क नहीं' : 'No fees for job seekers')
                      : (hi ? 'एम्प्लॉयर पोर्टल' : 'Employer portal access')}
                  </span>
                  <span>
                    <BadgeCheck size={16} aria-hidden="true" />
                    {journeyAudience === 'candidate'
                      ? (hi ? 'वेतन, शिफ़्ट और लोकेशन पहले से' : 'Pay, shift & location upfront')
                      : (hi ? 'संभावित उम्मीदवारों से जुड़ें' : 'Reach potential candidates')}
                  </span>
                </div>
                <Link
                  href={journeyAudience === 'candidate' ? '/jobs' : '/employer'}
                  className="home-pathway-cta"
                >
                  {journeyAudience === 'candidate'
                    ? (hi ? 'नौकरियाँ देखें' : 'Browse Jobs')
                    : (hi ? 'एम्प्लॉयर पोर्टल खोलें' : 'Open Employer Portal')}
                  <ArrowRight size={18} aria-hidden="true" />
                </Link>
              </div>

              <div className="home-pathway-visual" aria-hidden="true">
                <div className="home-pathway-resume">
                  <div className="home-pathway-resume-header">
                    <span>{journeyAudience === 'candidate' ? 'CANDIDATE PROFILE' : 'EMPLOYER PROFILE'}</span>
                    <BadgeCheck size={14} />
                  </div>
                  <div className="home-pathway-resume-person">
                    <span className="home-pathway-resume-avatar"><UsersRound size={16} /></span>
                    <span className="home-pathway-resume-copy"><i /><i /></span>
                  </div>
                  <div className="home-pathway-resume-details"><i /><i /><i /></div>
                </div>
                <Image
                  src={journeyAudience === 'candidate' ? '/journey-job-seekers.png' : '/journey-employers-clean.png'}
                  alt=""
                  width={833}
                  height={768}
                  sizes="(max-width: 800px) 90vw, 36vw"
                  className="home-pathway-art"
                />
                <div className="home-pathway-status">
                  <span className="home-pathway-status-icon"><CheckCircle2 size={19} /></span>
                  <span>
                    <strong>
                      {journeyAudience === 'candidate'
                        ? (hi ? 'प्रोफ़ाइल तैयार' : 'Profile ready')
                        : (hi ? 'हायरिंग शुरू करें' : 'Hiring starts here')}
                    </strong>
                    <small>
                      {journeyAudience === 'candidate'
                        ? (hi ? 'आत्मविश्वास से आवेदन करें' : 'Get ready to apply')
                        : (hi ? 'सही उम्मीदवार खोजें' : 'Find the right candidates')}
                    </small>
                  </span>
                </div>
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}












