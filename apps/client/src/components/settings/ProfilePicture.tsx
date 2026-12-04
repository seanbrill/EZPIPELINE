/**
 * Settings › Account › Profile picture (Phase 14, f174).
 *
 * Pick a picture, then place it: drag to move, the slider (or the wheel) to
 * zoom, inside a round frame. The browser crops and scales it to a 256px
 * square and sends that, never the original file, so a phone photo of a few
 * megabytes arrives as some 20 KB. Without one, the initials stay.
 */
import { useRef, useState } from 'react';
import { Camera, Trash2, ZoomIn, ZoomOut } from 'lucide-react';
import { api } from '../../lib/api';
import { useToast } from '../../contexts/ToastContext';
import { reloadAvatars, useAvatar } from '../../hooks/useAvatars';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

const VIEW = 240;
const OUT = 256;
// The server takes 64 KB; base64 makes it a third bigger.
const MAX_URL = Math.floor(64 * 1024 * 4 / 3) - 64;

export function ProfilePicture({ username, name }: { username: string; name: string }) {
  const toast = useToast();
  const current = useAvatar(username);
  const input = useRef<HTMLInputElement>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [busy, setBusy] = useState(false);

  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!f.type.startsWith('image/')) { toast.error('That is not a picture.'); return; }
    const url = URL.createObjectURL(f);
    const i = new Image();
    i.onload = () => { setImg(i); };
    i.onerror = () => { URL.revokeObjectURL(url); toast.error('This browser cannot open that picture.', { description: 'Try a PNG or JPEG.' }); };
    i.src = url;
  };

  const remove = async () => {
    setBusy(true);
    try { await api('/me/avatar', { method: 'DELETE' }); await reloadAvatars(); toast.success('Picture removed: your initials are back.'); }
    catch (e) { toast.error((e as Error).message); }
    setBusy(false);
  };

  return (
    <div className="flex items-center gap-4">
      <Avatar name={name} size={64} src={current ?? null} />
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" icon={<Camera className="size-3.5" />} onClick={() => input.current?.click()}>{current ? 'Change picture' : 'Upload a picture'}</Button>
          {current && <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} loading={busy} onClick={() => void remove()}>Remove</Button>}
        </div>
        <p className="text-[12.5px] text-fg-3">{current ? 'Shown beside your name across EZPipeline.' : 'Until you add one, your initials stand in, from your display name.'}</p>
      </div>
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
      {img && <Cropper img={img} onClose={() => { URL.revokeObjectURL(img.src); setImg(null); }} onSaved={() => { URL.revokeObjectURL(img.src); setImg(null); }} />}
    </div>
  );
}

function Cropper({ img, onClose, onSaved }: { img: HTMLImageElement; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const base = Math.max(VIEW / img.naturalWidth, VIEW / img.naturalHeight);
  const [zoom, setZoom] = useState(1);
  const scale = base * zoom;
  const w = img.naturalWidth * scale;
  const h = img.naturalHeight * scale;
  const clamp = (x: number, y: number) => ({ x: Math.min(0, Math.max(VIEW - w, x)), y: Math.min(0, Math.max(VIEW - h, y)) });
  const [pos, setPos] = useState(() => ({ x: (VIEW - img.naturalWidth * base) / 2, y: (VIEW - img.naturalHeight * base) / 2 }));
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Zooming keeps the middle of the frame where it was.
  const zoomTo = (z: number) => {
    const nz = Math.min(4, Math.max(1, z));
    const cx = (VIEW / 2 - pos.x) / scale;
    const cy = (VIEW / 2 - pos.y) / scale;
    const ns = base * nz;
    setZoom(nz);
    const nw = img.naturalWidth * ns;
    const nh = img.naturalHeight * ns;
    setPos({ x: Math.min(0, Math.max(VIEW - nw, VIEW / 2 - cx * ns)), y: Math.min(0, Math.max(VIEW - nh, VIEW / 2 - cy * ns)) });
  };

  const save = async () => {
    setSaving(true); setErr(null);
    try {
      const c = document.createElement('canvas');
      c.width = OUT; c.height = OUT;
      const g = c.getContext('2d')!;
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, -pos.x / scale, -pos.y / scale, VIEW / scale, VIEW / scale, 0, 0, OUT, OUT);
      // WebP where the browser can write it (Safari cannot: it gives PNG back), JPEG otherwise; smaller until it fits.
      let url = c.toDataURL('image/webp', 0.86);
      const type = url.startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg';
      for (let q = 0.86; ; q -= 0.12) {
        url = c.toDataURL(type, q);
        if (url.length <= MAX_URL || q < 0.3) break;
      }
      if (url.length > MAX_URL) throw new Error('That picture would not get small enough. Try another.');
      await api('/me/avatar', { method: 'PUT', body: { dataUrl: url } });
      await reloadAvatars();
      toast.success('Picture saved');
      onSaved();
    } catch (e) { setErr((e as Error).message); }
    setSaving(false);
  };

  return (
    <Modal open onClose={onClose} size="sm" icon={<Camera />} title="Place your picture" busy={saving} error={err}
      description="Drag to move it. Zoom to fit your face in the circle."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={saving} onClick={() => void save()}>Save picture</Button></>}>
      <div className="flex flex-col items-center gap-4">
        <div
          role="img" aria-label="Your picture, as it will be cropped" tabIndex={0}
          className="relative cursor-grab touch-none select-none overflow-hidden rounded-box bg-surface-3 outline-none focus-visible:ring-2 focus-visible:ring-primary active:cursor-grabbing"
          style={{ width: VIEW, height: VIEW }}
          onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); drag.current = { px: e.clientX, py: e.clientY, x: pos.x, y: pos.y }; }}
          onPointerMove={(e) => { const d = drag.current; if (d) setPos(clamp(d.x + e.clientX - d.px, d.y + e.clientY - d.py)); }}
          onPointerUp={() => { drag.current = null; }}
          onWheel={(e) => zoomTo(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08))}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 20 : 5;
            const m: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
            if (m[e.key]) { e.preventDefault(); setPos(clamp(pos.x + m[e.key][0], pos.y + m[e.key][1])); }
            if (e.key === '+' || e.key === '=') zoomTo(zoom * 1.1);
            if (e.key === '-') zoomTo(zoom / 1.1);
          }}>
          <img src={img.src} alt="" draggable={false} className="pointer-events-none absolute max-w-none" style={{ left: pos.x, top: pos.y, width: w, height: h }} />
          {/* The circle it will be shown in; outside it is dimmed. */}
          <div className="pointer-events-none absolute inset-0 rounded-full shadow-[0_0_0_999px_rgba(0,0,0,0.55)]" />
          <div className="pointer-events-none absolute inset-0 rounded-full border-2 border-white/80" />
        </div>
        <label className="flex w-full max-w-[260px] items-center gap-2.5 text-fg-3">
          <ZoomOut className="size-4 shrink-0" aria-hidden="true" />
          <input type="range" min={1} max={4} step={0.01} value={zoom} onChange={(e) => zoomTo(Number(e.target.value))} aria-label="Zoom" className="flex-1 accent-[var(--primary)]" />
          <ZoomIn className="size-4 shrink-0" aria-hidden="true" />
        </label>
      </div>
    </Modal>
  );
}
