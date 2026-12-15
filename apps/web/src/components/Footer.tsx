'use client';

import { workspaceRole, workspacePath } from '@/lib/workspace-role';
import Link from 'next/link';
import { ArrowUpRight, Globe, Waypoints } from 'lucide-react';
import { useApp } from '@/lib/auth-context';

export function Footer() {
  const { me, locale, setLocale } = useApp();
  const hi = locale === 'hi';
  const role = workspaceRole(me);
  const guestSections = [
    {
      title: hi ? 'उम्मीदवारों के लिए' : 'For job seekers',
      links: [
        ['/jobs', hi ? 'नौकरियाँ खोजें' : 'Find jobs'],
        ['/candidate', hi ? 'मेरे आवेदन' : 'My applications'],
        ['/profile', hi ? 'प्रोफ़ाइल और रिज़्यूमे' : 'Profile and resume'],
      ],
    },
    {
      title: hi ? 'नियोक्ताओं के लिए' : 'For employers',
      links: [
        ['/employer', hi ? 'नियोक्ता पोर्टल' : 'Employer portal'],
        ['/login', hi ? 'साइन इन करें' : 'Sign in'],
      ],
    },
  ];

  const sections = role === 'guest' ? guestSections : [{
    title: hi ? 'मेरा कार्यक्षेत्र' : 'My workspace',
    links: [
      [workspacePath(me), role === 'admin' ? (hi ? 'एडमिन' : 'Admin console') : role === 'employer' ? (hi ? 'नियोक्ता पोर्टल' : 'Employer portal') : (hi ? 'मेरे आवेदन' : 'My applications')],
      ['/profile', role === 'candidate' ? (hi ? 'प्रोफ़ाइल और रिज़्यूमे' : 'Profile and resume') : (hi ? 'प्रोफ़ाइल' : 'Profile')],
    ],
  }];

  return (
    <footer className="market-footer no-print">
      <div className="market-wrap">
        <div className="market-footer-grid">
          <div>
            <Link href="/" className="market-footer-brand">
              <span className="market-brand-mark"><Waypoints size={19} aria-hidden="true" /></span>
              {hi ? 'कामसेतु' : 'KaamSetu'}
            </Link>
            <p>
              {hi
                ? 'उम्मीदवारों से कोई शुल्क नहीं।'
                : 'No fees for job seekers.'}
            </p>
          </div>
          {sections.map(({ title, links }) => (
            <nav key={title} aria-label={title}>
              <h2>{title}</h2>
              <ul>
                {links.map(([href, label]) => (
                  <li key={href}><Link href={href}>{label}<ArrowUpRight size={14} aria-hidden="true" /></Link></li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div className="market-footer-bottom">
          <span>© {new Date().getFullYear()} KaamSetu</span>
          <button type="button" onClick={() => setLocale(hi ? 'en' : 'hi')}>
            <Globe size={16} aria-hidden="true" />{hi ? 'Switch to English' : 'हिंदी में देखें'}
          </button>
        </div>
      </div>
    </footer>
  );
}


