/** The okayed mark: a check on a tile of the seal's ink. The ink stays the same in both themes, as a stamp's does. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#1f47b8" />
      <path d="M9.4 16.6l4.4 4.4 8.8-9.4" fill="none" stroke="#fff" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
