/**
 * An environment's tag (2.1.0, design f180), in the colour the nearest list
 * gives it: the pipeline's group, then the groups it is in, then everywhere.
 * A name no list has shows grey and dashed, so it never disappears.
 */
import type { CSSProperties } from 'react';
import { colorHex, resolveEnv, useEnvironments } from '../../hooks/useEnvironments';
import { cx } from './cx';

export function EnvTag({ env, group, color, className, title }: {
  env: string;
  /** The pipeline's group, for a colour a group sets for itself. */
  group?: string | null;
  /** A colour to show instead (a picker previewing one). */
  color?: string | null;
  className?: string;
  title?: string;
}) {
  const d = useEnvironments();
  const c = colorHex(color ?? resolveEnv(d, env, group).color);
  return (
    <span title={title ?? (c ? undefined : `${env}: in no list of environments`)}
      style={c ? ({ '--c': c } as CSSProperties) : undefined}
      className={cx('inline-flex h-[20px] max-w-[14rem] shrink-0 items-center whitespace-nowrap rounded-[4px] border px-1.5 font-mono text-[10.5px] font-medium uppercase leading-none tracking-[0.06em]',
        c ? 'border-[color-mix(in_srgb,var(--c)_45%,transparent)] bg-[color-mix(in_srgb,var(--c)_12%,transparent)] text-[var(--c)]'
          : 'border-dashed border-line-3 text-fg-3', className)}>
      <span className="truncate">{env}</span>
    </span>
  );
}

/** A colour's swatch. */
export function Swatch({ color, className }: { color: string; className?: string }) {
  return <span aria-hidden="true" className={cx('inline-block size-2.5 shrink-0 rounded-full', className)} style={{ background: colorHex(color) ?? 'var(--text-3)' }} />;
}
