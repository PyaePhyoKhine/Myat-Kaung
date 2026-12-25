export type SkeletonProps = {
  lines?: number;
  className?: string;
};

export function Skeleton({ lines = 3, className }: SkeletonProps) {
  const count = Math.max(1, lines);
  return (
    <div className={["mk-skeleton", className].filter(Boolean).join(" ")} aria-busy="true" aria-live="polite">
      <span className="mk-sr">လုပ်ဆောင်နေပါတယ်…</span>
      {Array.from({ length: count }, (_, index) => (
        <span key={index} className="mk-skeleton__bar" />
      ))}
    </div>
  );
}
