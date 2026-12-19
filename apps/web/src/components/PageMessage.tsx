import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight, Briefcase, Building2, Users } from 'lucide-react';

export function PageMessage({ icon, title, description, action, centered = false, illustration }: {
  icon?: ReactNode;
  title: string;
  description: string;
  action: { href: string; label: string };
  centered?: boolean;
  illustration?: 'candidate' | 'employer';
}) {
  const content = (
    <>
      {icon && <span className="employer-masthead-icon" aria-hidden="true">{icon}</span>}
      <h1>{title}</h1>
      <p>{description}</p>
      <Link href={action.href} className="btn-primary">
        {action.label}{!centered && <ArrowRight size={17} aria-hidden="true" />}
      </Link>
    </>
  );

  return (
    <div className={`market-wrap page-message-wrap${centered ? ' page-message-wrap-centered' : ''}`}>
      <section className={`card page-message${centered ? ' page-message-centered' : ''}`}>
        {centered ? <div className="page-message-copy">{content}</div> : content}
        {centered && (
          <div className={`page-message-illustration page-message-illustration-${illustration ?? 'candidate'}`} aria-hidden="true">
            <span className="page-message-building page-message-building-back" />
            <span className="page-message-building page-message-building-front" />
            <span className="page-message-ground" />
            <span className="page-message-artwork-main">
              {illustration === 'employer' ? <Building2 size={43} strokeWidth={1.7} /> : <Briefcase size={43} strokeWidth={1.7} />}
            </span>
            <span className="page-message-artwork-badge"><Users size={21} strokeWidth={2.2} /></span>
          </div>
        )}
      </section>
    </div>
  );
}
