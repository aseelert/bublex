/** The Bublex mark: a large ink bubble, a smaller indigo one and a spark. */
export default function BubbleMark({ size = 32, inverted = false }: { size?: number; inverted?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" className="bx-mark">
      <circle cx="17" cy="21" r="14" fill={inverted ? '#FFFFFF' : 'var(--bx-ink)'} />
      <circle cx="29.5" cy="9.5" r="6.5" fill="var(--bx-acc)" />
      <circle cx="12" cy="17" r="3.2" fill={inverted ? 'var(--bx-ink)' : 'var(--bx-card)'} />
      <circle cx="35" cy="21" r="2.4" fill="#F2B13A" />
    </svg>
  );
}
