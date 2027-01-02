import React, { useCallback, useEffect, useState } from 'react';
import { Key, Plus, Trash2, CheckCircle2, XCircle, AlertTriangle, HelpCircle, KeyRound, Copy, MoreHorizontal, PlugZap, ChevronDown } from 'lucide-react';
import { Button, IconButton } from '../ui/Button';
import { Input, Select, Textarea } from '../ui/Field';
import { Switch } from '../ui/Toggle';
import { Menu } from '../ui/Menu';
import { ErrorState } from '../ui/Feedback';
import { cx } from '../ui/cx';
import { useAuth } from '../../contexts/AuthContext';
import { useConfirm } from '../../contexts/ConfirmationContext';
import { useToast } from '../../contexts/ToastContext';
import API_URL from '../../config/api';
import { errorText } from '../../lib/api';

/**
 * The git credentials a group's pipelines run with.
 *
 * THE SCREEN THAT WOULD HAVE PREVENTED THE INCIDENT. "Promote to production"
 * failed with "the key you are authenticating with has been marked as read
 * only", and the reply was the finding: "not even sure how the git credentials
 * were set for ezpipeline". There was nowhere to look. The credential was an
 * SSH key in a Docker volume, named on no screen, with its permissions living
 * on GitHub.
 *
 * So the list shows WHAT THE CREDENTIAL CAN DO, not only that one exists, and
 * "never tested" is its own state rather than being collapsed into "no". The
 * read-only key was never-tested for its entire life, and a screen that showed
 * a red cross would at least have been wrong loudly.
 *
 * AND A KEY CAN BE MADE HERE. Giving this server a second repository used to
 * mean `docker exec ... ssh-keygen`, a second command to print the public
 * half, an edit to the server's own Dockerfile so ssh knew which key went
 * with which repository, and a rebuild. "Generate a key" does the first two
 * and the switch beside each key does the rest: pipelines and watches in the
 * group read with it. The public half stays on the row, because it is the
 * half a person needs and it is not a secret.
 */

interface Cred {
    id: number;
    group: string;
    name: string;
    kind: 'ssh_key' | 'token';
    username: string | null;
    createdAt: string;
    /** The half that is added to the repository. Null for a key that was pasted in. */
    publicKey: string | null;
    /** Whether pipelines and watches in this group read with it. */
    useForReads: boolean;
    test: {
        at: string | null;
        identity: string | null;
        canRead: boolean | null;
        canWrite: boolean | null;
        error: string | null;
    };
}

