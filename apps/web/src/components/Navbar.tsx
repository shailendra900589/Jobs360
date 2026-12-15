'use client';

import { workspaceRole } from '@/lib/workspace-role';
import { displayLabel } from '@/lib/display-label';
import { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Waypoints,
  Building2,
  FileText,
  Globe,
  LogOut,
  Menu,
  Moon,
  Search,
  ShieldCheck,
  Sun,
  User,
  X,
} from 'lucide-react';
import { useApp } from '@/lib/auth-context';
import { dict } from '@/lib/i18n';

export function Navbar() {
  const { me, locale, theme, setLocale, toggleTheme, logout } = useApp();
  const pathname = usePathname();
  const router = useRouter();
  const t = dict[locale];
  const [mobileOpen, setMobileOpen] = useState(false);

  const role = workspaceRole(me);
  const isAdmin = role === 'admin';
  const organization = me?.organizations[0];
  const profileName = me?.candidate_profile?.display_name;
  const displayName =
    (profileName !== 'Candidate' || (!organization && !isAdmin) ? profileName : null) ||
    displayLabel(organization?.display_name) ||
    me?.identities?.[0]?.display_masked ||
    (locale === 'hi' ? 'मेरी प्रोफ़ाइल' : 'My Profile');

  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s: string) => s[0]?.toUpperCase() || '')
    .join('') || 'U';

  const roleSubtitle = isAdmin
    ? 'Admin'
    : organization
      ? locale === 'hi'
        ? 'एम्प्लॉयर / कैंडिडेट'
        : 'Recruiter'
      : locale === 'hi'
        ? 'कैंडिडेट'
        : 'Candidate';

  const isActive = (href: string) =>
    href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);

  const navLinkClass = (href: string) =>
    `px-3.5 py-2 rounded-[11px] text-sm font-semibold min-h-[40px] inline-flex items-center gap-2 transition-all ${
      isActive(href)
        ? 'bg-[var(--primary-soft)] text-[var(--primary)] shadow-xs'
        : 'text-[var(--text-secondary)] hover:text-[var(--text-strong)] hover:bg-[var(--surface-alt)]'
    }`;

  const navItems = [
    ...(role === 'guest' || role === 'candidate' ? [{ href: '/jobs', label: t.navJobs, icon: Search }] : []),
    ...(role === 'guest' || role === 'candidate' ? [{ href: '/candidate', label: t.navCandidate, icon: User }] : []),
    ...(role === 'guest' || role === 'employer' ? [{ href: '/employer', label: t.navEmployer, icon: Building2 }] : []),
    ...(me
      ? [
          {
            href: '/profile',
            label: role === 'candidate' ? (locale === 'hi' ? 'प्रोफ़ाइल व रिज़्यूमे' : 'Profile & Resume') : (locale === 'hi' ? 'प्रोफ़ाइल' : 'Profile'),
            icon: FileText,
          },
        ]
      : []),
    ...(isAdmin ? [{ href: '/admin', label: t.navAdmin, icon: ShieldCheck }] : []),
  ];

  return (
    <header className="sticky top-0 z-40 border-b border-[var(--border-decorative)] bg-[var(--surface)]/92 backdrop-blur-md">
      <div className="market-wrap market-nav h-[68px] flex items-center justify-between gap-2">
        {/* Brand + Primary Navigation */}
        <div className="flex items-center gap-6 min-w-0">
          <Link href="/" className="market-nav-brand flex items-center gap-2.5 shrink-0 group">
            <span className="w-9 h-9 rounded-[12px] market-brand-mark inline-flex items-center justify-center shadow-sm group-hover:scale-[1.03] transition-transform">
              <Waypoints className="w-[18px] h-[18px]" aria-hidden="true" />
            </span>
            <div className="leading-tight">
              <div className="font-bold text-[17px] tracking-tight text-[var(--text-strong)]">
                {locale === 'hi' ? 'कामसेतु' : 'KaamSetu'}
              </div>
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--primary)] hidden sm:block">
                {locale === 'hi' ? 'सत्यापित रोज़गार' : 'Verified Hiring'}
              </div>
            </div>
          </Link>

          <nav aria-label="Primary Navigation" className="hidden xl:flex items-center gap-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <Link key={item.href} href={item.href} className={navLinkClass(item.href)} aria-current={isActive(item.href) ? 'page' : undefined}>
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Right Controls: Language, Theme, Profile Pill, Auth */}
        <div className="market-nav-controls flex items-center gap-2 shrink-0">
          {/* Compact Utility Pill Group */}
          <div className="flex items-center rounded-[12px] border border-[var(--border-decorative)] bg-[var(--surface-subtle)] p-0.5">
            <button
              type="button"
              onClick={() => setLocale(locale === 'en' ? 'hi' : 'en')}
              className="px-2.5 h-[36px] rounded-[9px] text-xs font-semibold text-[var(--text-strong)] hover:bg-[var(--surface)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              aria-label={locale === 'en' ? 'Switch language to Hindi' : 'Switch language to English'}
              title={locale === 'en' ? 'Switch to Hindi' : 'Switch to English'}
            >
              <Globe className="market-nav-globe w-3.5 h-3.5 text-[var(--primary)]" aria-hidden="true" />
              <span>{locale === 'en' ? 'हिंदी' : 'EN'}</span>
            </button>
            <span className="w-px h-4 bg-[var(--border-decorative)]" aria-hidden="true" />
            <button
              type="button"
              onClick={toggleTheme}
              className="w-[36px] h-[36px] rounded-[9px] text-[var(--text-strong)] hover:bg-[var(--surface)] inline-flex items-center justify-center transition-colors cursor-pointer"
              aria-label={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
              title={theme === 'light' ? 'Dark mode' : 'Light mode'}
            >
              {theme === 'light' ? (
                <Moon className="w-4 h-4 text-[var(--text-secondary)]" aria-hidden="true" />
              ) : (
                <Sun className="w-4 h-4 text-amber-300" aria-hidden="true" />
              )}
            </button>
          </div>

          {me ? (
            <div className="flex items-center gap-2">
              <Link
                href="/profile"
                className={`flex items-center gap-2.5 pl-1.5 pr-3 py-1 rounded-full border transition-all min-h-[42px] ${
                  isActive('/profile')
                    ? 'border-[var(--primary)] bg-[var(--primary-soft)]'
                    : 'border-[var(--border-decorative)] bg-[var(--surface)] hover:border-[var(--primary)] hover:bg-[var(--surface-alt)]'
                }`}
                title={locale === 'hi' ? 'प्रोफ़ाइल संपादित करें' : 'Edit profile'}
              >
                <span className="w-7 h-7 rounded-full bg-[var(--primary)] text-[var(--on-primary)] text-xs font-bold inline-flex items-center justify-center shrink-0">
                  {initials}
                </span>
                <div className="hidden sm:block leading-tight text-left max-w-[125px]">
                  <div className="text-xs font-bold text-[var(--text-strong)] truncate">{displayName}</div>
                  <div className="text-[10.5px] text-[var(--text-muted)] truncate">{roleSubtitle}</div>
                </div>
              </Link>

              <button
                type="button"
                onClick={async () => {
                  await logout();
                  router.push('/');
                }}
                className="hidden sm:inline-flex items-center justify-center w-[40px] h-[40px] rounded-[11px] border border-[var(--border-decorative)] bg-[var(--surface)] text-[var(--text-secondary)] hover:text-[var(--error-text)] hover:border-[var(--error-text)]/40 hover:bg-[var(--error-surface)] transition-colors cursor-pointer"
                aria-label={t.navLogout}
                title={t.navLogout}
              >
                <LogOut className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <Link href="/login" className="market-nav-login btn-primary text-sm min-h-[40px] px-4">
              {t.navLogin}
            </Link>
          )}

          {/* Mobile Drawer Trigger */}
          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            className="xl:hidden w-[40px] h-[40px] rounded-[11px] border border-[var(--border-decorative)] bg-[var(--surface)] text-[var(--text-strong)] inline-flex items-center justify-center cursor-pointer"
            aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Responsive Mobile Navigation Drawer */}
      {mobileOpen && (
        <nav
          aria-label="Mobile Navigation"
          className="xl:hidden border-t border-[var(--border-decorative)] bg-[var(--surface)] px-4 py-3 space-y-1.5 shadow-md"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)} aria-current={isActive(item.href) ? 'page' : undefined}
                className={`${navLinkClass(item.href)} w-full justify-start`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
              </Link>
            );
          })}
          {me && (
            <button
              type="button"
              onClick={async () => {
                setMobileOpen(false);
                await logout();
                router.push('/');
              }}
              className="w-full px-3.5 py-2.5 rounded-[11px] text-sm font-semibold text-[var(--error-text)] bg-[var(--error-surface)] inline-flex items-center gap-2 cursor-pointer"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
              <span>{t.navLogout}</span>
            </button>
          )}
        </nav>
      )}
    </header>
  );
}



