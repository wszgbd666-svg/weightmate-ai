/**
 * Brand mark. The artwork comes from the same vector that generates the app icon,
 * so the site and the installed app cannot drift apart.
 */
export function Logo({ size = 36, withWordmark = true }: { size?: number; withWordmark?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <img
        src="/logo.png"
        alt=""
        width={size}
        height={size}
        className="shrink-0 rounded-[10px] object-cover"
        style={{ width: size, height: size }}
      />
      {withWordmark ? (
        <span className="text-[19px] font-bold tracking-tight text-ink-900">
          WeightMate <span className="text-brand-600">AI</span>
        </span>
      ) : null}
    </span>
  );
}
