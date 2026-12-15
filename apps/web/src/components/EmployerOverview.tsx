import { displayLabel } from '@/lib/display-label';
import { ArrowUpRight, Briefcase, CalendarDays, ChevronRight, ClipboardList, CreditCard, Users } from 'lucide-react';

type Rate = { pct: number | null; numerator: number; denominator: number; window_days: number };
type Analytics = {
  window_days: number;
  summary?: {
    active_jobs?: number;
    applications_requiring_action?: number;
    upcoming_interviews?: number;
    confirmed_hires?: number;
  };
  credits?: { credit_type: string; balance: number }[];
  rates?: Record<string, Rate>;
};

type OverviewSection = 'jobs' | 'applicants' | 'interviews' | 'joining' | 'billing';
type OrganizationJob = {
  id: string;
  title: string;
  status: string;
  expires_at?: string | null;
  applications_count?: number;
};

const rateLabels: Record<string, string> = {
  recruiter_response_rate: 'Recruiter response',
  applicant_to_interview_rate: 'Applicant to interview',
  interview_show_rate: 'Interview attendance',
};

export function EmployerOverview({ analytics, jobs, onOpen }: {
  analytics: Analytics;
  jobs: OrganizationJob[];
  onOpen: (section: OverviewSection) => void;
}) {
  const summary = analytics.summary;
  const metrics = [
    { label: 'Active jobs', value: summary?.active_jobs, icon: Briefcase, section: 'jobs' },
    { label: 'Confirmed hires · 30 days', value: summary?.confirmed_hires, icon: Users, section: 'joining' },
    { label: 'Job credits', value: analytics.credits?.find((credit) => credit.credit_type === 'JOB_POST')?.balance ?? 0, icon: CreditCard, section: 'billing' },
  ] as const;
  const tasks = [
    { label: 'Review applications', value: summary?.applications_requiring_action, unit: 'awaiting review', section: 'applicants', icon: ClipboardList },
    { label: 'View interviews', value: summary?.upcoming_interviews, unit: 'upcoming', section: 'interviews', icon: CalendarDays },
  ] as const;
  const rates = Object.entries(analytics.rates ?? {});
  const activeJobs = jobs.filter((job) => job.status === 'PUBLISHED' && (!job.expires_at || Date.parse(job.expires_at) > Date.now()));

  return (
    <section className="employer-overview" aria-labelledby="hiring-overview-title">
      <h2 id="hiring-overview-title">Hiring overview</h2>
      <div className="overview-metrics" aria-label="Hiring summary" role="group">
        {metrics.map(({ label, value, icon: Icon, section }) => (
          <button type="button" key={section} onClick={() => onOpen(section)} className="overview-metric">
            <span className="overview-metric-icon"><Icon size={19} aria-hidden="true" /></span>
            <span>{label}</span>
            <strong className="tabular-nums">{value ?? '—'}</strong>
            <ArrowUpRight className="overview-metric-arrow" size={16} aria-hidden="true" />
          </button>
        ))}
      </div>

      <div className="overview-columns">
        <section className="card overview-panel" aria-labelledby="hiring-performance-title">
          <div className="overview-panel-heading">
            <h3 id="hiring-performance-title">Hiring performance</h3>
            <span>Last {analytics.window_days} days</span>
          </div>
          {rates.length === 0 ? (
            <p className="overview-empty">Performance metrics are unavailable for this period.</p>
          ) : (
            <dl className="overview-rates">
              {rates.map(([key, rate]) => (
                <div key={key}>
                  <dt>{rateLabels[key] ?? key.replaceAll('_', ' ')}</dt>
                  <dd>
                    <strong className="tabular-nums">{rate.pct == null ? '—' : `${rate.pct}%`}</strong>
                    <div className="overview-rate-track" aria-hidden="true">
                      {rate.pct != null && <span style={{ width: `${Math.min(100, Math.max(0, rate.pct))}%` }} />}
                    </div>
                    <span>{rate.denominator ? `${rate.numerator} of ${rate.denominator}${rate.window_days === analytics.window_days ? '' : ` · last ${rate.window_days} days`}` : 'Insufficient data'}</span>
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </section>

        <section className="card overview-panel" aria-labelledby="hiring-tasks-title">
          <div className="overview-panel-heading"><h3 id="hiring-tasks-title">Hiring tasks</h3></div>
          <ul className="overview-task-list">
            {tasks.map(({ label, value, unit, icon: Icon, section }) => (
              <li key={section}>
                <button type="button" onClick={() => onOpen(section)}>
                  <span className="overview-metric-icon"><Icon size={18} aria-hidden="true" /></span>
                  <span><strong>{label}</strong><small>{value == null ? 'Count unavailable' : `${value} ${unit}`}</small></span>
                  <ChevronRight size={17} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
      {activeJobs.length > 0 && (
        <section className="card overview-panel" aria-labelledby="overview-active-jobs">
          <div className="overview-panel-heading">
            <h3 id="overview-active-jobs">Published openings</h3>
            <button type="button" className="public-back-link" onClick={() => onOpen('jobs')}>
              View all jobs <ArrowUpRight size={15} aria-hidden="true" />
            </button>
          </div>
          <ul className="overview-active-jobs">
            {activeJobs.slice(0, 3).map((job) => (
              <li key={job.id}>
                <span>{displayLabel(job.title)}</span>
                {job.applications_count != null && <span className="chip-info">{job.applications_count} applications</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}


