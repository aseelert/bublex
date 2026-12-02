/**
 * "AI is working" indicator made of moving bubbles.
 *  - `dots`:  three bobbing dots, inline (fits inside a button or a text line)
 *  - `field`: a small panel where bubbles rise and fade, with an optional label
 * Colour follows `currentColor`; motion is replaced by a soft pulse when the user
 * prefers reduced motion (see `.ai-bubbles` in globals.css).
 */
interface AiBubblesProps {
  variant?: 'dots' | 'field';
  label?: string;
  className?: string;
}

// x position (%), size (px), delay (s), duration (s) for each rising bubble
const FIELD_BUBBLES: Array<[number, number, number, number]> = [
  [6, 8, 0, 3.2], [18, 12, 0.9, 3.8], [31, 7, 1.7, 3.0], [44, 10, 0.4, 3.6],
  [57, 14, 1.2, 4.0], [69, 8, 2.1, 3.1], [82, 11, 0.7, 3.5], [93, 7, 1.5, 2.9],
];

export default function AiBubbles({ variant = 'dots', label, className = '' }: AiBubblesProps) {
  if (variant === 'dots') {
    return (
      <span className={`ai-bubbles ai-bubbles-dots ${className}`} role="status" aria-label={label ?? 'AI is working'}>
        <i /><i /><i />
      </span>
    );
  }
  return (
    <div className={`ai-bubbles ai-bubbles-field ${className}`} role="status" aria-live="polite">
      {FIELD_BUBBLES.map(([x, size, delay, dur], i) => (
        <i
          key={i}
          style={{ left: `${x}%`, width: size, height: size, animationDelay: `${delay}s`, animationDuration: `${dur}s` }}
        />
      ))}
      {label && <span className="ai-bubbles-label">{label}</span>}
    </div>
  );
}
