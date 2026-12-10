/**
 * Brand mark: a rising figure inside a rounded green tile, with a leaf as the
 * health cue. Drawn in SVG so it stays crisp at every size and ships no image.
 */
export function Logo({ size = 36, withWordmark = true }: { size?: number; withWordmark?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <svg
        width={size}
        height={size}
        viewBox="0 0 40 40"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect width="40" height="40" rx="11" fill="url(#wm-grad)" />
        {/* Figure: head, body, raised arm */}
        <circle cx="18.5" cy="12.5" r="3.1" fill="white" />
        <path
          d="M18.5 16.4v8.2"
          stroke="white"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <path
          d="M18.5 19.2 13.8 22M18.5 19.2l4.2-3.4"
          stroke="white"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path d="M15.2 24.6 12.6 30M21.8 24.6 24.4 30" stroke="white" strokeWidth="2.6" strokeLinecap="round" />
        {/* Leaf */}
        <path
          d="M27.5 25.5c3.4-1.6 5.6-4.4 5.9-8.1-3.9.2-6.7 2-8.2 5.3l2.3 2.8z"
          fill="white"
          fillOpacity="0.92"
        />
        <defs>
          <linearGradient id="wm-grad" x1="0" y1="0" x2="40" y2="40" gradientUnits="userSpaceOnUse">
            <stop stopColor="#22C55E" />
            <stop offset="1" stopColor="#15803D" />
          </linearGradient>
        </defs>
      </svg>
      {withWordmark ? (
        <span className="text-[19px] font-bold tracking-tight text-ink-900">
          WeightMate <span className="text-brand-600">AI</span>
        </span>
      ) : null}
    </span>
  );
}
