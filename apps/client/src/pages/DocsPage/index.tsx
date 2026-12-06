/**
 * /docs (Phase 14, f175): the documentation, in the app's own theme.
 *
 * A rail of pages grouped Start, Pipelines, Runs, Your instance, Reference,
 * with search; the page; and "On this page" for its headings. Drawn only with
 * theme tokens, so Classic, Midnight and Light all hold.
 *
 * The user's pages are in ./content. The YAML schema, the pipeline guide,
 * permissions, the assistant and the API are the repository's own docs/,
 * imported as they are, so there is one copy of each to keep true.
 */
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import Fuse from 'fuse.js';
import { Check, ChevronLeft, ChevronRight, Copy, Link2, Search } from 'lucide-react';
import { usePageChrome } from '../../components/shell/chrome';
import { Input } from '../../components/ui/Field';
import { cx } from '../../components/ui/cx';
import { useIsPhone } from '../../hooks/useMediaQuery';
import welcome from './content/welcome.md?raw';
import install from './content/install.md?raw';
import firstPipeline from './content/first-pipeline.md?raw';
import groups from './content/groups.md?raw';
import runs from './content/runs.md?raw';
import agents from './content/agents.md?raw';
import storage from './content/storage.md?raw';
import data from './content/data.md?raw';
import shortcuts from './content/shortcuts.md?raw';
import pipelineGuide from '../../../../../docs/pipeline-guide.md?raw';
import pipelineSchema from '../../../../../docs/pipeline-schema.md?raw';
import permissions from '../../../../../docs/permissions.md?raw';
import assistant from '../../../../../docs/ai-assistant.md?raw';
import apiReference from '../../../../../docs/api-reference.md?raw';
import webhooks from '../../../../../docs/webhooks.md?raw';
import runners from '../../../../../docs/runners.md?raw';

interface Doc { slug: string; title: string; group: string; md: string; file?: string }

const DOCS: Doc[] = [
  { slug: 'welcome', group: 'Start', title: 'Welcome', md: welcome },
  { slug: 'install', group: 'Start', title: 'This computer or a server', md: install },
  { slug: 'first-pipeline', group: 'Start', title: 'Your first pipeline', md: firstPipeline },
  { slug: 'pipeline-guide', group: 'Pipelines', title: 'Pipeline guide', md: pipelineGuide, file: 'pipeline-guide.md' },
  { slug: 'groups', group: 'Pipelines', title: 'Groups and what they share', md: groups },
  { slug: 'runs', group: 'Runs', title: 'The Dashboard and runs', md: runs },
  { slug: 'permissions', group: 'Your instance', title: 'Permissions', md: permissions, file: 'permissions.md' },
  { slug: 'agents', group: 'Your instance', title: 'Connect an agent (MCP)', md: agents },
  { slug: 'runners', group: 'Your instance', title: 'Where pipelines run', md: runners, file: 'runners.md' },
  { slug: 'webhooks', group: 'Your instance', title: 'Webhooks', md: webhooks, file: 'webhooks.md' },
  { slug: 'assistant', group: 'Your instance', title: 'The assistant', md: assistant, file: 'ai-assistant.md' },
  { slug: 'storage', group: 'Your instance', title: 'Storage and cleanup', md: storage },
  { slug: 'data', group: 'Your instance', title: 'Export, import and backups', md: data },
  { slug: 'pipeline-schema', group: 'Reference', title: 'Pipeline YAML schema', md: pipelineSchema, file: 'pipeline-schema.md' },
  { slug: 'api', group: 'Reference', title: 'REST API', md: apiReference, file: 'api-reference.md' },
  { slug: 'shortcuts', group: 'Reference', title: 'Keyboard shortcuts', md: shortcuts },
];
const GROUPS = ['Start', 'Pipelines', 'Runs', 'Your instance', 'Reference'];
const BY_FILE = new Map(DOCS.filter((d) => d.file).map((d) => [d.file!, d.slug]));

