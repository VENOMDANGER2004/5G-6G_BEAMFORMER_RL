// Adapted from the Progress bar of Horizon UI (https://horizon-ui.com), MIT licence, see LICENSE in this folder.
// Changed: two values on one track, square ends, the site's colours, and a text alternative.

interface ProgressProps {
  value: number;
  before: number;
  label: string;
}

export function Progress({ value, before, label }: ProgressProps) {
  return (
    <div role="img" aria-label={label} className="relative h-3 w-full bg-(--line)">
      <div className="progress-fill absolute inset-y-0 left-0 w-full origin-left bg-(--lamp-ink)" style={{ transform: `scaleX(${value})` }} />
      <div className="absolute inset-y-0 left-0 bg-(--ink)" style={{ width: `max(3px, ${before * 100}%)` }} />
    </div>
  );
}
