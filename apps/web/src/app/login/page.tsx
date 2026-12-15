'use client';

import { workspacePath } from '@/lib/workspace-role';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, Building2, KeyRound, Mail, Phone, ShieldAlert, Sparkles } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useApp } from '@/lib/auth-context';

const DEMO_ACCOUNTS = [
  { role: 'Candidate', label: 'Ravi Kumar', type: 'EMAIL' as const, value: 'ravi@demo.kaamsetu.in' },
  { role: 'Candidate', label: 'Priya Sharma', type: 'EMAIL' as const, value: 'priya@demo.kaamsetu.in' },
  { role: 'Employer', label: 'MetroKart Logistics', type: 'EMAIL' as const, value: 'employer@demo.kaamsetu.in' },
  { role: 'Employer', label: 'BharatFin Advisory', type: 'EMAIL' as const, value: 'hr@bharatfin.demo.in' },
  { role: 'Employer', label: 'FreshBites Kitchens', type: 'EMAIL' as const, value: 'founder@freshbites.demo.in' },
  { role: 'Agency', label: 'TalentBridge Staffing', type: 'EMAIL' as const, value: 'agency@talentbridge.demo.in' },
  { role: 'Admin', label: 'Platform Admin Console', type: 'EMAIL' as const, value: 'admin@demo.kaamsetu.in' },
];

