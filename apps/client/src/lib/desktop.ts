/**
 * The desktop app's bridge (apps/desktop/electron/preload.cjs). Undefined in a browser:
 * everything that uses it is drawn only inside the app.
 */
export interface UpdateState {
  /** updated: the first start of a new version (2.1.0). */
  phase: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'failed' | 'manual' | 'updated';
  current: string;
  version?: string;
  /** The release's NOTES.md (lib/releaseNotes.ts); null when it has none or the app predates 2.1.0. */
  notes?: string | null;
  size?: number | null;
  got?: number;
  total?: number;
  /** When the download started (ms), for about how long is left. */
  startedAt?: number;
  /** updated: the version it was, when the app knows. */
  from?: string | null;
  message?: string;
  mismatch?: boolean;
  page?: string;
  waiting?: boolean;
}
export interface DesktopInfo {
  version: string; electron: string; node: string; platform: string;
  mode: 'local' | 'remote' | null; where: string; server: string | null;
  dataDir: string | null; logsDir: string | null; instance: string | null; update: UpdateState;
  /** On this computer (2.1.0): natively, or in a container. Older apps leave these out. */
  runtime?: 'native' | 'container' | null;
  container?: { engine: Engine; label: string; image: string; name: string; volume: string } | null;
}

export type Engine = 'docker' | 'podman';
/** Docker or Podman on this computer, and whether it answers now. */
export interface EngineInfo { engine: Engine; label: string; version: string | null; running: boolean; note: string }
/** A copy kept on this computer after a move: never running. */
export interface KeptCopy { runtime: 'native' | 'container'; engine?: Engine; label?: string; at: string; kb: number; where: string }
export interface MoveStep { id: 'idle' | 'paused' | 'copied' | 'started' | 'checked' | 'opened' | 'resumed' | 'old'; label: string; state: 'todo' | 'now' | 'done' | 'failed'; detail: string | null }
export interface MoveState {
  phase: 'idle' | 'moving' | 'done' | 'failed';
  from?: 'native' | 'container'; to?: 'native' | 'container'; engine?: Engine; keep?: boolean;
  steps?: MoveStep[] | null; error?: string | null; log?: string | null; putBack?: boolean;
  startedAt?: number; endedAt?: number;
}
/** Settings › Where it runs: how this computer runs EZPipeline. */
export interface WhereState {
  runtime: 'native' | 'container'; engine: Engine | null; label: string | null; image: string | null; volume: string | null;
  dataDir: string | null; address: string | null; version: string; kept: KeptCopy[]; move: MoveState;
}
/** One of the connections the window can show (2.1.0, f185): this computer, or a server elsewhere. */
export interface Connection {
  id: string;                     // "local", or the server's URL
  kind: 'local' | 'remote';
  label: string;
  /** This computer: "Natively", or "In a container on Docker". */
  how?: string;
  host?: string; url?: string; name?: string | null; version?: string | null;
  /** Given a name here, rather than the server's own. */
  renamed?: boolean;
  /** It answered just now (this computer: its server is running). */
  reachable: boolean;
  lastSeen?: string | null;
  /** What runs and waits there; null when not known. A server elsewhere says so only while it is shown. */
  running: number | null; waiting: number | null;
  /** When a server elsewhere last said (ms). */
  reportedAt?: number | null;
  pipelines?: number | null;
}
export interface ConnectionsView {
  current: string | null;
  /** What opens at launch, and what was chosen for it ("last": the one shown last). */
  launch: string | null; launchChosen: string;
  keepLocal: boolean;
  list: Connection[];
}
/** Settings › Where it runs › Run pipelines on this Mac (2.4.0, f201), for the server the window shows. */
export interface RunnerHere {
  available: boolean;
  /** Not available: why (a server reached over plain http elsewhere). */
  why?: string;
  /** The runner this computer is for that server, once turned on. */
  id?: string | null;
  on?: boolean;
  /** Where pipelines' folders are. */
  folder?: string;
  connected?: boolean;
  error?: string | null;
  /** Commands running here now, the pipeline last prepared, since when it has been busy, when it last ran one. */
  busy?: number;
  pipeline?: string | null;
  since?: string | null;
  lastRanAt?: string | null;
}
export interface ThisComputer { name: string; os: string; arch: string; appVersion: string }

