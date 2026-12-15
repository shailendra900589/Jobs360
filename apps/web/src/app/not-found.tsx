'use client';

import { Search } from 'lucide-react';
import { PageMessage } from '@/components/PageMessage';
import { useApp } from '@/lib/auth-context';

export default function NotFound() {
  const { locale } = useApp();
  const hi = locale === 'hi';

  return (
    <PageMessage
      icon={<Search size={21} />}
      title={hi ? 'पेज नहीं मिला' : 'Page not found'}
      description={hi ? 'यह पेज हटाया गया हो सकता है या इसका लिंक बदल गया है।' : 'This page may have moved or the link may have changed.'}
      action={{ href: '/jobs', label: hi ? 'नौकरियाँ खोजें' : 'Browse open jobs' }}
    />
  );
}
