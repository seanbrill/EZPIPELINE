/**
 * The assistant's conversation, as the panel draws it (design R9, f165).
 *
 * The answer streams over its own socket.io connection (the server sends to
 * one socket, never broadcasts): text a delta at a time, each tool call as it
 * starts and ends, a file it changed as a before and after. Sending and
 * stopping are POSTs to /api/ai/action naming that socket. The conversation
 * lives on the server per socket, so a dropped connection starts a new one;
 * the panel says so rather than pretending the assistant still remembers.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import API_URL from '../../config/api';
import { api } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';

export type ToolState = 'running' | 'ok' | 'error';

export type Item =
  | { kind: 'user'; id: string; text: string }
  | { kind: 'text'; id: string; text: string; streaming: boolean }
  | { kind: 'tool'; id: string; name: string; summary: string; state: ToolState; detail?: string }
  | { kind: 'diff'; id: string; path: string; pipelineId?: string; pipeline?: string; before: string; after: string }
  /** A run it offers (propose_run): nothing has started until the person presses Run it. */
  | { kind: 'run'; id: string; pipelineId: string; pipeline: string; group?: string; environment?: string; requireConfirmation: boolean; confirmMessage?: string; fromStep?: string; reason?: string }
  | { kind: 'note'; id: string; tone: 'error' | 'stopped' | 'info'; text: string };

export type Availability = 'checking' | 'ready' | 'not-configured' | 'unreachable';

export interface OnScreen { pipelineId?: string; runId?: string }

let n = 0;
const uid = () => `i${Date.now().toString(36)}${(n++).toString(36)}`;

