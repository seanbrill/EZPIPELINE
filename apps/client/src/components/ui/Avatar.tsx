import { cx } from './cx';
import { useAvatar } from '../../hooks/useAvatars';

/** Initials from a display name: "Sean Brill" → "SB", "github-actions[bot]" → "GA". */
export function initials(name: string): string {
  const words = name.replace(/\[bot\]$/i, '').split(/[\s._-]+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

// A person keeps the same colour everywhere: picked from their name, not random.
const HUES = [
  'from-[#6ee7b7] to-[#10b981]',
  'from-[#a5b4fc] to-[#8b5cf6]',
  'from-[#7dd3fc] to-[#0ea5e9]',
  'from-[#fcd34d] to-[#f59e0b]',
  'from-[#fda4af] to-[#f43f5e]',
];

/**
 * A person's picture (Phase 14, f174), or their initials on their colour when
 * they have none. `src` overrides the lookup (Account's preview); `plain`
 * skips it, for names that are not people here (a commit's author).
 */
export function Avatar({ name, size = 28, className, src, plain }: { name: string; size?: number; className?: string; src?: string | null; plain?: boolean }) {
  const found = useAvatar(plain ? undefined : name);
  const pic = src === undefined ? found : src ?? undefined;
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  if (pic) {
    return <img src={pic} alt="" title={name} aria-hidden="true" width={size} height={size} draggable={false}
      className={cx('shrink-0 rounded-full bg-surface-3 object-cover', className)} style={{ width: size, height: size }} />;
  }
  return (
    <span
      title={name}
      aria-hidden="true"
      className={cx('grid shrink-0 place-items-center rounded-full bg-gradient-to-br font-semibold text-primary-ink', HUES[h % HUES.length], className)}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
    >
      {initials(name)}
    </span>
  );
}
