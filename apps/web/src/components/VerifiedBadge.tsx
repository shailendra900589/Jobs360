import { BadgeCheck } from 'lucide-react';

export function VerifiedBadge({ label = 'Verified employer', scope }: { label?: string; scope?: string | null }) {
  const description = scope ? `${label} · ${scope}` : label;

  return (
    <span className="verified-badge" role="img" aria-label={description} title={description}>
      <BadgeCheck size={17} strokeWidth={2} aria-hidden="true" />
    </span>
  );
}
