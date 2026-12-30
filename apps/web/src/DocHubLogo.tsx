// The Open Doc Hub mark: the brand tile with the "O" ring, drawn as a vector instead of a letter in a box.
// Colour comes from `currentColor`, so a caller sets it to var(--brand).
export function DocHubLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true" focusable="false">
      <rect width="64" height="64" rx="16" fill="currentColor" />
      <circle cx="32" cy="32" r="15" fill="none" stroke="#fff" strokeWidth="7" />
    </svg>
  );
}
