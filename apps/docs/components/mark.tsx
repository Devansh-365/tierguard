/** The tierguard mark, the same drawing the landing page uses. */
export function Mark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <rect x="1" y="1" width="18" height="18" rx="4" fill="var(--ink)" />
      <circle cx="7" cy="8" r="2" fill="var(--bg)" />
      <circle cx="13" cy="8" r="2" fill="var(--accent)" />
      <circle cx="10" cy="13.5" r="2" fill="var(--accent)" />
      <path d="M13 8L10 13.5" stroke="var(--accent)" strokeWidth="1.2" />
    </svg>
  )
}
