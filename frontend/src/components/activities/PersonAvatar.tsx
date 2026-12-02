import type { Person } from '../../types';
import { MAX_AVATARS, splitAvatars } from '../../utils/personPicker';
import { isBubbleLayout, isDarkMode, pastelAvatar } from '../../utils/bubbleAvatar';

export const getRoleLabel = (person: Partial<Pick<Person, 'role' | 'role_type'>>) =>
  (person.role?.name ?? person.role_type ?? '').replace(/_/g, ' ');

export const getInitials = (name: string) => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
};

// Stable per-person colour so the same person always looks the same everywhere.
const getAvatarStyle = (name: string) => {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) % 360;
  return { backgroundColor: `hsl(${hash}, 55%, 45%)` };
};

const SIZES = {
  xs: 'w-5 h-5 text-[9px]',
  sm: 'w-7 h-7 text-[10px]',
  md: 'w-9 h-9 text-xs',
} as const;

interface AvatarProps {
  name: string;
  size?: keyof typeof SIZES;
  className?: string;
}

export function Avatar({ name, size = 'sm', className = '' }: AvatarProps) {
  // Bubble: pastel background with dark initials, as in the mockup
  const bubble = isBubbleLayout();
  const style = bubble ? { backgroundColor: pastelAvatar(name, isDarkMode()).background, color: pastelAvatar(name, isDarkMode()).color } : getAvatarStyle(name);
  return (
    <div
      className={`${SIZES[size]} rounded-full flex items-center justify-center font-semibold ${bubble ? 'font-bold' : 'text-white'} flex-shrink-0 ${className}`}
      style={style}
      title={name}
    >
      {getInitials(name)}
    </div>
  );
}

/** Overlapping avatars with a "+N" overflow circle (two avatars, then "+N"). */
export function AvatarStack({ names, max = MAX_AVATARS, size = 'sm' }: { names: string[]; max?: number; size?: keyof typeof SIZES }) {
  const { shown, extra, hidden } = splitAvatars(names, max);
  return (
    <div className="flex items-center -space-x-1.5 flex-shrink-0">
      {shown.map((name, index) => (
        <Avatar key={`${index}-${name}`} name={name} size={size} className="ring-2 ring-surface" />
      ))}
      {extra > 0 && (
        <div
          className={`${SIZES[size]} rounded-full flex items-center justify-center font-semibold bg-apple-gray-200 text-apple-gray-700 ring-2 ring-surface flex-shrink-0`}
          title={hidden.join(', ')}
        >
          +{extra}
        </div>
      )}
    </div>
  );
}
