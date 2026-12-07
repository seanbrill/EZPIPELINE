// What the pages in the window may ask of the app: no more than this. It is the same for
// the app's own pages (first launch, About) and for the EZPipeline the window shows,
// which may be a server somewhere else; main.mjs checks where each request came from.
const { contextBridge, ipcRenderer } = require("electron");

const on = (channel, cb) => {
  const h = (_e, v) => cb(v);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
};

contextBridge.exposeInMainWorld("ezpDesktop", {
  platform: process.platform,
  /** { version, electron, node, mode, server, dataDir, logsDir, instance } */
  info: () => ipcRenderer.invoke("ezp:info"),

  // First launch.
  probe: (url) => ipcRenderer.invoke("ezp:probe", url),
  /** Docker and Podman here: [{ engine, label, version, running, note }] */
  engines: () => ipcRenderer.invoke("ezp:engines"),

  // Connections (2.1.0, f185): the tag at the top, switching, Manage connections.
  connections: {
    list: () => ipcRenderer.invoke("ezp:connections", "list"),
    switchTo: (id) => ipcRenderer.invoke("ezp:connections", "switch", id),
    probe: (url) => ipcRenderer.invoke("ezp:connections", "probe", url),
    add: (url) => ipcRenderer.invoke("ezp:connections", "add", url),
    remember: (url) => ipcRenderer.invoke("ezp:connections", "remember", url),
    rename: (id, label) => ipcRenderer.invoke("ezp:connections", "rename", { id, label }),
    launch: (id) => ipcRenderer.invoke("ezp:connections", "launch", id),
    order: (ids) => ipcRenderer.invoke("ezp:connections", "order", ids),
    keepLocal: (on) => ipcRenderer.invoke("ezp:connections", "keep-local", on),
    remove: (id) => ipcRenderer.invoke("ezp:connections", "remove", id),
    /** Connections ▸ Manage / Add in the app's menu. */
    onOpen: (cb) => on("ezp:connections-open", cb),
  },

  // Settings › Where it runs (2.1.0): how this computer runs it, and moving it.
  where: () => ipcRenderer.invoke("ezp:where"),
  move: {
    start: (opts) => ipcRenderer.invoke("ezp:move", "start", opts),
    state: () => ipcRenderer.invoke("ezp:move", "state"),
    checkImage: (engine) => ipcRenderer.invoke("ezp:move", "check-image", engine),
    deleteKept: (runtime) => ipcRenderer.invoke("ezp:move", "delete-kept", runtime),
    clear: () => ipcRenderer.invoke("ezp:move", "clear"),
    onChange: (cb) => on("ezp:move", cb),
  },
  choose: (choice) => ipcRenderer.invoke("ezp:choose", choice),
  onStarting: (cb) => on("ezp:starting", cb),

  // Updates (the card at the foot of the sidebar, and About).
  update: {
    state: () => ipcRenderer.invoke("ezp:update", "state"),
    check: () => ipcRenderer.invoke("ezp:update", "check"),
    download: () => ipcRenderer.invoke("ezp:update", "download"),
    // Update: download, check, and restart once no run is going.
    install: () => ipcRenderer.invoke("ezp:update", "update"),
    cancel: () => ipcRenderer.invoke("ezp:update", "cancel"),
    restart: (whenIdle) => ipcRenderer.invoke("ezp:update", whenIdle ? "restart-idle" : "restart"),
    dismiss: () => ipcRenderer.invoke("ezp:update", "dismiss"),
    onChange: (cb) => on("ezp:update", cb),
  },

  /** Connected to a server elsewhere: the page tells the tray what is running. */
  reportState: (s) => ipcRenderer.send("ezp:state", s),
  changeServer: () => ipcRenderer.invoke("ezp:change-server"),
  showDataFolder: () => ipcRenderer.invoke("ezp:show-data"),
  showLog: () => ipcRenderer.invoke("ezp:show-log"),
  openExternal: (url) => ipcRenderer.invoke("ezp:open-external", url),
  /** The system's camera switch for apps (2.4.4, f204), when the camera was turned off for EZPipeline. */
  openCameraSettings: () => ipcRenderer.invoke("ezp:camera-settings"),

  // Settings › Where it runs › Run pipelines on this Mac (2.4.0, f201), for the server the page is from.
  runner: {
    /** { name, os, arch, appVersion }: this computer, to turn it on with. */
    computer: () => ipcRenderer.invoke("ezp:runner", "computer"),
    /** { available, why?, id, on, folder, connected, error, busy, pipeline, since, lastRanAt } */
    state: () => ipcRenderer.invoke("ezp:runner", "state"),
    /** With { id, secret } from POST /runners, or nothing to turn the one it has back on. */
    enable: (creds) => ipcRenderer.invoke("ezp:runner", "enable", creds ?? null),
    disable: () => ipcRenderer.invoke("ezp:runner", "disable"),
    forget: () => ipcRenderer.invoke("ezp:runner", "forget"),
    openFolder: () => ipcRenderer.invoke("ezp:runner", "open-folder"),
    onChange: (cb) => on("ezp:runner", cb),
  },

  /** Touch ID on this Mac, for the EZPipeline on this computer: { ok, message? }. The app vouches to the server. */
  touchId: (reason, challengeId) => ipcRenderer.invoke("ezp:touchid", reason, challengeId),
  canTouchId: () => ipcRenderer.invoke("ezp:can-touchid"),
});
