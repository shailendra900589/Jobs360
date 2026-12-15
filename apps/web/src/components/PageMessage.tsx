import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';

export function PageMessage({ icon, title, description, action }: {
  icon: ReactNode;
  title: string;
  description: string;
  action: { href: string; label: string };
}) {
  return (
    <div className="market-wrap page-message-wrap">
      <section className="card page-message">
        <span className="employer-masthead-icon" aria-hidden="true">{icon}</span>
        <h1>{title}</h1>
        <p>{description}</p>
        <Link href={action.href} className="btn-primary">
          {action.label}<ArrowRight size={17} aria-hidden="true" />
        </Link>
      </section>
    </div>
  );
}