const GitCredentialManager: React.FC<{ group: string }> = ({ group }) => {
    const { token } = useAuth();
    const { confirm } = useConfirm();
    const toast = useToast();
    const g = encodeURIComponent(group);

    const [creds, setCreds] = useState<Cred[] | null>(null);
    const [adding, setAdding] = useState(false);
    const [testing, setTesting] = useState<number | null>(null);
    const [form, setForm] = useState({ name: '', kind: 'ssh_key' as Cred['kind'], secret: '', username: '' });
    const [generating, setGenerating] = useState(false);
    const [generateName, setGenerateName] = useState('');
    const [busy, setBusy] = useState(false);
    // The repository a test is run against. Blank means this group's own
    // watch, which is right once there is one and impossible before: a key is
    // made, added to the forge and tested BEFORE the watch that will use it.
    const [testRepo, setTestRepo] = useState('');
    const [shown, setShown] = useState<number | null>(null);
    // A failed load is not an empty list: "None yet" would tell the person this
    // group has no keys when the request simply did not answer. So the failure
    // goes to loadError and creds is left as it was. While loadError is set the
    // body shows the error in place of the list, so old rows are never shown as
    // current, and the header count is blank instead of a stale number.
    const [loadError, setLoadError] = useState<string | null>(null);

    const load = useCallback(async () => {
        if (!token) return;
        try {
            const res = await fetch(`${API_URL}/api/git-credentials/${g}`, {
                headers: { Authorization: `Bearer ${token}` },
            });
            if (!res.ok) {
                throw new Error(errorText(await res.json().catch(() => null)) || String(res.status));
            }
            const data: { credentials?: Cred[] } = await res.json();
            setCreds(data.credentials || []);
            setLoadError(null);
        } catch (e) {
            setLoadError((e as Error).message);
        }
    }, [token, g]);

    useEffect(() => { void load(); }, [load]);

    const save = async () => {
        try {
            const res = await fetch(`${API_URL}/api/git-credentials/${g}`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify(form),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(errorText(data) || String(res.status));
            toast.success(`Saved ${form.name}. Test it before something depends on it.`);
            setForm({ name: '', kind: 'ssh_key', secret: '', username: '' });
            setAdding(false);
            await load();
        } catch (e) {
            toast.error((e as Error).message);
        }
    };

    const generate = async () => {
        setBusy(true);
        try {
            const res = await fetch(`${API_URL}/api/git-credentials/${g}/generate`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: generateName }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(errorText(data) || String(res.status));
            toast.success(`Made ${generateName}. Add its public key to the repository, then test it.`);
            setGenerateName('');
            setGenerating(false);
            await load();
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setBusy(false);
        }
    };

    const setReads = async (c: Cred, on: boolean) => {
        try {
            const res = await fetch(`${API_URL}/api/git-credentials/${g}/${c.id}`, {
                method: 'PUT',
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ useForReads: on }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(errorText(data) || String(res.status));
            toast.success(on
                ? `Pipelines and watches in ${group} now read with ${c.name}`
                : `${c.name} is no longer read with. Pipelines here are back on the host's own key.`);
            await load();
        } catch (e) {
            toast.error((e as Error).message);
        }
    };

    const copyPublicKey = async (c: Cred) => {
        if (!c.publicKey) return;
        try {
            await navigator.clipboard.writeText(c.publicKey);
            toast.success('Public key copied');
        } catch {
            // No clipboard without https or a user gesture the browser accepts.
            // The key is on the screen to be selected by hand, so say that.
            toast.error('Could not copy. Select the key and copy it by hand.');
        }
    };

    const test = async (c: Cred) => {
        setTesting(c.id);
        try {
            const res = await fetch(`${API_URL}/api/git-credentials/${g}/${c.id}/test`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify(testRepo.trim() ? { repoUrl: testRepo.trim() } : {}),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(errorText(data) || String(res.status));
            // The WRITE result is the one worth announcing, because it is the
            // one that was silently wrong for months. Unless the key is only
            // there to be read with: then reading is the whole job, and
            // calling a read-only deploy key a failure would send somebody to
            // give it write access it should not have.
            if (data.test?.canWrite) toast.success(`${c.name} can read and write ${data.repoUrl}`);
            else if (data.test?.canRead && c.useForReads) toast.success(`${c.name} can read ${data.repoUrl}, which is what a clone and a watch need`);
            else if (data.test?.canRead) toast.error(`${c.name} can READ but not WRITE. A merge would fail.`);
            else toast.error(`${c.name} could not reach the repository`);
            await load();
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setTesting(null);
        }
    };

    const remove = async (c: Cred) => {
        if (!(await confirm({
            title: `Delete ${c.name}?`,
            message: 'Any pipeline in this group that used it will fall back to whatever the host has, which is how the last problem started.',
            confirmText: 'Delete',
            // `isDangerous`, which is what ConfirmOptions actually declares.
            // As `danger` it was silently ignored, so the one confirmation in
            // this app that deletes a credential did not look like it.
            isDangerous: true,
        }))) return;
        try {
            const res = await fetch(`${API_URL}/api/git-credentials/${g}/${c.id}`, {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${token}` },
            });
            if (!res.ok) throw new Error(String(res.status));
            await load();
        } catch (e) {
            toast.error((e as Error).message);
        }
    };

    /** Three states, not two. "Never tested" is the one that bit. */
    const verdict = (c: Cred) => {
        if (c.test.at === null) return { tone: 'text-warn', icon: <HelpCircle className="size-3.5" />, text: 'Never tested' };
        if (c.test.canWrite) return { tone: 'text-primary-hi', icon: <CheckCircle2 className="size-3.5" />, text: 'Can read and write' };
        // Read only is the RIGHT answer for a key that is read with, and amber would say otherwise.
        if (c.test.canRead && c.useForReads) return { tone: 'text-primary-hi', icon: <CheckCircle2 className="size-3.5" />, text: 'Can read: all a clone and a watch need. It cannot push.' };
        if (c.test.canRead) return { tone: 'text-warn', icon: <AlertTriangle className="size-3.5" />, text: 'Read only: a merge or a push will fail' };
        return { tone: 'text-fail', icon: <XCircle className="size-3.5" />, text: 'Cannot reach the repository' };
    };
    const name = group.split('/').pop();

    return (
        <div className="flex flex-col gap-3">
            <p className="text-[13px] text-fg-2">
                What this group&rsquo;s pipelines and watches use to read git, here and in the groups inside it.
                Without one, git uses whatever the server host happens to have: unnamed, and unreadable from here.
            </p>

            <div className="overflow-hidden rounded-box border border-line">
                <div className="flex h-[46px] items-center gap-2 border-b border-line bg-surface-2 pl-3.5 pr-2">
                    <b className="truncate text-[13.5px] font-semibold">Keys on {name}</b>
                    <span className="font-mono text-[11.5px] text-fg-3">{loadError === null ? (creds?.length ?? '') : ''}</span>
                    <span className="flex-1" />
                    <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => { setAdding(true); setGenerating(false); }}>Add one you have</Button>
                    <Button size="sm" variant="primary" icon={<KeyRound className="size-3.5" />} onClick={() => { setGenerating(true); setAdding(false); }}>Generate a key</Button>
                </div>

                {generating && (
                    <div className="flex flex-col gap-2 border-b border-line bg-bg-2 p-3.5">
                        <Input autoFocus aria-label="Name for the new key" placeholder="Name you will recognise, e.g. FileFreak.io deploy key"
                            value={generateName} onChange={(e) => setGenerateName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && generateName.trim() && void generate()} />
                        <p className="text-[12px] leading-relaxed text-fg-3">
                            A new key is made on this server. Its private half is encrypted and stored without ever being shown; its public half
                            appears on the row, for you to add to the repository (GitHub: the repository&rsquo;s Settings › Deploy keys). Leave
                            &ldquo;Allow write access&rdquo; unticked for a key that pipelines only clone with.
                        </p>
                        <div className="flex gap-2">
                            <Button size="sm" variant="primary" loading={busy} loadingText="Making it…" disabled={generateName.trim() === ''} onClick={() => void generate()}>Generate</Button>
                            <Button size="sm" variant="ghost" onClick={() => setGenerating(false)}>Cancel</Button>
                        </div>
                    </div>
                )}

                {adding && (
                    <div className="flex flex-col gap-2 border-b border-line bg-bg-2 p-3.5">
                        <Input autoFocus placeholder="Name you will recognise, e.g. notch.fm deploy key" aria-label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                        <Select aria-label="Kind" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as Cred['kind'] })}>
                            <option value="ssh_key">SSH key (a deploy key, or your own)</option>
                            <option value="token">Token (a personal access token)</option>
                        </Select>
                        {form.kind === 'token' && <Input placeholder="Username (GitHub ignores it; other hosts do not)" aria-label="Username" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />}
                        <Textarea mono rows={5} aria-label="Secret" value={form.secret} onChange={(e) => setForm({ ...form, secret: e.target.value })}
                            placeholder={form.kind === 'ssh_key' ? '-----BEGIN OPENSSH PRIVATE KEY-----\n...\nThe PRIVATE half: the file without .pub' : 'ghp_... or github_pat_...'} />
                        <p className="text-[12px] text-fg-3">Encrypted before it is stored and never shown again. To change it, delete this one and add another.</p>
                        <div className="flex gap-2">
                            <Button size="sm" variant="primary" disabled={!form.name.trim() || !form.secret.trim()} onClick={() => void save()}>Save</Button>
                            <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>Cancel</Button>
                        </div>
                    </div>
                )}

                {loadError !== null ? (
                    <ErrorState
                        title="Could not load the keys"
                        detail={loadError}
                        action={<Button size="sm" onClick={() => void load()}>Try again</Button>}
                    />
                ) : creds === null ? (
                    <p className="px-4 py-5 text-center text-[13px] text-fg-3">Loading…</p>
                ) : creds.length === 0 ? (
                    <p className="px-4 py-5 text-center text-[13px] text-fg-3">None yet. Pipelines here fall back to the host&rsquo;s own git configuration.</p>
                ) : (
                    <ul>
                        {creds.map((c) => {
                            const v = verdict(c);
                            const open = shown === c.id;
                            return (
                                <li key={c.id} className="border-t border-line px-3.5 py-3 first:border-t-0">
                                    <div className="flex items-start gap-3">
                                        <span className="grid size-8 shrink-0 place-items-center rounded-ctl bg-surface-3 text-fg-2"><Key className="size-4" /></span>
                                        <div className="min-w-0 flex-1">
                                            <div className="flex min-w-0 items-baseline gap-2">
                                                <b className="truncate text-[13.5px] font-medium">{c.name}</b>
                                                <span className="shrink-0 font-mono text-[10.5px] uppercase tracking-[0.08em] text-fg-3">{c.kind === 'ssh_key' ? 'SSH key' : 'Token'}</span>
                                            </div>
                                            <p className={cx('mt-0.5 flex items-center gap-1.5 text-[12.5px]', v.tone)}>{v.icon}{v.text}</p>
                                            {/* The greeting is what identified the incident: GitHub names a REPOSITORY
                                                for a deploy key and a USER for a personal one. */}
                                            {c.test.identity && <p className="mt-0.5 truncate font-mono text-[11.5px] text-fg-3">{c.test.identity}</p>}
                                            {c.test.error && !(c.useForReads && c.test.canRead) && <p className="mt-0.5 text-[12px] leading-relaxed text-warn">{c.test.error}</p>}
                                        </div>
                                        {c.kind === 'ssh_key' && (
                                            <label className="flex shrink-0 cursor-pointer items-center gap-2 pt-1 text-[12.5px] text-fg-2" title="Pipelines and watches in this group, and in the groups inside it, read with this key. Leave it off for a key that can push.">
                                                <Switch checked={c.useForReads} onChange={(on) => void setReads(c, on)} />Used for reads
                                            </label>
                                        )}
                                        <Button size="sm" variant="secondary" loading={testing === c.id} icon={<PlugZap className="size-3.5" />} onClick={() => void test(c)}>Test</Button>
                                        <Menu title={c.name} trigger={<IconButton size="sm" label={`More for ${c.name}`}><MoreHorizontal className="size-4" /></IconButton>}
                                            items={[
                                                ...(c.publicKey ? [{ label: 'Copy the public key', icon: <Copy className="size-4" />, onSelect: () => void copyPublicKey(c) }] : []),
                                                { label: 'Delete', icon: <Trash2 className="size-4" />, danger: true, onSelect: () => void remove(c) },
                                            ]} />
                                    </div>
                                    {c.publicKey && (
                                        <div className="mt-2 pl-11">
                                            <button type="button" onClick={() => setShown(open ? null : c.id)} className="inline-flex items-center gap-1 text-[12px] text-fg-2 hover:text-fg">
                                                <ChevronDown className={cx('size-3.5 transition-transform', !open && '-rotate-90')} />Public key: add it to the repository as a deploy key
                                            </button>
                                            {open && (
                                                <div className="mt-1.5 flex items-start gap-2">
                                                    <pre data-testid={`public-key-${c.id}`} className="min-w-0 flex-1 select-all whitespace-pre-wrap break-all rounded-ctl border border-line bg-log-bg p-2 font-mono text-[11.5px] text-log-fg">{c.publicKey}</pre>
                                                    <IconButton size="sm" label={`Copy the public key of ${c.name}`} onClick={() => void copyPublicKey(c)}><Copy className="size-3.5" /></IconButton>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                )}

                <div className="flex items-center gap-2.5 border-t border-line bg-bg-2 px-3.5 py-2.5">
                    <label htmlFor="cred-test-repo" className="shrink-0 text-[12.5px] text-fg-2">Test against</label>
                    <Input id="cred-test-repo" mono className="flex-1" placeholder="Blank uses this group's watch · git@github.com:owner/repo.git" value={testRepo} onChange={(e) => setTestRepo(e.target.value)} />
                </div>
            </div>
            <p className="text-[12px] text-fg-3">Keys are encrypted on the server. Only the public half is ever shown. The merge action uses a credential stored on its own group.</p>
        </div>
    );
};

export default GitCredentialManager;
