'use client';

import { workspaceRole } from '@/lib/workspace-role';
import { PageMessage } from '@/components/PageMessage';
import { WorkspaceLayout } from '@/components/WorkspaceLayout';
import { useCallback, useState } from 'react';
import { FileText, User } from 'lucide-react';
import { useApp } from '@/lib/auth-context';
import { UniversalProfileEditor, type ProfileSnapshot } from '@/components/UniversalProfileEditor';
import { ProfessionalResumeBuilder } from '@/components/ProfessionalResumeBuilder';

export default function UniversalProfilePage() {
  const { me, loading, locale } = useApp();
  const [activeTab, setActiveTab] = useState<'edit' | 'resume'>('edit');
  const [snapshot, setSnapshot] = useState<ProfileSnapshot | null>(null);
  const openResumeBuilder = useCallback(() => setActiveTab('resume'), []);
  const hi = locale === 'hi';
  const isCandidate = workspaceRole(me) === 'candidate';

  if (loading) {
    return (
      <div className="market-wrap py-10 space-y-4">
        <div className="card p-8 h-32 animate-pulse bg-[var(--surface-subtle)]" />
        <div className="card p-8 h-64 animate-pulse bg-[var(--surface-subtle)]" />
      </div>
    );
  }

  if (!me) {
    return <PageMessage icon={<User size={22} />}
      title={hi ? 'प्रोफ़ाइल और रिज़्यूमे' : 'Profile and resume'}
      description={hi ? 'अपनी प्रोफ़ाइल अपडेट करने और रिज़्यूमे बनाने के लिए साइन इन करें।' : 'Sign in to edit your profile and build a resume from your saved details.'}
      action={{ href: '/login', label: hi ? 'साइन इन करें' : 'Sign in' }}
    />;
  }

  return (
    <div className="market-wrap py-8 space-y-6">
      {/* Premium Page Header Banner */}
      <div className="no-print workspace-banner workspace-heading flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-1.5">
          <h1 className="workspace-title">
            {isCandidate ? (hi ? 'प्रोफ़ाइल और रिज़्यूमे' : 'Profile & resume') : (hi ? 'मेरी प्रोफ़ाइल' : 'My profile')}
          </h1>
        </div>

      </div>

      {!isCandidate ? <UniversalProfileEditor /> : (
      <WorkspaceLayout label={hi ? 'प्रोफ़ाइल के अनुभाग' : 'Profile sections'} active={activeTab} onSelect={setActiveTab} groups={[{
        items: [
          { id: 'edit', label: hi ? 'प्रोफ़ाइल संपादित करें' : 'Edit profile', icon: User },
          { id: 'resume', label: hi ? 'प्रोफेशनल रिज़्यूमे' : 'Professional resume', icon: FileText },
        ],
      }]}>
      {activeTab === 'edit' ? (
        <UniversalProfileEditor
          onProfileSaved={setSnapshot}
          onOpenResumeBuilder={openResumeBuilder}
        />
      ) : (
        <ProfessionalResumeBuilder snapshot={snapshot} />
      )}
      </WorkspaceLayout>
      )}
    </div>
  );
}








