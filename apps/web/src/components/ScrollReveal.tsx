'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

const revealSelector = [
  'main section',
  'main article',
  'main .market-city-card',
  'main .home-shortcut-card',
  'main .job-detail-header',
  'main .public-detail-main > *',
  'main .public-detail-aside > *',
  'main .branded-jd > .branded-hero',
  'main .branded-jd .public-detail-main > *',
  'main .branded-jd .public-detail-aside > *',
  'main .job-detail-fact',
  'main .branded-fact-cell',
  'footer .market-footer-grid > *',
].join(',');

export function ScrollReveal() {
  const pathname = usePathname();

  useEffect(() => {
    if (
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      !('IntersectionObserver' in window)
    ) {
      return;
    }

    const revealObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          window.requestAnimationFrame(() => entry.target.classList.add('is-revealed'));
          revealObserver.unobserve(entry.target);
        });
      },
      { threshold: 0.08, rootMargin: '0px 0px -24px 0px' },
    );
    const observed = new Set<Element>();

    const observe = (element: Element) => {
      if (observed.has(element) || element.classList.contains('is-revealed')) return;
      observed.add(element);
      element.classList.add('reveal-on-scroll');

      const bounds = element.getBoundingClientRect();
      if (bounds.top < window.innerHeight * 0.92 && bounds.bottom > 0) {
        window.requestAnimationFrame(() => element.classList.add('is-revealed'));
      } else {
        revealObserver.observe(element);
      }
    };

    const scan = (root: ParentNode) => {
      if (root instanceof Element && root.matches(revealSelector)) observe(root);
      root.querySelectorAll(revealSelector).forEach(observe);
    };

    scan(document);
    const main = document.querySelector('main');
    const mutationObserver = main
      ? new MutationObserver((records) => {
          records.forEach((record) => {
            record.addedNodes.forEach((node) => {
              if (node instanceof Element) scan(node);
            });
          });
        })
      : null;

    if (main && mutationObserver) {
      mutationObserver.observe(main, { childList: true, subtree: true });
    }

    return () => {
      mutationObserver?.disconnect();
      revealObserver.disconnect();
    };
  }, [pathname]);

  return null;
}
