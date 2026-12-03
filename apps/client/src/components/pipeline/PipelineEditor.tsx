/**
 * Steps (design R5 YAML f160, R5b Visual f161).
 *
 * One file, two views. Visual is the steps as cards and a form; YAML is the
 * file itself, coloured, with an outline and its problems. Both edit the same
 * text (see editor/model.ts), so switching loses nothing. Problems are checked
 * against the server's own rules as you type; Save waits for the errors (a
 * field that does nothing is only a warning). Save and Discard sit in the top
 * bar, where the page puts them (PipelinePage); ⌘S saves from anywhere.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { Braces, CircleCheck, Plus, ShieldCheck, WandSparkles } from 'lucide-react';
import { api } from '../../lib/api';
import { useToast } from '../../contexts/ToastContext';
import { Button } from '../ui/Button';
import { Segmented } from '../ui/Tabs';
import { ErrorState, Skeleton } from '../ui/Feedback';
import type { Problem } from './editor/model';
import { addStep, countChanges, format, parse } from './editor/model';
import { YamlPane } from './editor/YamlPane';
import type { YamlHandle } from './editor/YamlPane';
import { VisualPane } from './editor/VisualPane';
import type { Selection } from './editor/VisualPane';
import { VariablePicker } from './editor/VariablePicker';

export interface EditorState { dirty: boolean; changes: number; canSave: boolean; saving: boolean; errors: number }
export interface EditorControls { save: () => void; discard: () => void }

type Mode = 'visual' | 'yaml';
const MODE_KEY = 'ezp.editor.mode';

interface Props {
  pipelineId: string;
  filePath: string;
  canEdit: boolean;
  onSaved: () => void;
  onState: (s: EditorState) => void;
  controls: MutableRefObject<EditorControls | null>;
}

export function PipelineEditor({ pipelineId, filePath, canEdit, onSaved, onState, controls }: Props) {
  const toast = useToast();
  const [saved, setSaved] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mode, setModeState] = useState<Mode>(() => (localStorage.getItem(MODE_KEY) === 'yaml' ? 'yaml' : 'visual'));
  const [selected, setSelected] = useState<Selection>(0);
  const [picking, setPicking] = useState(false);
  const yaml = useRef<YamlHandle | null>(null);
  const setMode = (m: Mode) => { setModeState(m); localStorage.setItem(MODE_KEY, m); };

  const load = useCallback(() => {
    api<{ content: string }>('/config/content', { body: { type: 'yaml', path: filePath } })
      .then((r) => { setSaved(r.content); setText(r.content); setErr(null); })
      .catch((e) => setErr((e as Error).message));
  }, [filePath]);
  useEffect(load, [load]);

  const errors = problems.filter((p) => p.severity !== 'warning');
  const dirty = saved !== null && text !== saved;
  const changes = useMemo(() => (saved === null ? 0 : countChanges(saved, text)), [saved, text]);
  const canSave = canEdit && dirty && errors.length === 0 && !busy && !checking;

  // The server's own check, a moment after typing stops.
  const validate = useCallback((content: string) => {
    setChecking(true);
    return api<{ problems: Problem[] }>('/config/validate', { body: { content } })
      .then((r) => { setProblems(r.problems); return r.problems; })
      .catch(() => null)
      .finally(() => setChecking(false));
  }, []);
  useEffect(() => {
    if (saved === null) return;
    const t = window.setTimeout(() => void validate(text), 300);
    return () => clearTimeout(t);
  }, [text, saved, validate]);

  const save = useCallback(async () => {
    if (!canSave) return;
    setBusy(true);
    try {
      await api('/config/save', { body: { type: 'yaml', path: filePath, content: text } });
      setSaved(text);
      toast.success('Pipeline saved', { description: 'Changes apply from the next run.' });
      onSaved();
    } catch (e) { toast.error('Could not save', { description: (e as Error).message }); }
    setBusy(false);
  }, [canSave, filePath, text, toast, onSaved]);
  const discard = useCallback(() => { if (saved !== null) setText(saved); }, [saved]);

  useEffect(() => { controls.current = { save: () => void save(), discard }; }, [controls, save, discard]);
  useEffect(() => { onState({ dirty, changes, canSave, saving: busy, errors: errors.length }); }, [dirty, changes, canSave, busy, errors.length, onState]);
  useEffect(() => () => onState({ dirty: false, changes: 0, canSave: false, saving: false, errors: 0 }), [onState]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void save(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save]);

  const parsed = useMemo(() => parse(text), [text]);
  const change = (next: string | null) => { if (next != null) setText(next); };

  const openYaml = (line: number | null) => {
    setMode('yaml');
    if (line != null) requestAnimationFrame(() => requestAnimationFrame(() => yaml.current?.goTo(line)));
  };
  const addAt = (step: Record<string, unknown>) => {
    // After the selected step, or at the end.
    const at = typeof selected === 'number' && parsed.steps[selected] ? selected + 1 : parsed.steps.length;
    change(addStep(text, step, at));
    setSelected(at);
  };
  const runCheck = async () => {
    const r = await validate(text);
    if (!r) return;
    const e = r.filter((p) => p.severity !== 'warning').length;
    if (!r.length) toast.success('No problems', { description: 'It reads the way the server will read it.' });
    else toast.info(e ? `${e} problem${e === 1 ? '' : 's'} to fix before it saves` : `${r.length} field${r.length === 1 ? '' : 's'} that do nothing`, { description: 'Each is marked on its line.' });
  };
  const tidy = () => {
    const next = format(text);
    if (next == null) { toast.error('It cannot be formatted yet', { description: 'Fix the YAML problem first.' }); return; }
    if (next === text) { toast.info('Already tidy'); return; }
    setText(next);
  };

  if (err) return <ErrorState title="Could not open the pipeline file" detail={err} action={<Button onClick={load}>Try again</Button>} />;
  if (saved === null) return <Skeleton className="h-[560px] w-full" rounded="rounded-card" />;

  const shownPath = filePath.split(/[\\/]pipelines[\\/]/).pop();

  return (
    <div className="flex h-[calc(100dvh-250px)] min-h-[560px] flex-col overflow-hidden rounded-card border border-line bg-surface max-md:h-auto">
      <div className="relative flex flex-wrap items-center gap-2 border-b border-line px-3 py-2.5">
        <Segmented label="View" value={mode} onChange={setMode} items={[{ id: 'visual', label: 'Visual' }, { id: 'yaml', label: 'YAML' }]} />
        {mode === 'yaml' && <span className="ml-2 min-w-0 truncate font-mono text-[12px] text-fg-3 max-md:hidden" title={shownPath}>pipelines/{shownPath}</span>}
        {mode === 'visual' && <span className="ml-2 text-[12.5px] text-fg-3 max-md:hidden">Changes apply from the next run</span>}
        <span className="flex-1" />
        {mode === 'yaml' ? <>
          {canEdit && <Button size="sm" variant={picking ? 'secondary' : 'ghost'} icon={<Braces className="size-4" />} onClick={() => setPicking((x) => !x)}>Insert variable</Button>}
          <Button size="sm" variant="ghost" icon={<CircleCheck className="size-4" />} loading={checking} onClick={() => void runCheck()}>Validate</Button>
          {canEdit && <Button size="sm" variant="ghost" icon={<WandSparkles className="size-4" />} onClick={tidy}>Format</Button>}
        </> : canEdit && parsed.ok && <>
          <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => addAt({ name: `Step ${parsed.steps.length + 1}`, run: 'echo "hello"' })}>Add a step</Button>
          <Button size="sm" variant="ghost" icon={<ShieldCheck className="size-4" />} onClick={() => addAt({ name: 'Approve', type: 'approval' })}>Add an approval gate</Button>
        </>}
        {picking && mode === 'yaml' && (
          <VariablePicker pipelineId={pipelineId} className="absolute right-3 top-[calc(100%+4px)]"
            onClose={() => setPicking(false)}
            onPick={(k) => { setPicking(false); yaml.current?.insert(`\${${k}}`); }} />
        )}
      </div>

      {mode === 'yaml'
        ? <YamlPane text={text} onChange={setText} readOnly={!canEdit} problems={problems} steps={parsed.steps} checking={checking} handle={yaml} />
        : <VisualPane text={text} parsed={parsed} problems={problems} readOnly={!canEdit} pipelineId={pipelineId}
          selected={selected} onSelect={setSelected} onChange={change} onOpenYaml={openYaml} />}
    </div>
  );
}
