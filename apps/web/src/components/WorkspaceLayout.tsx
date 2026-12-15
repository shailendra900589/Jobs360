import type { ReactNode } from 'react';
import { useEffect, useRef } from 'react';
import type { LucideIcon } from 'lucide-react';
import { ChevronRight } from 'lucide-react';

type Section<T extends string> = {
  id: T;
  label: string;
  icon?: LucideIcon;
};

type Group<T extends string> = {
  label?: string;
  items: Section<T>[];
};

export function WorkspaceLayout<T extends string>({
  label, active, onSelect, groups, children, scrollKey,
}: {
  label: string;
  active: T;
  onSelect: (id: T) => void;
  groups: Group<T>[];
  children: ReactNode;
  scrollKey?: string;
}) {
  const sections = groups.flatMap((group) => group.items);
  const layoutRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const activeLabel = sections.find((section) => section.id === active)?.label ?? label;

  useEffect(() => {
    const layout = layoutRef.current;
    if (!layout) return;

    const updateOffset = () => {
      const top = Math.ceil(layout.getBoundingClientRect().top + window.scrollY);
      layout.style.setProperty('--workspace-offset', `${top}px`);
    };
    updateOffset();
    const observer = new ResizeObserver(updateOffset);
    if (layout.parentElement) observer.observe(layout.parentElement);
    window.addEventListener('resize', updateOffset);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateOffset);
    };
  }, []);

  useEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [active, scrollKey]);

  return (
    <div className="workspace-layout" ref={layoutRef}>
      <nav aria-label={label} className="workspace-navigation no-print">
        <label className="workspace-section-picker">
          <span>{label}</span>
          <select className="input-field" value={active} onChange={(event) => {
            const selected = sections.find((section) => section.id === event.target.value);
            if (selected) onSelect(selected.id);
          }}>
            {groups.map((group) => group.label ? (
              <optgroup key={group.label} label={group.label}>
                {group.items.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </optgroup>
            ) : (
              group.items.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)
            ))}
          </select>
        </label>
        <div className="workspace-rail">
          {groups.map((group) => (
            <div key={group.label ?? group.items[0].id} className="workspace-rail-group">
              {group.label && <p>{group.label}</p>}
              {group.items.map(({ id, label: sectionLabel, icon: Icon }) => (
                <button key={id} type="button" aria-pressed={active === id} onClick={() => onSelect(id)}>
                  {Icon && <Icon size={17} aria-hidden="true" />}
                  <span>{sectionLabel}</span>
                  {active === id && <ChevronRight size={16} aria-hidden="true" />}
                </button>
              ))}
            </div>
          ))}
        </div>
      </nav>
      <div className="workspace-content" ref={contentRef} role="region" aria-label={activeLabel} tabIndex={0}>
        {children}
      </div>
    </div>
  );
}