const slugify = (s: string) => s.toLowerCase().replace(/`/g, '').replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s+/g, '-');
const textOf = (n: ReactNode): string => (typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(textOf).join('') : n && typeof n === 'object' && 'props' in n ? textOf((n as { props: { children?: ReactNode } }).props.children) : '');

/** The page's ## and ### headings, outside code blocks. */
function headings(md: string) {
  const out: { level: 2 | 3; text: string; id: string }[] = [];
  let fence = false;
  for (const line of md.split('\n')) {
    if (/^\s*```/.test(line)) fence = !fence;
    if (fence) continue;
    const m = /^(##|###)\s+(.+?)\s*#*$/.exec(line);
    if (m) { const text = m[2].replace(/`/g, '').replace(/\[(.*?)\]\(.*?\)/g, '$1'); out.push({ level: m[1].length as 2 | 3, text, id: slugify(text) }); }
  }
  return out;
}

const plain = (md: string) => md.replace(/```[\s\S]*?```/g, ' ').replace(/\[(.*?)\]\(.*?\)/g, '$1').replace(/[#*`|>_]/g, ' ').replace(/\s+/g, ' ');

export default function DocsPage() {
  const params = useParams();
  const slug = (params['*'] ?? '').split('/')[0] || 'welcome';
  const doc = DOCS.find((d) => d.slug === slug) ?? DOCS[0];
  const nav = useNavigate();
  const { hash } = useLocation();
  const phone = useIsPhone();
  const [q, setQ] = useState('');
  usePageChrome([{ label: 'Docs', to: '/docs' }, { label: doc.title }], undefined, [doc.slug]);

  const fuse = useMemo(() => new Fuse(DOCS.map((d) => ({ ...d, text: plain(d.md), heads: headings(d.md).map((h) => h.text).join(' ') })), {
    keys: [{ name: 'title', weight: 3 }, { name: 'heads', weight: 2 }, { name: 'text', weight: 1 }], threshold: 0.32, ignoreLocation: true, includeMatches: true, minMatchCharLength: 2,
  }), []);
  const results = q.trim() ? fuse.search(q.trim()).slice(0, 8) : [];
  const toc = useMemo(() => headings(doc.md), [doc]);
  const i = DOCS.indexOf(doc);
  const prev = DOCS[i - 1];
  const next = DOCS[i + 1];

  // A link to a heading lands on it; a new page starts at the top.
  useEffect(() => {
    if (hash) { const el = document.getElementById(decodeURIComponent(hash.slice(1))); if (el) { el.scrollIntoView(); return; } }
    document.getElementById('main')?.scrollTo({ top: 0 });
  }, [doc, hash]);

  const rail = (
    <nav aria-label="Documentation" className="flex flex-col gap-4">
      <div className="relative">
        <Input leading={<Search />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the docs" aria-label="Search the docs"
          onKeyDown={(e) => { if (e.key === 'Enter' && results[0]) { nav(`/docs/${results[0].item.slug}`); setQ(''); } if (e.key === 'Escape') setQ(''); }} />
        {q.trim() && (
          <ul className="absolute inset-x-0 top-[calc(100%+4px)] z-30 overflow-hidden rounded-box border border-line-2 bg-chrome shadow-e3">
            {results.length === 0 ? <li className="px-3 py-2.5 text-[13px] text-fg-3">Nothing found.</li> : results.map((r) => {
              const m = r.matches?.find((x) => x.key === 'text');
              const at = m?.indices[0]?.[0] ?? 0;
              const snip = m ? r.item.text.slice(Math.max(0, at - 30), at + 70) : '';
              return (
                <li key={r.item.slug}>
                  <button type="button" onClick={() => { nav(`/docs/${r.item.slug}`); setQ(''); }} className="block w-full px-3 py-2 text-left hover:bg-surface-2">
                    <span className="block text-[13px] font-medium">{r.item.title}</span>
                    {snip && <span className="block truncate text-[12px] text-fg-3">…{snip}…</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {GROUPS.map((g) => (
        <div key={g}>
          <h2 className="mb-1 px-2.5 font-mono text-[10.5px] font-medium uppercase tracking-[0.1em] text-fg-3">{g}</h2>
          <ul className="flex flex-col gap-px">
            {DOCS.filter((d) => d.group === g).map((d) => (
              <li key={d.slug}>
                <Link to={`/docs/${d.slug}`} aria-current={d === doc ? 'page' : undefined}
                  className={cx('block rounded-ctl px-2.5 py-1.5 text-[13.5px] transition-colors', d === doc ? 'bg-primary-soft font-medium text-fg shadow-[inset_2px_0_0_var(--primary)]' : 'text-fg-2 hover:bg-surface-2 hover:text-fg')}>
                  {d.title}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );

  return (
    <div className="mx-auto flex w-full max-w-[1280px] gap-8 px-6 py-6 max-sm:flex-col max-sm:gap-4 max-sm:px-4">
      {phone ? (
        <details className="rounded-box border border-line bg-surface p-3">
          <summary className="cursor-pointer text-[14px] font-medium">{doc.group} · {doc.title}</summary>
          <div className="mt-3">{rail}</div>
        </details>
      ) : (
        <aside className="sticky top-6 max-h-[calc(100vh-7rem)] w-[232px] shrink-0 self-start overflow-y-auto pb-6">{rail}</aside>
      )}

      <article className="min-w-0 max-w-[760px] flex-1">
        <div className="mb-2 font-mono text-[11px] uppercase tracking-[0.1em] text-primary-hi">{doc.group}</div>
        <Markdown md={doc.md} />
        <div className="mt-12 grid grid-cols-2 gap-3 border-t border-line pt-5">
          {prev ? (
            <Link to={`/docs/${prev.slug}`} className="group rounded-box border border-line px-4 py-3 hover:border-line-2">
              <span className="flex items-center gap-1 text-[12px] text-fg-3"><ChevronLeft className="size-3.5" />Previous</span>
              <span className="text-[13.5px] font-medium group-hover:text-primary-hi">{prev.title}</span>
            </Link>
          ) : <span />}
          {next && (
            <Link to={`/docs/${next.slug}`} className="group rounded-box border border-line px-4 py-3 text-right hover:border-line-2">
              <span className="flex items-center justify-end gap-1 text-[12px] text-fg-3">Next<ChevronRight className="size-3.5" /></span>
              <span className="text-[13.5px] font-medium group-hover:text-primary-hi">{next.title}</span>
            </Link>
          )}
        </div>
      </article>

      {toc.length > 1 && (
        <aside className="sticky top-6 w-[200px] shrink-0 self-start max-xl:hidden">
          <h2 className="mb-2 font-mono text-[10.5px] font-medium uppercase tracking-[0.1em] text-fg-3">On this page</h2>
          <ul className="flex max-h-[calc(100vh-9rem)] flex-col gap-1 overflow-y-auto border-l border-line">
            {toc.map((h, k) => (
              <li key={`${h.id}-${k}`}>
                <a href={`#${h.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(h.id)?.scrollIntoView({ behavior: 'smooth' }); history.replaceState(null, '', `#${h.id}`); }}
                  className={cx('-ml-px block border-l border-transparent py-0.5 text-[12.5px] text-fg-3 hover:border-line-3 hover:text-fg', h.level === 3 ? 'pl-6' : 'pl-3')}>{h.text}</a>
              </li>
            ))}
          </ul>
        </aside>
      )}
    </div>
  );
}

function Heading({ level, children }: { level: 1 | 2 | 3 | 4; children?: ReactNode }) {
  const text = textOf(children);
  const id = slugify(text);
  const cls = { 1: 'mb-4 text-[28px] font-semibold tracking-[-0.02em]', 2: 'mb-3 mt-10 border-t border-line pt-6 text-[20px] font-semibold tracking-[-0.01em]', 3: 'mb-2 mt-7 text-[16px] font-semibold', 4: 'mb-2 mt-5 text-[14px] font-semibold' }[level];
  const Tag = `h${level}` as 'h1';
  return (
    <Tag id={level > 1 ? id : undefined} className={cx('group scroll-mt-6 text-fg', cls)}>
      {children}
      {level > 1 && <a href={`#${id}`} aria-label={`Link to ${text}`} className="ml-2 inline-flex align-middle text-fg-3 opacity-0 hover:text-primary-hi group-hover:opacity-100"><Link2 className="size-4" /></a>}
    </Tag>
  );
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const text = textOf(children).replace(/\n$/, '');
  return (
    <div className="group relative my-4">
      <pre className="overflow-x-auto rounded-box border border-line bg-log-bg px-4 py-3.5 font-mono text-[12.5px] leading-[1.65] text-log-fg">{text}</pre>
      <button type="button" aria-label="Copy" onClick={() => { void navigator.clipboard.writeText(text); setCopied(true); window.setTimeout(() => setCopied(false), 1500); }}
        className="absolute right-2 top-2 grid size-7 place-items-center rounded-ctl border border-line-2 bg-surface text-fg-2 opacity-0 transition-opacity hover:text-fg focus-visible:opacity-100 group-hover:opacity-100">
        {copied ? <Check className="size-3.5 text-primary-hi" /> : <Copy className="size-3.5" />}
      </button>
    </div>
  );
}

function Markdown({ md }: { md: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]}
      components={{
        h1: ({ children }) => <Heading level={1}>{children}</Heading>,
        h2: ({ children }) => <Heading level={2}>{children}</Heading>,
        h3: ({ children }) => <Heading level={3}>{children}</Heading>,
        h4: ({ children }) => <Heading level={4}>{children}</Heading>,
        p: ({ children }) => <p className="my-3 text-[14.5px] leading-7 text-fg-2">{children}</p>,
        a: ({ href, children }) => {
          const h = href ?? '';
          // The repository's docs link each other as files: those are pages here.
          const file = /^(?:\.\/)?([\w-]+\.md)(#.*)?$/.exec(h);
          const to = file && BY_FILE.has(file[1]) ? `/docs/${BY_FILE.get(file[1])}${file[2] ?? ''}` : h.startsWith('/') ? h : null;
          const cls = 'font-medium text-primary-hi underline decoration-primary-line underline-offset-2 hover:decoration-primary-hi';
          if (to) return <Link to={to} className={cls}>{children}</Link>;
          if (h.startsWith('#')) return <a href={h} className={cls}>{children}</a>;
          if (!/^https?:/.test(h)) return <span className="font-medium text-fg">{children}</span>;
          return <a href={h} target="_blank" rel="noreferrer" className={cls}>{children}</a>;
        },
        ul: ({ children }) => <ul className="my-3 list-disc space-y-1.5 pl-6 text-[14.5px] leading-7 text-fg-2 marker:text-fg-3">{children}</ul>,
        ol: ({ children }) => <ol className="my-3 list-decimal space-y-1.5 pl-6 text-[14.5px] leading-7 text-fg-2 marker:text-fg-3">{children}</ol>,
        li: ({ children }) => <li className="pl-1 [&>p]:my-1">{children}</li>,
        strong: ({ children }) => <strong className="font-semibold text-fg">{children}</strong>,
        blockquote: ({ children }) => <blockquote className="my-4 rounded-r-box border-l-2 border-primary bg-primary-soft px-4 py-1 [&>p]:text-fg">{children}</blockquote>,
        hr: () => <hr className="my-8 border-line" />,
        pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
        code: ({ children, className }) => className ? <code>{children}</code>
          : <code className="rounded-[5px] border border-line bg-surface-2 px-1 py-px font-mono text-[0.88em] text-fg">{children}</code>,
        table: ({ children }) => <div className="my-4 overflow-x-auto rounded-box border border-line"><table className="w-full border-collapse text-left text-[13.5px]">{children}</table></div>,
        thead: ({ children }) => <thead className="bg-surface-2 text-[12px] text-fg-3">{children}</thead>,
        th: ({ children }) => <th className="border-b border-line px-3 py-2 font-medium">{children}</th>,
        td: ({ children }) => <td className="border-t border-line px-3 py-2 align-top leading-relaxed text-fg-2">{children}</td>,
      }}>
      {md}
    </ReactMarkdown>
  );
}
