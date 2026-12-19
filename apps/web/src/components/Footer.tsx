'use client';

import { workspaceRole, workspacePath } from '@/lib/workspace-role';
import Link from 'next/link';
import { ArrowUpRight, Facebook, Globe, Instagram, Linkedin, Waypoints, Youtube } from 'lucide-react';
import { useApp } from '@/lib/auth-context';

export function Footer() {
  const { me, locale, setLocale } = useApp();
  const hi = locale === 'hi';
  const role = workspaceRole(me);
  const sections = [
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
        ...(role === 'guest' ? [['/login', hi ? 'साइन इन करें' : 'Sign in']] : []),
      ],
    },
    ...(role === 'admin' ? [{
      title: hi ? 'मेरा कार्यक्षेत्र' : 'My workspace',
      links: [[workspacePath(me), hi ? 'एडमिन' : 'Admin console']],
    }] : []),
  ];
  return (
    <footer className="market-footer no-print">
      <div className="market-wrap">
        <div className="market-footer-grid" data-section-count={sections.length}>
          <div>
            <Link href="/" className="market-footer-brand">
              <span className="market-brand-mark"><Waypoints size={19} aria-hidden="true" /></span>
              {hi ? 'कामसेतु' : 'KaamSetu'}
            </Link>
            <p>
              {hi
                ? 'कामसेतु नौकरी खोजने वालों को वेतन, शिफ्ट और स्थान की स्पष्ट जानकारी के साथ अवसरों की तुलना करने और बिना कोई शुल्क दिए नियोक्ताओं से जुड़ने में मदद करता है।'
                : 'KaamSetu helps job seekers compare clear pay, shifts and locations, and connect with employers without paying to find work.'}
            </p>
            <div className="market-footer-social">
              <h2>{hi ? 'सोशल मीडिया पर हमें फ़ॉलो करें' : 'Follow KaamSetu'}</h2>
              <div role="group" aria-label={hi ? 'सोशल मीडिया आइकन' : 'Social media icons'}>
                <span className="market-footer-social-icon" role="img" aria-label="Facebook"><Facebook size={18} aria-hidden="true" /></span>
                <span className="market-footer-social-icon" role="img" aria-label="Instagram"><Instagram size={18} aria-hidden="true" /></span>
                <span className="market-footer-social-icon" role="img" aria-label="LinkedIn"><Linkedin size={18} aria-hidden="true" /></span>
                <span className="market-footer-social-icon" role="img" aria-label="YouTube"><Youtube size={18} aria-hidden="true" /></span>
              </div>
            </div>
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


