import { searchSiteUrl } from '@/lib/search-site';
import type { Metadata } from 'next';
import { DM_Sans, Noto_Sans_Devanagari } from 'next/font/google';
import './globals.css';
import { AppProvider } from '@/lib/auth-context';
import { Navbar } from '@/components/Navbar';
import { Footer } from '@/components/Footer';
import { ScrollReveal } from '@/components/ScrollReveal';

const dmSans = DM_Sans({
  subsets: ['latin'],
  variable: '--font-sans-en',
  display: 'swap',
});

const devanagari = Noto_Sans_Devanagari({
  subsets: ['devanagari'],
  variable: '--font-devanagari',
  display: 'swap',
});

export const metadata: Metadata = {
  robots: { index: Boolean(searchSiteUrl()), follow: true },
  title: 'KaamSetu — Transparent India-First Hiring Marketplace',
  description:
    'See real fixed pay, shift schedules, and locality commute fit before you apply. Verified employers across frontline, skilled, and professional roles in English and Hindi.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${dmSans.variable} ${devanagari.variable}`}>
      <body className="min-h-screen flex flex-col">
        <AppProvider>
          <ScrollReveal />
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 btn-primary"
          >
            Skip to main content
          </a>
          <Navbar />
          <main id="main-content" className="flex-1">
            {children}
          </main>
          <Footer />
        </AppProvider>
      </body>
    </html>
  );
}




