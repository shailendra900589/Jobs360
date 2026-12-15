import { ArrowUpRight } from 'lucide-react';

type Metric = {
  label: string;
  value: number | string;
  onSelect?: () => void;
};

export function WorkspaceMetrics({ label, metrics }: { label: string; metrics: Metric[] }) {
  return (
    <section className="workspace-metrics" aria-label={label}>
      {metrics.map((metric) => {
        const content = (
          <>
            <span>{metric.label}</span>
            <strong className="tabular-nums">{metric.value}</strong>
          </>
        );
        return metric.onSelect ? (
          <button type="button" className="workspace-metric" key={metric.label} onClick={metric.onSelect}>
            {content}
            <ArrowUpRight size={16} aria-hidden="true" />
          </button>
        ) : (
          <div className="workspace-metric" key={metric.label}>{content}</div>
        );
      })}
    </section>
  );
}
