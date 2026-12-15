'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiFetch } from './api';
import { Locale } from './i18n';

export interface MePayload {
  user: {
    id: string;
    status: string;
    locale: Locale;
    platform_role: 'USER' | 'MODERATOR' | 'SUPPORT' | 'PLATFORM_ADMIN';
  };
  identities: Array<{ id: string; type: string; display_masked: string }>;
  candidate_profile: any;
  organizations: Array<{
    membership_id: string;
    org_id: string;
    display_name: string;
    legal_name: string;
    slug: string;
    org_type: 'COMPANY' | 'AGENCY';
    org_status: string;
    verification_scope: string | null;
    roles: string[];
  }>;
}

interface AppContextValue {
  me: MePayload | null;
  loading: boolean;
  locale: Locale;
  theme: 'light' | 'dark';
  announcement: string;
  setLocale: (l: Locale) => void;
  toggleTheme: () => void;
  announce: (msg: string) => void;
  refreshMe: (overrideToken?: string) => Promise<MePayload | null>;
  setSessionToken: (token: string | null) => Promise<MePayload | null>;
  logout: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<MePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [locale, setLocaleState] = useState<Locale>('en');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [announcement, setAnnouncement] = useState('');

  const announce = useCallback((msg: string) => {
    setAnnouncement('');
    setTimeout(() => setAnnouncement(msg), 20);
  }, []);

  const refreshMe = useCallback(async (overrideToken?: string) => {
    const token = overrideToken ?? (typeof window !== 'undefined' ? localStorage.getItem('kaamsetu_token') : null);
    if (!token) {
      setMe(null);
      setLoading(false);
      return null;
    }
    try {
      const data = await apiFetch<MePayload>('/me', { token });
      setMe(data);
      return data;
    } catch {
      if (typeof window !== 'undefined') localStorage.removeItem('kaamsetu_token');
      setMe(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const savedLocale = (localStorage.getItem('kaamsetu_locale') as Locale) || 'en';
    setLocaleState(savedLocale);
    document.documentElement.lang = savedLocale;

    const savedTheme = (localStorage.getItem('kaamsetu_theme') as 'light' | 'dark') || 'light';
    setTheme(savedTheme);
    document.documentElement.classList.toggle('dark', savedTheme === 'dark');

    refreshMe();
  }, [refreshMe]);

  const setLocale = useCallback(
    (l: Locale) => {
      setLocaleState(l);
      localStorage.setItem('kaamsetu_locale', l);
      document.documentElement.lang = l;
      announce(l === 'hi' ? 'भाषा हिंदी में बदली गई' : 'Language switched to English');
      if (localStorage.getItem('kaamsetu_token')) {
        apiFetch('/me', { method: 'PATCH', body: JSON.stringify({ locale: l }) }).catch(() => {});
      }
    },
    [announce],
  );

  const toggleTheme = useCallback(() => {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    localStorage.setItem('kaamsetu_theme', next);
    document.documentElement.classList.toggle('dark', next === 'dark');
    announce(`Theme switched to ${next} mode`);
  }, [announce, theme]);

  const setSessionToken = useCallback(
    async (token: string | null) => {
      if (token) {
        localStorage.setItem('kaamsetu_token', token);
        return refreshMe(token);
      } else {
        localStorage.removeItem('kaamsetu_token');
        setMe(null);
        return null;
      }
    },
    [refreshMe],
  );

  const logout = useCallback(async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST', body: JSON.stringify({}) });
    } catch {}
    localStorage.removeItem('kaamsetu_token');
    setMe(null);
    announce('Signed out successfully');
  }, [announce]);

  return (
    <AppContext.Provider
      value={{ me, loading, locale, theme, announcement, setLocale, toggleTheme, announce, refreshMe, setSessionToken, logout }}
    >
      {children}
      {/* Screen-reader live region for WCAG 2.2 AA status announcements */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}