export function useAssistant(enabled: boolean) {
  const { token } = useAuth();
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [availability, setAvailability] = useState<Availability>('checking');
  const [reason, setReason] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const socket = useRef<Socket | null>(null);
  const pending = useRef('');
  const frame = useRef<number | null>(null);
  const everConnected = useRef(false);
  const hasItems = useRef(false);
  hasItems.current = items.length > 0;

  /** Text arrives a few characters at a time: it is drawn once a frame, not once a delta. */
  const flush = useCallback(() => {
    frame.current = null;
    const chunk = pending.current;
    if (!chunk) return;
    pending.current = '';
    setItems((xs) => {
      const last = xs[xs.length - 1];
      if (last?.kind === 'text' && last.streaming) return [...xs.slice(0, -1), { ...last, text: last.text + chunk }];
      return [...xs, { kind: 'text', id: uid(), text: chunk, streaming: true }];
    });
  }, []);
  /** Ends the answer being written, so what comes next starts its own block. */
  const settle = useCallback(() => {
    if (frame.current != null) { cancelAnimationFrame(frame.current); frame.current = null; }
    const chunk = pending.current;
    pending.current = '';
    setItems((xs) => {
      let out = xs;
      if (chunk) {
        const last = out[out.length - 1];
        out = last?.kind === 'text' && last.streaming
          ? [...out.slice(0, -1), { ...last, text: last.text + chunk }]
          : [...out, { kind: 'text', id: uid(), text: chunk, streaming: true }];
      }
      return out.some((x) => x.kind === 'text' && x.streaming) ? out.map((x) => (x.kind === 'text' && x.streaming ? { ...x, streaming: false } : x)) : out;
    });
  }, []);

  const checkStatus = useCallback(() => {
    api<{ configured: boolean; message: string | null }>('/ai/status')
      .then((r) => { setAvailability(r.configured ? 'ready' : 'not-configured'); setReason(r.message); })
      .catch((e) => { setAvailability('unreachable'); setReason((e as Error).message); });
  }, []);

  useEffect(() => {
    if (!enabled || !token) return;
    checkStatus();
    const s = io(API_URL, { auth: { token }, reconnection: true });
    socket.current = s;
    s.on('connect', () => {
      setConnected(true);
      // A new socket is a new conversation on the server.
      if (everConnected.current && hasItems.current) {
        setItems((xs) => [...xs, { kind: 'note', id: uid(), tone: 'info', text: 'The connection dropped and came back. The assistant starts afresh from your next message.' }]);
      }
      everConnected.current = true;
    });
    s.on('disconnect', () => { setConnected(false); setBusy(false); setStopping(false); });
    s.on('assistant-delta', (d: string) => {
      pending.current += d;
      if (frame.current == null) frame.current = requestAnimationFrame(flush);
    });
    s.on('assistant-tool', (t: { id: string; name: string; summary?: string; state: ToolState; detail?: string }) => {
      settle();
      setItems((xs) => {
        const at = xs.findIndex((x) => x.kind === 'tool' && x.id === t.id);
        const next: Item = { kind: 'tool', id: t.id, name: t.name, summary: t.summary ?? '', state: t.state, detail: t.detail };
        return at < 0 ? [...xs, next] : xs.map((x, i) => (i === at ? next : x));
      });
    });
    s.on('assistant-diff', (d: { id: string; path: string; pipelineId?: string; pipeline?: string; before: string; after: string }) => {
      setItems((xs) => [...xs, { kind: 'diff', ...d, id: `${d.id}-diff` }]);
    });
    s.on('assistant-run', (d: Omit<Extract<Item, { kind: 'run' }>, 'kind'>) => {
      setItems((xs) => [...xs, { kind: 'run', ...d, id: `${d.id}-run` }]);
    });
    s.on('assistant-stopped', () => {
      settle();
      setItems((xs) => [...xs, { kind: 'note', id: uid(), tone: 'stopped', text: 'Stopped. Anything it had already changed stays changed.' }]);
    });
    s.on('claude-error', (msg: string) => {
      settle();
      setItems((xs) => [...xs, { kind: 'note', id: uid(), tone: 'error', text: String(msg) }]);
    });
    s.on('claude-exit', () => { settle(); setBusy(false); setStopping(false); });
    return () => {
      s.removeAllListeners();
      s.disconnect();
      socket.current = null;
      setConnected(false);
    };
  }, [enabled, token, flush, settle, checkStatus]);

  const send = useCallback(async (text: string, onScreen?: OnScreen) => {
    const s = socket.current;
    const message = text.trim();
    if (!message || busy) return false;
    if (!s?.connected || !s.id) {
      setItems((xs) => [...xs, { kind: 'note', id: uid(), tone: 'error', text: 'Not connected to the server yet. Try again in a moment.' }]);
      s?.connect();
      return false;
    }
    settle();
    setItems((xs) => [...xs, { kind: 'user', id: uid(), text: message }]);
    setBusy(true);
    try {
      await api('/ai/action', { body: { action: 'input', socketId: s.id, input: message, context: onScreen } });
    } catch (e) {
      setBusy(false);
      setItems((xs) => [...xs, { kind: 'note', id: uid(), tone: 'error', text: (e as Error).message }]);
      return false;
    }
    return true;
  }, [busy, settle]);

  const stop = useCallback(async () => {
    const s = socket.current;
    if (!s?.id || !busy) return;
    setStopping(true);
    try { await api('/ai/action', { body: { action: 'stop', socketId: s.id } }); }
    catch (e) { setStopping(false); setItems((xs) => [...xs, { kind: 'note', id: uid(), tone: 'error', text: (e as Error).message }]); }
  }, [busy]);

  /** A new conversation: the server forgets this one, and so does the panel. */
  const reset = useCallback(async () => {
    const s = socket.current;
    if (frame.current != null) { cancelAnimationFrame(frame.current); frame.current = null; }
    pending.current = '';
    setItems([]);
    setBusy(false);
    setStopping(false);
    if (s?.id) await api('/ai/action', { body: { action: 'kill', socketId: s.id } }).catch(() => {});
  }, []);

  return { items, busy, stopping, availability, reason, connected, send, stop, reset, checkStatus };
}

/** The conversation as plain text, for the clipboard. Diffs as their path, tools as their name. */
export function transcript(items: Item[]): string {
  return items.map((x) => {
    switch (x.kind) {
      case 'user': return `You: ${x.text}`;
      case 'text': return `Assistant: ${x.text.trim()}`;
      case 'tool': return `[${x.name}${x.summary ? ` ${x.summary}` : ''}: ${x.state === 'error' ? 'failed' : 'done'}]`;
      case 'diff': return `[changed ${x.path}]`;
      case 'run': return `[offered to run ${x.pipeline}${x.fromStep ? ` from ${x.fromStep}` : ''}]`;
      case 'note': return `[${x.text}]`;
    }
  }).join('\n\n');
}