export type ProbeResult = { ok: true; origin: string; name: string; version: string | null; secure: boolean } | { ok: false; message: string };
export interface TrayRun { id: string; pipeline: string; number: number; step: string | null; percent: number; endedAt?: string | null }
interface Bridge {
  platform: string;
  info(): Promise<DesktopInfo>;
  /** 2.1.0 and later. */
  engines?(): Promise<EngineInfo[]>;
  where?(): Promise<WhereState | null>;
  move?: {
    start(opts: { to: 'native' | 'container'; engine?: Engine; keep: boolean }): Promise<MoveState>;
    state(): Promise<MoveState>;
    checkImage(engine: Engine): Promise<{ ok: boolean; image?: string; here?: boolean; message?: string }>;
    deleteKept(runtime: 'native' | 'container'): Promise<{ ok: boolean; message?: string }>;
    clear(): Promise<MoveState>;
    onChange(cb: (s: MoveState) => void): () => void;
  };
  showLog?(): Promise<void>;
  /** 2.4.0: run pipelines on this computer for the server the window shows. */
  runner?: {
    computer(): Promise<ThisComputer>;
    state(): Promise<RunnerHere>;
    enable(creds?: { id: string; secret: string } | null): Promise<RunnerHere>;
    disable(): Promise<RunnerHere>;
    forget(): Promise<RunnerHere>;
    openFolder(): Promise<void>;
    onChange(cb: () => void): () => void;
  };
  /**
   * Touch ID (2.2.0): the Mac asks, and on a pass the app vouches for the challenge to its own
   * server. Only in the app that runs EZPipeline on this Mac; absent before 2.2.0.
   */
  touchId?(reason: string, challengeId: string): Promise<{ ok: boolean; message?: string }>;
  canTouchId?(): Promise<boolean>;
  connections?: {
    list(): Promise<ConnectionsView>;
    switchTo(id: string): Promise<{ ok: boolean }>;
    probe(url: string): Promise<ProbeResult>;
    /** Probed, kept and shown: the window goes to its sign-in. */
    add(url: string): Promise<ProbeResult>;
    /** Kept without being shown (the self-host wizard's new server), once it answers as EZPipeline. */
    remember(url: string): Promise<ConnectionsView>;
    rename(id: string, label: string): Promise<ConnectionsView>;
    launch(id: string): Promise<ConnectionsView>;
    order(ids: string[]): Promise<ConnectionsView>;
    keepLocal(on: boolean): Promise<ConnectionsView>;
    remove(id: string): Promise<ConnectionsView>;
    /** The app's Connections menu: Manage Connections… or Add a Connection…. */
    onOpen(cb: (o: { add?: boolean }) => void): () => void;
  };
  update: {
    state(): Promise<UpdateState>;
    check(): Promise<UpdateState>;
    download(): Promise<UpdateState>;
    /** Update: download, check, and restart once no run is going. Not in an app before 2.1.0. */
    install?(): Promise<UpdateState>;
    cancel(): Promise<UpdateState>;
    restart(whenIdle?: boolean): Promise<UpdateState>;
    dismiss(): Promise<UpdateState>;
    onChange(cb: (s: UpdateState) => void): () => void;
  };
  reportState(s: { instance?: string; running: TrayRun[]; waiting: TrayRun[]; failed: TrayRun[] }): void;
  changeServer(): Promise<void>;
  showDataFolder(): Promise<void>;
  openExternal(url: string): Promise<void>;
  /** 2.4.4 on: the system's camera switch for apps (System Settings › Privacy & Security › Camera). */
  openCameraSettings?(): Promise<void>;
}

export const desktop: Bridge | undefined = (window as unknown as { ezpDesktop?: Bridge }).ezpDesktop;
/** On a Mac the app hides the title bar and the page draws it (DesktopTitleBar). */
export const desktopMac = desktop?.platform === 'darwin';