export default function LoginPage() {
  const { setSessionToken, locale, announce } = useApp();
  const router = useRouter();
  const hi = locale === 'hi';

  const [identityType, setIdentityType] = useState<'PHONE' | 'EMAIL'>('EMAIL');
  const [value, setValue] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [demoHint, setDemoHint] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('123456');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Phase 3 Demo Enterprise SSO
  const [ssoEmail, setSsoEmail] = useState('');
  const [ssoOrgSlug, setSsoOrgSlug] = useState('metrokart-logistics-demo');

  const startOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch('/auth/otp/start', {
        method: 'POST',
        body: JSON.stringify({ type: identityType, value }),
      });
      setChallengeId(res.challenge_id);
      if (res.demo_otp_code) {
        setDemoHint(`Test code: ${res.demo_otp_code}`);
        setOtpCode(res.demo_otp_code);
      }
      announce('Verification code sent');
    } catch (err: any) {
      setError(err.message || 'Could not start OTP verification.');
    } finally {
      setBusy(false);
    }
  };

  const verifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch('/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          challenge_id: challengeId,
          code: otpCode,
          locale,
          display_name: displayName || undefined,
        }),
      });
      const session = await setSessionToken(res.access_token);
      announce('Signed in successfully');
      const hiringIntent = new URLSearchParams(window.location.search).get('intent') === 'hiring';
      const destination = workspacePath(session);
      router.replace(hiringIntent && destination === '/candidate' ? '/employer?setup=1' : destination);
    } catch (err: any) {
      setError(err.message || 'Invalid OTP code.');
    } finally {
      setBusy(false);
    }
  };

  const quickDemoLogin = async (acc: (typeof DEMO_ACCOUNTS)[number]) => {
    setBusy(true);
    setError('');
    try {
      const start = await apiFetch('/auth/otp/start', {
        method: 'POST',
        body: JSON.stringify({ type: acc.type, value: acc.value }),
      });
      const verify = await apiFetch('/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ challenge_id: start.challenge_id, code: start.demo_otp_code || '123456' }),
      });
      const session = await setSessionToken(verify.access_token);
      announce(`Signed in as ${acc.label}`);
      router.replace(workspacePath(session));
    } catch (err: any) {
      setError(err.message || 'Test sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDemoSso = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch('/auth/sso/demo-login', {
        method: 'POST',
        body: JSON.stringify({ email: ssoEmail, org_slug: ssoOrgSlug }),
      });
      const session = await setSessionToken(res.access_token);
      router.replace(workspacePath(session));
    } catch (err: any) {
      setError(err.message || 'Enterprise SSO login failed.');
    } finally {
      setBusy(false);
    }
  };

  const roleBadgeClass = (role: string) => {
    if (role === 'Admin') return 'chip-error';
    if (role === 'Employer') return 'chip-info';
    if (role === 'Agency') return 'chip-highlight';
    return 'chip-success';
  };

  return (
    <div className="market-wrap auth-layout">
      {/* Main OTP Auth Card */}
      <section className="card auth-form-panel space-y-6">
        <div className="space-y-2">
          <div className="w-11 h-11 rounded-[14px] bg-[var(--primary-soft)] text-[var(--primary)] inline-flex items-center justify-center">
            <KeyRound className="w-5 h-5" aria-hidden="true" />
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--text-strong)]">
            {hi ? 'फ़ोन OTP या ईमेल से साइन-इन करें' : 'Sign in to KaamSetu'}
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">
            {hi
              ? 'ईमेल या फ़ोन से कोड पाएं।'
              : 'Use email or phone to get a code.'}
          </p>
        </div>

        {error && (
          <div role="alert" className="chip-error rounded-[12px] p-3.5 text-sm font-medium">
            {error}
          </div>
        )}

        {!challengeId ? (
          <form onSubmit={startOtp} className="space-y-4">
            <div className="tab-strip w-full grid grid-cols-2">
              <button
                type="button"
                aria-pressed={identityType === 'PHONE'}
                onClick={() => setIdentityType('PHONE')}
                className={`min-h-[42px] rounded-[10px] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  identityType === 'PHONE'
                    ? 'bg-[var(--surface)] text-[var(--primary)] shadow-xs'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                <Phone className="w-4 h-4" />
                Phone
              </button>
              <button
                type="button"
                aria-pressed={identityType === 'EMAIL'}
                onClick={() => setIdentityType('EMAIL')}
                className={`min-h-[42px] rounded-[10px] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  identityType === 'EMAIL'
                    ? 'bg-[var(--surface)] text-[var(--primary)] shadow-xs'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                <Mail className="w-4 h-4" />
                Email
              </button>
            </div>

            <div>
              <label htmlFor="auth-value" className="block text-sm font-semibold mb-1.5">
                {identityType === 'PHONE' ? 'Mobile Number' : 'Email Address'}
              </label>
              <input
                id="auth-value"
                type={identityType === 'EMAIL' ? 'email' : 'tel'}
                autoComplete={identityType === 'EMAIL' ? 'email' : 'tel'}
                required
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={identityType === 'PHONE' ? '+919876543210' : 'you@example.in'}
                className="input-field"
              />
            </div>

            <div>
              <label htmlFor="auth-name" className="block text-sm font-semibold mb-1.5">
                Full name · optional
              </label>
              <input
                id="auth-name"
                type="text"
                autoComplete="name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g., Aarav Verma"
                className="input-field"
              />
            </div>

            <button type="submit" disabled={busy} className="btn-primary w-full">
              <span>{busy ? 'Sending code...' : 'Send code'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        ) : (
          <form onSubmit={verifyOtp} className="space-y-4">
            {demoHint && <div className="chip-highlight rounded-[12px] p-3.5 text-xs font-semibold">{demoHint}</div>}
            <div>
              <label htmlFor="otp-input" className="block text-sm font-semibold mb-1.5">
                Enter 6-digit OTP
              </label>
              <input
                id="otp-input"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value)}
                className="input-field tabular-nums tracking-[0.25em] text-lg font-bold text-center"
              />
            </div>
            <div className="flex gap-2">
              <button type="submit" disabled={busy} className="btn-primary flex-1">
                Verify &amp; Sign In
              </button>
              <button type="button" onClick={() => setChallengeId(null)} className="btn-secondary">
                Back
              </button>
            </div>
          </form>
        )}

        {/* Phase 3 Enterprise Demo SSO */}
        <details className="auth-enterprise">
          <summary>
            <Building2 className="w-4 h-4 text-[var(--primary)]" />
            Test enterprise sign-in
          </summary>
          <form onSubmit={handleDemoSso} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              value={ssoOrgSlug}
              onChange={(e) => setSsoOrgSlug(e.target.value)}
              placeholder="org-slug"
              aria-label="Organization slug"
              className="input-field sm:col-span-4 text-xs"
            />
            <input
              type="email"
              value={ssoEmail}
              onChange={(e) => setSsoEmail(e.target.value)}
              placeholder="name@metrokart.example.in"
              aria-label="Corporate SSO email"
              className="input-field sm:col-span-5 text-xs"
            />
            <button type="submit" disabled={busy} className="btn-secondary sm:col-span-3 text-xs">
              SSO Login
            </button>
          </form>
        </details>
      </section>

      {/* Quick Demo Persona Panel */}
      <aside className="auth-demo-panel space-y-4">
        <div className="space-y-1">
          <h2 className="text-lg font-bold flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-[var(--primary)]" aria-hidden="true" />
            {hi ? 'टेस्ट खाते' : 'Test accounts'}
          </h2>
          <p className="text-sm text-[var(--text-secondary)]">
            {hi ? 'साइन इन करने के लिए एक टेस्ट खाता चुनें।' : 'Choose a test account.'}
          </p>
        </div>
        <div className="auth-demo-notice">
          <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{hi ? 'टेस्ट सत्यापन कोड' : 'Test verification code'} <strong>123456</strong></span>
        </div>

        <div className="space-y-2">
          {DEMO_ACCOUNTS.map((acc) => (
            <button
              key={acc.value}
              type="button"
              disabled={busy}
              onClick={() => quickDemoLogin(acc)}
              className="w-full text-left p-3.5 rounded-[13px] bg-[var(--surface)] border border-[var(--border-decorative)] hover:border-[var(--primary)] hover:shadow-sm transition-all flex items-center justify-between gap-3 cursor-pointer"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 mb-0.5">
                  <span className={`${roleBadgeClass(acc.role)} text-[10.5px] font-bold px-2 py-0.5 rounded-full`}>
                    {acc.role}
                  </span>
                  <span className="text-sm font-semibold text-[var(--text-strong)] truncate">{acc.label}</span>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
            </button>
          ))}
        </div>

      </aside>
    </div>
  );
}









