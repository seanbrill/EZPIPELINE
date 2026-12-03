/**
 * Read-only YAML, numbered and coloured the same everywhere a pipeline file is
 * shown (New pipeline's preview, the Steps editor's YAML view): keys plain,
 * quoted strings green, $VARIABLES blue, comments dim. One line per row and no
 * wrapping, so a line number always means one line of the file.
 */
import type { ReactNode } from 'react';
import { cx } from '../ui/cx';

const VAR = /(\$\{?[A-Za-z_][A-Za-z0-9_]*\}?)/g;

/** $VARS in blue, the rest in `base`. */
function vars(text: string, base: string, k: string): ReactNode[] {
  return text.split(VAR).map((part, i) => (i % 2 === 1
    ? <span key={`${k}v${i}`} className="text-run">{part}</span>
    : part && <span key={`${k}t${i}`} className={base}>{part}</span>));
}

/** A value: quoted strings green (their $VARS still blue), block markers dim, anything else plain. */
function value(text: string, k: string): ReactNode[] {
  if (/^[|>][+-]?\s*$/.test(text)) return [<span key={k} className="text-fg-3">{text}</span>];
  const out: ReactNode[] = [];
  const re = /"(?:[^"\\]|\\.)*"?|'(?:[^']|'')*'?/g;
  let at = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > at) out.push(...vars(text.slice(at, m.index), 'text-fg-2', `${k}p${at}`));
    out.push(...vars(m[0], 'text-primary-hi', `${k}s${m.index}`));
    at = m.index + m[0].length;
  }
  if (at < text.length) {
    // A trailing comment, after a space.
    const rest = text.slice(at);
    const c = rest.search(/(^|\s)#/);
    if (c >= 0) {
      out.push(...vars(rest.slice(0, c), 'text-fg-2', `${k}r`));
      out.push(<span key={`${k}c`} className="text-fg-3">{rest.slice(c)}</span>);
    } else out.push(...vars(rest, 'text-fg-2', `${k}r`));
  }
  return out;
}

/** One line, coloured. `mark`: a key to underline (a field with a problem). */
export function yamlLine(line: string, k: string, mark?: { key: string; tone: 'fail' | 'warn' }): ReactNode {
  if (/^\s*#/.test(line)) return <span className="text-fg-3">{line}</span>;
  const m = /^(\s*)(- )?([A-Za-z_][\w.-]*)(:)(?=\s|$)(\s*)(.*)$/.exec(line);
  if (!m) {
    const d = /^(\s*)(- )(.*)$/.exec(line);
    if (d) return <>{d[1]}<span className="text-fg-3">{d[2]}</span>{value(d[3], k)}</>;
    return <>{value(line, k)}</>;
  }
  const [, indent, dash, key, colon, gap, rest] = m;
  return (
    <>
      {indent}
      {dash && <span className="text-fg-3">{dash}</span>}
      <span className={cx('text-fg', mark?.key === key && cx('underline decoration-wavy underline-offset-[3px]', mark.tone === 'fail' ? 'decoration-fail' : 'decoration-warn'))}>{key}</span>
      <span className="text-fg-3">{colon}</span>
      {gap}
      {value(rest, k)}
    </>
  );
}

export function YamlView({ text, className, emptyText = 'Nothing to show yet.' }: { text: string; className?: string; emptyText?: string }) {
  const lines = text.replace(/\n$/, '').split('\n');
  if (!text.trim()) return <div className={cx('grid place-items-center p-6 text-[13px] text-fg-3', className)}>{emptyText}</div>;
  return (
    <div className={cx('overflow-auto bg-bg font-mono text-[12.5px] leading-[20px]', className)}>
      <ol className="min-w-max py-2.5">
        {lines.map((l, i) => (
          <li key={i} className="grid grid-cols-[2.75rem_minmax(0,1fr)] pr-4">
            <span aria-hidden className="select-none pr-3.5 text-right text-fg-3/70">{i + 1}</span>
            <code className="whitespace-pre text-fg-2">{yamlLine(l, String(i))}</code>
          </li>
        ))}
      </ol>
    </div>
  );
}
