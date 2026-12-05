/* eslint-disable */
// Landing sections (f36; 2.2 in f196: today's app, gates, safety, agents, your phone).
// Generated from the design sheet, then wired by hand where marked LIVE.
import Link from "next/link";
import type { ReactNode } from "react";
import { GITHUB } from "../../lib/site";
import { CopyButton } from "../CopyButton";
import { DownloadButton, ReleaseMeta } from "../Downloads";
import { Mark } from "../icons";

// Lucide shapes, as the app draws them.
const Svg = ({ children, sm }: { children: ReactNode; sm?: boolean }) => <svg className={sm ? "ic ic-sm" : "ic"} viewBox="0 0 24 24">{children}</svg>;
const Ok = ({ sm }: { sm?: boolean }) => <Svg sm={sm}><circle cx="12" cy="12" r="10" /><path d="m9 12 2 2 4-4" /></Svg>;
const Tick = () => <svg className="ic" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5" /></svg>;
const Chev = () => <Svg sm><path d="m9 18 6-6-6-6" /></Svg>;
const Branch = () => <Svg sm><line x1="6" x2="6" y1="3" y2="15" /><circle cx="18" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M18 9a9 9 0 0 1-9 9" /></Svg>;
const ShieldCheck = () => <Svg><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" /><path d="m9 12 2 2 4-4" /></Svg>;
const Phone = () => <Svg><rect width="14" height="20" x="5" y="2" rx="2" ry="2" /><path d="M12 18h.01" /></Svg>;
const Fingerprint = () => <Svg><path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4" /><path d="M14 13.12c0 2.38 0 6.38-1 8.88" /><path d="M17.29 21.02c.12-.6.43-2.3.5-3.02" /><path d="M2 12a10 10 0 0 1 18-6" /><path d="M2 16h.01" /><path d="M21.8 16c.2-2 .131-5.354 0-6" /><path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2" /><path d="M8.65 22c.21-.66.45-1.32.57-2" /><path d="M9 6.8a6 6 0 0 1 9 5.2v2" /></Svg>;
const TextCursor = () => <Svg><path d="M5 4h1a3 3 0 0 1 3 3 3 3 0 0 1 3-3h1" /><path d="M13 20h-1a3 3 0 0 1-3-3 3 3 0 0 1-3 3H5" /><path d="M5 16H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h1" /><path d="M13 8h7a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-7" /><path d="M9 7v10" /></Svg>;
const ListChecks = () => <Svg><path d="m3 17 2 2 4-4" /><path d="m3 7 2 2 4-4" /><path d="M13 6h8" /><path d="M13 12h8" /><path d="M13 18h8" /></Svg>;
const Split = () => <Svg><path d="M16 3h5v5" /><path d="M8 3H3v5" /><path d="M12 22v-8.3a4 4 0 0 0-1.172-2.872L3 3" /><path d="m15 9 6-6" /></Svg>;
const Help = () => <Svg><circle cx="12" cy="12" r="10" /><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" /><path d="M12 17h.01" /></Svg>;
const Github = () => <Svg><path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" /><path d="M9 18c-4.51 2-5-2-7-2" /></Svg>;

export function LandingSections() {
  return (
    <>
<section className="hero">
  <div className="hero-grid"></div><div className="hero-glow"></div>
  <svg viewBox="0 0 1440 680" aria-hidden="true" style={{ position: "absolute", left: "0", top: "-30px", width: "1440px", height: "680px", pointerEvents: "none" }}><defs><linearGradient id="rg" x1="0" x2="1440" y1="0" y2="0" gradientUnits="userSpaceOnUse"><stop offset=".12" stopColor="#34d399" stopOpacity="0" /><stop offset=".3" stopColor="#34d399" stopOpacity=".55" /><stop offset=".7" stopColor="#34d399" stopOpacity=".55" /><stop offset=".9" stopColor="#34d399" stopOpacity="0" /></linearGradient><linearGradient id="pk" x1="0" x2="1"><stop offset="0" stopColor="#6ee7b7" stopOpacity="0" /><stop offset="1" stopColor="#6ee7b7" /></linearGradient></defs><g opacity=".5"><path d="M577 54H313V626H577M313 340H929M731 54H1127L731 626H1111" fill="none" stroke="url(#rg)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></g><rect x="700" y="339" width="190" height="2" rx="1" fill="url(#pk)" opacity=".6" /><circle cx="929" cy="340" r="22" fill="#10b981" opacity=".12" /><circle cx="929" cy="340" r="6" fill="#6ee7b7" opacity=".85" /><circle cx="1127" cy="626" r="16" fill="#09090b" stroke="#6ee7b7" strokeOpacity=".6" strokeWidth="2" /><circle cx="1127" cy="626" r="5" fill="#6ee7b7" opacity=".7" /></svg>
  <div className="wrap">
    <Link className="pill" href="/download/#versions"><span className="new">New in 2.2</span><b>Gates that ask, pipelines only a person starts, and passkeys</b><svg className="ic ic-sm" viewBox="0 0 24 24"><path d="m9 18 6-6-6-6" /></svg></Link>
    <h1 className="disp"><span className="gw">CI/CD you run</span><br /><span className="ge">yourself.</span></h1>
    <p className="lead">Write a pipeline in YAML or in the visual editor. EZPipeline runs each step as a shell command on your own machine and streams the log to your browser as it prints. Free and open source.</p>
    <div className="cta">
      {/* LIVE */}<DownloadButton />
      <a className="btn btn-secondary btn-xl" href={GITHUB}><Github />View on GitHub</a>
    </div>
    {/* LIVE */}<ReleaseMeta />

    <div className="shot" aria-hidden="true">
      <div className="shot-glow"></div>
      <div className="win">
        <div className="win-bar"><span className="tl"><i></i><i></i><i></i></span><span className="win-title">EZPipeline</span></div>
        <div className="win-body" style={{ height: "600px" }}>
          <aside className="side">
            <span className="logo" style={{ padding: "4px 6px" }}><Mark /><span><b>EZ</b>Pipeline</span></span>
            <div className="srch"><svg className="ic ic-sm" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></svg>Search<span className="kbd">⌘K</span></div>
            <span className="nav on"><Svg><rect width="7" height="9" x="3" y="3" rx="1" /><rect width="7" height="5" x="14" y="3" rx="1" /><rect width="7" height="9" x="14" y="12" rx="1" /><rect width="7" height="5" x="3" y="16" rx="1" /></Svg>Dashboard</span>
            <span className="nav"><Svg><rect width="8" height="8" x="3" y="3" rx="2" /><path d="M7 11v4a2 2 0 0 0 2 2h4" /><rect width="8" height="8" x="13" y="13" rx="2" /></Svg>Pipelines<span className="n">14</span></span>
            <span className="nav"><Svg><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" /></Svg>Docs</span>
            <div className="eyebrow gl">Starred</div>
            <div className="grp" style={{ color: "var(--text)" }}>4SeasonsWharton<span className="dot pulse" style={{ color: "var(--run)" }}></span></div>
            <div className="grp">FileFreak<span className="dot" style={{ color: "var(--primary)" }}></span></div>
            <div className="grp">Knitted<span className="dot" style={{ color: "var(--primary)" }}></span></div>
            <div className="grp">Notch.fm<span className="dot" style={{ color: "var(--fail)" }}></span></div>
            <div className="grp">EZPipeline<span className="dot" style={{ color: "var(--primary)" }}></span></div>
            <div className="grow"></div>
            <span className="nav"><Svg><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" /><circle cx="12" cy="12" r="3" /></Svg>Settings</span>
            <span className="nav"><Svg><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" /></Svg>Admin</span>
            <div className="me" style={{ marginTop: "6px" }}><span className="avatar">SB</span><span className="who"><b>Sean Brill</b><span>Admin</span></span></div>
          </aside>
          <div style={{ minWidth: "0", display: "flex", flexDirection: "column" }}>
            <div className="top"><div className="crumbs">Dashboard <Chev /> 4 Seasons Wharton release <Chev /> <b>#7</b></div></div>
            <div className="mm" style={{ gap: "14px", flex: "1", minHeight: "0" }}>
              <div className="rb">
                <div className="rb-h">
                  <span className="sp-run" style={{ width: "18px", height: "18px" }}></span>
                  <div className="grow">
                    <div className="row" style={{ gap: "8px" }}><b className="rb-t">4 Seasons Wharton release</b><span className="mono faint" style={{ fontSize: "12.5px" }}>#7</span><span className="badge env">PROD</span><span className="faint" style={{ fontSize: "12.5px" }}>4SeasonsWharton</span></div>
                    <div className="rb-s"><span style={{ color: "var(--run)" }}>Running · step 4 of 6, Build</span><span className="faint">·</span><span className="chip" style={{ gap: "5px", height: "21px" }}><Branch />main</span><span className="mono">d2d4fdf</span><span className="faint" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>Pipeline: clone the now-private repository over SSH</span></div>
                  </div>
                  <div className="rb-clock"><div><b>11s</b> <span className="mono">/ ~22s</span></div>started 18:26</div>
                  <span className="btn btn-danger btn-sm"><svg className="ic ic-sm" viewBox="0 0 24 24"><rect width="14" height="14" x="5" y="5" rx="2" /></svg>Abort</span>
                </div>
                <div className="rb-tiles">
                  <div className="rt ok"><Ok /><span className="rt-n">01</span><b>Preflight</b><span className="rt-tm">0.6s</span><i className="rt-bar"></i></div>
                  <div className="rt ok"><Ok /><span className="rt-n">02</span><b>Fetch photos</b><span className="rt-tm">1.8s</span><i className="rt-bar"></i></div>
                  <div className="rt ok"><Ok /><span className="rt-n">03</span><b>Install</b><span className="rt-tm">3.9s</span><i className="rt-bar"></i></div>
                  <div className="rt on"><span className="sp-run"></span><span className="rt-n">04</span><b>Build</b><span className="rt-tm"><span style={{ color: "var(--run)" }}>4.7s</span> <span className="faint">/ ~6s</span></span><i className="rt-bar"><i style={{ width: "70%" }}></i></i></div>
                  <div className="rt"><span className="o"></span><span className="rt-n">05</span><b>Deploy to FileFreak Sites</b><span className="rt-tm faint">~3s</span><i className="rt-bar"></i></div>
                  <div className="rt"><span className="o"></span><span className="rt-n">06</span><b>Verify</b><span className="rt-tm faint">~2s</span><i className="rt-bar"></i></div>
                </div>
              </div>
              <div className="log" style={{ flex: "1" }}>
                <div className="ln dim"><span className="no">1</span>Loading env file: /app/apps/server/data/.env.global</div>
                <div className="ln"><span className="no">2</span>🔑 git in this run reads with "4SeasonsWharton-deploy-key", stored on 4SeasonsWharton</div>
                <div className="ln hd"><span className="no">3</span>Step: Preflight</div>
                <div className="ln cmd"><span className="no">4</span>$ filefreak --version</div>
                <div className="ln"><span className="no">5</span>filefreak 0.34.0</div>
                <div className="ln ok"><span className="no">6</span>✓ Preflight  0.6s</div>
                <div className="ln hd"><span className="no">7</span>Step: Fetch photos</div>
                <div className="ln ok"><span className="no">8</span>✓ Fetch photos  1.8s</div>
                <div className="ln hd"><span className="no">9</span>Step: Install</div>
                <div className="ln cmd"><span className="no">10</span>$ npm ci</div>
                <div className="ln"><span className="no">11</span>added 312 packages in 3s</div>
                <div className="ln ok"><span className="no">12</span>✓ Install  3.9s</div>
                <div className="ln hd"><span className="no">13</span>Step: Build</div>
                <div className="ln cmd"><span className="no">14</span>$ npm run build</div>
                <div className="ln"><span className="no">15</span>✓ 214 modules transformed.</div>
                <div className="ln"><span className="no">16</span><span className="cur"></span></div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</section>
<section className="where"><div className="wrap">
  <div className="eyebrow">Runs where you do</div>
  <div className="tiles">
    <div className="tile-os"><b><svg className="ic" viewBox="0 0 24 24"><rect width="20" height="14" x="2" y="3" rx="2" /><path d="M8 21h8M12 17v4" /></svg>macOS</b><span>Desktop app</span></div>
    <div className="tile-os"><b><span className="win4"><i></i><i></i><i></i><i></i></span>Windows</b><span>Desktop app</span></div>
    <div className="tile-os"><b><svg className="ic" viewBox="0 0 24 24"><polyline points="4 17 10 11 4 5" /><line x1="12" x2="20" y1="19" y2="19" /></svg>Linux</b><span>AppImage</span></div>
    <div className="tile-os"><b><svg className="ic" viewBox="0 0 24 24"><path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z" /><path d="M12 22V12M3.29 7 12 12l8.71-5M7.5 4.27l9 5.15" /></svg>Docker</b><span>Server</span></div>
    <div className="tile-os"><b style={{ color: "#FF9900" }}>AWS</b><span>Self-host wizard</span></div>
    <div className="tile-os"><b style={{ color: "#3B9CFF" }}>Azure</b><span>Wizard, coming</span></div>
    <div className="tile-os"><b style={{ color: "#6EA8FE" }}>Google Cloud</b><span>Wizard, coming</span></div>
  </div>
</div></section>
<section className="sec" id="features"><div className="wrap">
  <div className="sh">
    <div><span className="kick"><span className="n">01</span>Live logs</span><h2 className="h2">Watch every step happen,<br />line by line.</h2></div>
    <p className="p">Each line a step prints reaches your browser as it is printed. Every step has its own clock and knows how long it usually takes, and a failure tells you the step, the line and the exit code instead of "something went wrong".</p>
  </div>
  <div className="vig" aria-hidden="true">
    <div className="lv-top" style={{ position: "relative", flexDirection: "column", alignItems: "stretch", gap: "12px" }}>
      <div className="row" style={{ gap: "12px" }}><h4>4 Seasons Wharton release</h4><span className="mono faint">#6</span><span className="badge env">PROD</span><span className="badge fail"><span className="dot"></span>Failed at step 6 of 6</span><span className="faint" style={{ marginLeft: "auto", fontSize: "13px" }}>Started by Sean Brill · 14s</span></div>
      <div className="row" style={{ gap: "10px", fontSize: "13.5px" }}><span className="chip" style={{ height: "22px", gap: "5px" }}><Branch />main@81edb60</span><span className="muted">Smaller photos on phones: FileFreak's 2048 copy, and a 2x cap on phones</span><span className="faint" style={{ fontSize: "12.5px" }}>· Sean Brill</span></div>
    </div>
    <div className="lv-grid" style={{ position: "relative" }}>
      <div className="fc">
        <div className="eyebrow" style={{ marginBottom: "2px" }}>Steps</div>
        <div className="fc-st">
          <div className="ap-step"><Ok />Preflight<span className="t">0.6s</span></div>
          <div className="ap-step"><Ok />Fetch photos<span className="t">1.8s</span></div>
          <div className="ap-step"><Ok />Install<span className="t">3.9s</span></div>
          <div className="ap-step"><Ok />Build<span className="t">3.1s</span></div>
          <div className="ap-step"><Ok />Deploy to FileFreak Sites<span className="t">2.8s</span></div>
          <div className="ap-step fl"><svg className="ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /><path d="m15 9-6 6M9 9l6 6" /></svg>Verify<span className="t">1.8s</span></div>
        </div>
        <div className="fc-card">
          <div className="fc-h"><span className="icon-tile fail"><svg className="ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /><path d="m15 9-6 6M9 9l6 6" /></svg></span><div><h5>Verify failed with exit code 22</h5><p>Step 6 of 6 · ran for 1.8s · steps 1 to 5 passed, including Deploy to FileFreak Sites</p></div></div>
          <div className="fc-f"><span><i>exit</i>22</span><span><i>shell</i>bash</span><span><i>command</i>curl -fsS "$SITE_URL" -o /dev/null</span></div>
          <div className="row" style={{ gap: "8px" }}><span className="btn btn-primary btn-sm"><svg className="ic ic-sm" viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /></svg>Re-run from Verify</span><span className="btn btn-secondary btn-sm">Re-run all</span><span className="fc-j">Show the error ↓</span></div>
        </div>
      </div>
      <div className="log lv-log">
        <div className="ln hd"><span className="no">40</span>Step: Deploy to FileFreak Sites</div>
        <div className="ln cmd"><span className="no">41</span>$ filefreak sites deploy dist --site 4seasonswharton</div>
        <div className="ln"><span className="no">42</span>Uploading 58 files (12.4 MB)</div>
        <div className="ln"><span className="no">43</span>Deployed 4seasonswharton</div>
        <div className="ln ok"><span className="no">44</span>✓ Deploy to FileFreak Sites  2.8s</div>
        <div className="ln hd"><span className="no">45</span>Step: Verify</div>
        <div className="ln cmd"><span className="no">46</span>$ curl -fsS "$SITE_URL" -o /dev/null</div>
        <div className="ln dim"><span className="no">47</span>  % Total    % Received   Time    Current</div>
        <div className="ln dim"><span className="no">48</span>  0     0    0     0    0:00:01      0</div>
        <div className="ln err"><span className="no">49</span>curl: (22) The requested URL returned error: 503</div>
        <div className="ln err"><span className="no">50</span>✗ Verify failed after 1.8s (exit code 22)</div>
        <div className="ln dim"><span className="no">51</span>Run #6 failed at step 6 of 6 after 14s.</div>
      </div>
    </div>
  </div>
  <div className="f3">
    <div className="row" style={{ alignItems: "flex-start", gap: "14px" }}><span className="icon-tile ok"><svg className="ic" viewBox="0 0 24 24"><line x1="6" x2="6" y1="3" y2="15" /><circle cx="18" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M18 9a9 9 0 0 1-9 9" /></svg></span><div><b style={{ fontSize: "16px", fontWeight: "600" }}>Every run shows its commit, from the moment it's pushed</b><p className="muted" style={{ fontSize: "15px", lineHeight: "1.55", marginTop: "4px" }}>Subject, author and diffstat, before the run even starts.</p></div></div>
    <div className="row" style={{ alignItems: "flex-start", gap: "14px" }}><span className="icon-tile ok"><svg className="ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></svg></span><div><b style={{ fontSize: "16px", fontWeight: "600" }}>Every step timed, against its usual</b><p className="muted" style={{ fontSize: "15px", lineHeight: "1.55", marginTop: "4px" }}>A running step shows how long it took in its last successful runs, and so does the whole run.</p></div></div>
    <div className="row" style={{ alignItems: "flex-start", gap: "14px" }}><span className="icon-tile ok"><svg className="ic" viewBox="0 0 24 24"><polyline points="4 17 10 11 4 5" /><line x1="12" x2="20" y1="19" y2="19" /></svg></span><div><b style={{ fontSize: "16px", fontWeight: "600" }}>Failures point at the line</b><p className="muted" style={{ fontSize: "15px", lineHeight: "1.55", marginTop: "4px" }}>The step, the exit code and the command, and one click to its error in the log.</p></div></div>
  </div>
</div></section>
<section className="sec"><div className="wrap split">
  <div>
    <span className="kick"><span className="n">02</span>Groups</span>
    <h2 className="h2b">A group holds what its pipelines share.</h2>
    <p className="p" style={{ marginTop: "18px" }}>Groups are folders for pipelines, and they nest. Set environment variables, files, git watches and credentials once on the group, and every pipeline in it uses them.</p>
    <ul className="ticks">
      <li><Tick /><span><b>Generate a deploy key in the app.</b> An ed25519 key: add its public half to GitHub, keep the private half on your server.</span></li>
      <li><Tick /><span><b>Test it.</b> One click says whether the key can read and whether it can push.</span></li>
      <li><Tick /><span><b>Auto deploy.</b> Watch a branch and run a pipeline on every new commit.</span></li>
    </ul>
  </div>
  <div className="vig" aria-hidden="true">
    <div style={{ position: "relative", padding: "18px 20px 0", display: "flex", alignItems: "center", gap: "10px" }}><svg className="ic faint" viewBox="0 0 24 24"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" /></svg><b style={{ fontSize: "15px" }}>FileFreak</b><span className="faint" style={{ fontSize: "12.5px" }}>4 pipelines</span></div>
    <div className="tabs kv-tabs" style={{ position: "relative", marginTop: "8px" }}><span className="tab">Pipelines</span><span className="tab">Environment</span><span className="tab">Resources</span><span className="tab">Auto deploy</span><span className="tab on">Credentials</span></div>
    <div className="kc" style={{ position: "relative" }}>
      <div className="card" style={{ padding: "18px" }}>
        <div className="keyrow"><span className="icon-tile ok"><svg className="ic" viewBox="0 0 24 24"><path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z" /><circle cx="16.5" cy="7.5" r=".5" /></svg></span>
          <div className="grow"><h5>FileFreak.io EZPipeline GitHub SSH Key</h5><div className="row" style={{ marginTop: "6px" }}><span className="badge">SSH key · ed25519</span><span className="badge ok"><span className="dot"></span>Can read</span></div></div>
          <span className="btn btn-secondary btn-sm">Test</span></div>
        <div className="pk"><span>ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIM2t…kasobGoHG8t8e35uc6pLs ezpipeline: FileFreak.io EZPipeline GitHub SSH Key</span><svg className="ic ic-sm" viewBox="0 0 24 24" style={{ marginLeft: "auto" }}><rect width="14" height="14" x="8" y="8" rx="2" /><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" /></svg></div>
        <div className="tst"><div className="y"><svg className="ic ic-sm" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5" /></svg>Can read</div><div className="n"><svg className="ic ic-sm" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12" /></svg>Cannot push</div></div>
        <p className="faint" style={{ fontSize: "12.5px", marginTop: "10px" }}>Can read — all a clone and a watch need. It cannot push.</p>
        <div className="swrow"><span className="switch on"></span><span><b style={{ fontWeight: "500" }}>Use for reading</b> <span className="faint">· pipelines in FileFreak clone with this key</span></span></div>
      </div>
    </div>
  </div>
</div></section>
<section className="sec"><div className="wrap bento">
  <div className="bt">
    <span className="kick"><span className="n">03</span>Gates</span>
    <h3>A run stops where a person should decide.</h3>
    <p>Approve it, type a phrase, pick an option, or prove it is you with an authenticator code or a passkey. A switch then runs the path the answer chose.</p>
    <div className="stage"><div className="panel ap">
      <div className="ap-step"><Ok />Snapshot the database<span className="t">48s</span></div>
      <div className="ap-step"><span className="gk key"><Phone /></span>Verify it&rsquo;s you<span className="t">authenticator code · checked</span></div>
      <div className="ap-step"><span className="gk warn"><TextCursor /></span>Type <span className="pv">reset staging</span><span className="t">typed</span></div>
      <div className="gate">
        <h5><span className="gk warn"><ListChecks /></span>This cannot be undone. Go on?<span className="badge warn" style={{ marginLeft: "auto" }}>Waiting · 2m</span></h5>
        <div className="row" style={{ gap: "8px", paddingLeft: "30px" }}><span className="btn btn-primary btn-sm">Drop and rebuild</span><span className="btn btn-secondary btn-sm">Drop only</span><span className="btn btn-ghost btn-sm" style={{ color: "var(--fail)" }}>Stop the run</span></div>
      </div>
      <div className="ap-step" style={{ color: "var(--text-3)" }}><span className="gk run"><Split /></span>Which way<span className="t">runs the path you pick</span></div>
    </div></div>
  </div>
  <div className="bt">
    <span className="kick"><span className="n">04</span>Versions</span>
    <h3>Roll back in one click.</h3>
    <p>Every successful build is archived as a version, with its commit. Rolling back unzips that build and runs the deploy again. The last ten are kept.</p>
    <div className="stage"><div className="panel">
      <div className="vh"><b>FileFreak deploy (prod)</b><span className="faint mono" style={{ fontSize: "11.5px" }}>Versions · 10 kept</span></div>
      <div className="vr" style={{ height: "62px" }}><span className="v">#135</span><div className="grow"><div style={{ color: "var(--text)", fontWeight: "500", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>feat(app): a game controller works the desktop client and the app, behind gamepad, and CLI 0.34.0</div><div className="d" style={{ marginTop: "2px" }}>main@5ad62f7 · Sean Brill · 9m 18s</div></div><span className="badge ok"><span className="dot"></span>Live</span></div>
      <div className="vr hi" style={{ height: "62px" }}><span className="v">#134</span><div className="grow"><div style={{ color: "var(--text)", fontWeight: "500", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>feat(v1): kinds on files.list, SDK 0.20.0, and the pages for what was opened today</div><div className="d" style={{ marginTop: "2px" }}>main@9129f9b · Sean Brill · 12m 22s</div></div><span className="btn btn-secondary btn-sm"><svg className="ic ic-sm" viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /></svg>Roll back</span></div>
      <div className="vr" style={{ height: "44px", color: "var(--text-3)", fontSize: "12.5px", justifyContent: "center" }}>8 older versions</div>
    </div></div>
  </div>
</div></section>
<section className="sec"><div className="wrap split flip">
  <div className="vig" aria-hidden="true">
    <div className="sf">
      <div className="sf-h"><ShieldCheck /><b>Safety</b><span>Who may start it, and what they are asked first.</span></div>
      <div className="sf-c"><span className="rad"><i></i></span><div><b>Only a person, from the Run button</b><span className="sub">Everything else is refused, by the server:</span><div className="sf-x"><span>API tokens</span><span>Agents over MCP</span><span>The assistant</span><span>Auto deploy</span><span>Schedules</span></div></div></div>
      <div className="sf-r"><span className="gk key"><Phone /></span><div><b>An authenticator code</b><span className="sub">From the app of the person running it</span></div><span className="switch on"></span></div>
      <div className="sf-r"><span className="gk key"><Fingerprint /></span><div><b>A passkey</b><span className="sub">Touch ID, Face ID or a security key</span></div><span className="switch"></span></div>
      <div className="sf-r"><span className="gk"><Help /></span><div><b>Ask &ldquo;are you sure?&rdquo;</b><span className="sub">A yes before each run, saying what it is about to do</span></div><span className="switch on"></span></div>
      <div className="sf-d"><b>Run Reset staging</b><span>Drops the staging database and builds it again from last night&rsquo;s snapshot.</span><div className="sf-code"><span className="gk key"><Phone /></span>Your authenticator code<span className="cells"><i>4</i><i>1</i><i>9</i><i></i><i></i><i></i></span></div></div>
    </div>
  </div>
  <div>
    <span className="kick"><span className="n">05</span>Safety</span>
    <h2 className="h2b">Some pipelines only a person should start.</h2>
    <p className="p" style={{ marginTop: "18px" }}>Say so in the pipeline&rsquo;s settings, and the server refuses API tokens, agents, the assistant, auto deploys and schedules. Ask for an authenticator code, a passkey or a typed phrase before it starts, and say in your own words what it is about to do.</p>
    <ul className="ticks">
      <li><Tick /><span><b>Checks count for one run.</b> Two minutes, this person, this pipeline. Retry and Roll back ask again.</span></li>
      <li><Tick /><span><b>Passkeys and Touch ID.</b> The desktop app on a Mac checks your fingerprint.</span></li>
    </ul>
  </div>
</div></section>
<section className="sec"><div className="wrap split">
  <div>
    <span className="kick"><span className="n">06</span>Permissions</span>
    <h2 className="h2b">Seven permissions, per pipeline or group.</h2>
    <p className="p" style={{ marginTop: "18px" }}>Being allowed to run a deploy and being allowed to rewrite it are different things. Give each person exactly what they need, on one pipeline or a whole group.</p>
    <ul className="ticks">
      <li><Tick /><span><b>Honest labels.</b> Edit YAML and Use terminal say what they really grant: a shell on the host.</span></li>
      <li><Tick /><span><b>Admins and members.</b> The first user is the primary admin and can't be locked out.</span></li>
      <li><Tick /><span><b>A second step at sign-in:</b> a passkey, an authenticator app, Touch ID in the Mac app, or an email code.</span></li>
    </ul>
  </div>
  <div className="vig" aria-hidden="true">
    <div className="pm-h" style={{ position: "relative" }}><span className="avatar" style={{ background: "linear-gradient(135deg,#c4b5fd,#8b5cf6)", color: "#1e1b4b" }}>JK</span><div className="who grow"><b>Jordan K.</b><span>Member · on FileFreak deploy (prod)</span></div><span className="badge">4 of 7 on</span></div>
    <div style={{ position: "relative" }}>
      <div className="pr"><div className="l"><b>View</b><span>See the pipeline, its runs and status</span></div><span className="switch on"></span></div>
      <div className="pr"><div className="l"><b>Run</b><span>Start a run</span></div><span className="switch on"></span></div>
      <div className="pr"><div className="l"><b>Edit YAML</b><span className="w">Shell access on the host: steps run what this says</span></div><span className="switch"></span></div>
      <div className="pr"><div className="l"><b>Edit environment</b><span>Read and change .env values</span></div><span className="switch"></span></div>
      <div className="pr"><div className="l"><b>View resources</b><span>Files copied into the workspace</span></div><span className="switch on"></span></div>
      <div className="pr"><div className="l"><b>Use AI assistant</b><span>Ask about and change this pipeline</span></div><span className="switch on"></span></div>
      <div className="pr"><div className="l"><b>Use terminal</b><span className="w">An interactive shell on the host</span></div><span className="switch"></span></div>
    </div>
  </div>
</div></section>
<section className="sec"><div className="wrap bento">
  <div className="bt">
    <span className="kick"><span className="n">07</span>AI assistant</span>
    <h3>An assistant with a short, written-down reach.</h3>
    <p>Ask why a run failed, have it fix a YAML file, or have it offer a run for you to start. It acts through twelve defined tools, reads variable names but never their values, and has no shell.</p>
    <div className="stage"><div className="panel chat">
      <div className="bub-u">Why did 4 Seasons Wharton release #6 fail?</div>
      <div className="row" style={{ gap: "6px" }}><span className="tool"><svg className="ic ic-sm" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5" /></svg>get_build_history</span><span className="tool"><svg className="ic ic-sm" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5" /></svg>read_yaml_config</span></div>
      <div className="bub-a"><span className="av"><svg className="ic ic-sm" viewBox="0 0 24 24"><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" /></svg></span><span>Verify got a 503 one second after the deploy finished. The site was still starting. I can add <span className="mono">sleep 10</span> before the check in Verify. Change the YAML?</span></div>
      <div className="nos"><span>no shell</span><span>no env values</span><span>runs only when you press Run it</span><span>can't delete</span></div>
    </div></div>
  </div>
  <div className="bt">
    <span className="kick"><span className="n">08</span>Plugins</span>
    <h3>Official CLIs, one click to install.</h3>
    <p>Install a plugin and every pipeline can call it. The FileFreak CLI copies files, deploys static sites and keeps folders in step.</p>
    <div className="stage"><div className="panel">
      <div className="pl"><span className="lg ff">FF</span><div className="grow"><b>FileFreak CLI</b><div className="d">Hosting · v0.34.0 · uses FILEFREAK_KEY</div></div><span className="badge ok r"><span className="dot"></span>Installed</span></div>
      <div className="pl"><span className="lg" style={{ color: "#FF9900" }}>AWS</span><div className="grow"><b>AWS CLI</b><div className="d">Cloud · needed for the AWS wizard</div></div><span className="btn btn-secondary btn-sm r">Install</span></div>
      <div className="pl"><span className="lg" style={{ color: "#6EA8FE" }}>GC</span><div className="grow"><b>Google Cloud CLI</b><div className="d">Cloud</div></div><span className="btn btn-secondary btn-sm r">Install</span></div>
      <div className="pl"><span className="lg">tf</span><div className="grow"><b>Terraform</b><div className="d">Infrastructure</div></div><span className="btn btn-secondary btn-sm r">Install</span></div>
      <div className="inc"><span className="eyebrow">Included</span><span className="chip">Git</span><span className="chip">Docker</span><span className="chip">Node.js</span><span className="chip">Python 3</span><span className="chip">curl</span><span className="chip">OpenSSL</span><span className="chip">SSH</span></div>
    </div></div>
  </div>
</div></section>
<section className="sec"><div className="wrap bento">
  <div className="bt">
    <span className="kick"><span className="n">09</span>Agents</span>
    <h3>Let an agent run your pipelines, within limits.</h3>
    <p>Connect Claude Code or any MCP client with an API token. It finds pipelines, starts runs and reads why one failed, with what you granted the token and never more than you may.</p>
    <div className="stage"><div className="panel term2">
      <div><span className="g">$</span> claude mcp add --transport http ezpipeline \</div>
      <div>    https://ci.example.com/api/mcp \</div>
      <div>    --header "Authorization: Bearer &lt;token&gt;"</div>
      <div className="row" style={{ marginTop: "12px" }}><span className="tool"><svg className="ic ic-sm" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5" /></svg>list_runs</span><span className="tool"><svg className="ic ic-sm" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5" /></svg>get_run_log</span></div>
      <div className="say">&ldquo;Verify got a 503: the site was still starting.&rdquo;</div>
      <div className="row"><span className="tool no"><svg className="ic ic-sm" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12" /></svg>run_pipeline · Reset staging</span></div>
      <div className="why">An agent cannot start Reset staging: only a person can, from its Run button.</div>
    </div></div>
  </div>
  <div className="bt">
    <span className="kick"><span className="n">10</span>Your phone</span>
    <h3>Approve from your pocket.</h3>
    <p>Scan a code in Settings to sign your phone in. It tells you when a run waits for you, fails or finishes, and Approve works right from the notification.</p>
    <div className="stage" style={{ justifyContent: "center" }}><div className="ph">
      <div className="ph-t">18:31</div>
      <div className="nt"><div className="nt-a"><Mark size={16} /><span>EZPipeline</span><span className="faint">now</span></div><b>4 Seasons Wharton release #7 is waiting for you</b><span>Approve before Deploy to production. Started by you.</span><div className="nt-b"><span>Approve</span><span>Open</span></div></div>
      <div className="nt dim"><div className="nt-a"><Mark size={16} /><span>EZPipeline</span><span className="faint">4m</span></div><b>Notch.fm deploy #31 failed</b></div>
    </div></div>
  </div>
</div></section>
<section className="sec"><div className="wrap bento">
  <div className="bt">
    <span className="kick"><span className="n">11</span>Export &amp; import</span>
    <h3>Move an instance, a group or one pipeline.</h3>
    <p>Export to a single file, then import it on another machine and choose what comes with it.</p>
    <div className="stage"><div className="panel ex">
      <div className="row between"><span className="seg"><span>Instance</span><span className="on">Group</span><span>Pipeline</span></span><span className="mono faint">FileFreak</span></div>
      <div className="exl">
        <div><span className="check on"><svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5" /></svg></span>Pipelines and their YAML<span className="c">4</span></div>
        <div><span className="check on"><svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5" /></svg></span>Environment<span className="c">12 variables</span></div>
        <div><span className="check on"><svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5" /></svg></span>Resources<span className="c">3 files</span></div>
        <div><span className="check on"><svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5" /></svg></span>Auto deploy watches<span className="c">2</span></div>
        <div><span className="check"></span>Versions<span className="c">412 MB</span></div>
      </div>
      <div className="file"><svg className="ic ic-sm" viewBox="0 0 24 24"><path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z" /><path d="M12 22V12M3.29 7 12 12l8.71-5M7.5 4.27l9 5.15" /></svg>FileFreak-2026-11-15.ezpipeline.zip · 2.4 MB</div>
    </div></div>
  </div>
  <div className="bt">
    <span className="kick"><span className="n">12</span>Your own cloud</span>
    <h3>Deploy to your own AWS account.</h3>
    <p>The self-host wizard sizes the server, says what it will cost each month, and lists everything it will create before it creates anything. Azure and Google Cloud come next, in the same wizard.</p>
    <div className="stage"><div className="panel wz">
      <div className="wzs"><span className="s"><i>1</i>Cloud</span><span className="ln2"></span><span className="s"><i>2</i>Connect</span><span className="ln2"></span><span className="s on"><i>3</i>Size and cost</span><span className="ln2"></span><span className="s"><i>4</i>Review</span></div>
      <div className="clouds">
        <div className="cl on"><b style={{ color: "#FF9900" }}>AWS</b><span>ECS Fargate + EFS</span></div>
        <div className="cl"><b style={{ color: "#3B9CFF" }}>Azure</b><span>Coming next</span></div>
        <div className="cl"><b style={{ color: "#6EA8FE" }}>Google Cloud</b><span>Coming next</span></div>
      </div>
      <div className="wzf"><svg className="ic ic-sm" viewBox="0 0 24 24"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" /></svg>An estimate per month and a budget alert. Nothing is created until you deploy, after Review.</div>
    </div></div>
  </div>
</div></section>
<section className="sec"><div className="wrap">
  <div className="sh" style={{ marginBottom: "0" }}>
    <div><span className="kick">How it works</span><h2 className="h2">From install to first run<br />in three steps.</h2></div>
    <p className="p">No runners to register and no YAML dialect to learn. A pipeline is a list of named shell commands, run in order, in the pipeline's workspace.</p>
  </div>
  <div className="how">
    <div className="hs">
      <div className="hst"><span className="num">1</span><div><h3>Install it</h3><p>Download the desktop app, or start the server with Docker: <code>node scripts/docker.mjs</code>. Open it and create the first admin.</p></div></div>
      <div className="hst"><span className="num">2</span><div><h3>Write a pipeline</h3><p>In YAML or in the visual editor: one step per shell command, substeps inside a step, and a gate where a person should decide. Put shared settings on the group.</p></div></div>
      <div className="hst"><span className="num">3</span><div><h3>Run it and watch</h3><p>Choose Run, or let a schedule or a new commit start it. The log streams live, and a successful build becomes a version you can roll back to.</p></div></div>
    </div>
    <div className="code">
      <div className="code-h"><span className="tl"><i></i><i></i><i></i></span><span style={{ marginLeft: "8px" }}>4SeasonsWharton / 4 Seasons Wharton release / <b style={{ color: "var(--text)", fontWeight: "500" }}>pipeline.yaml</b></span></div>
      <pre><div className="l"><span className="n">1</span><span><span className="k">appName</span><span className="d">:</span> 4 Seasons Wharton release</span></div><div className="l"><span className="n">2</span><span><span className="k">version</span><span className="d">:</span> 1.0.8</span></div><div className="l"><span className="n">3</span><span><span className="k">environment</span><span className="d">:</span> prod</span></div><div className="l"><span className="n">4</span><span><span className="k">description</span><span className="d">:</span> Build the site and deploy it to FileFreak Sites.</span></div><div className="l"><span className="n">5</span><span><span className="k">steps</span><span className="d">:</span></span></div><div className="l"><span className="n">6</span><span>  <span className="d">-</span> <span className="k">name</span><span className="d">:</span> Preflight</span></div><div className="l"><span className="n">7</span><span>    <span className="k">run</span><span className="d">:</span> filefreak --version</span></div><div className="l"><span className="n">8</span><span>  <span className="d">-</span> <span className="k">name</span><span className="d">:</span> Install</span></div><div className="l"><span className="n">9</span><span>    <span className="k">run</span><span className="d">:</span> npm ci</span></div><div className="l"><span className="n">10</span><span>  <span className="d">-</span> <span className="k">name</span><span className="d">:</span> Build</span></div><div className="l"><span className="n">11</span><span>    <span className="k">run</span><span className="d">:</span> npm run build</span></div><div className="l hl"><span className="n">12</span><span>  <span className="d">-</span> <span className="k">name</span><span className="d">:</span> Promote to production</span></div><div className="l hl"><span className="n">13</span><span>    <span className="k">type</span><span className="d">:</span> <span className="y">approval</span>        <span className="c"># the run waits here for a person</span></span></div><div className="l"><span className="n">14</span><span>  <span className="d">-</span> <span className="k">name</span><span className="d">:</span> Deploy to FileFreak Sites</span></div><div className="l"><span className="n">15</span><span>    <span className="k">run</span><span className="d">:</span> filefreak sites deploy dist --site 4seasonswharton</span></div></pre>
    </div>
  </div>
</div></section>
<section className="sec"><div className="wrap">
  <div className="warnc">
    <span className="icon-tile warn"><svg className="ic ic-lg" viewBox="0 0 24 24"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" /><path d="M12 9v4M12 17h.01" /></svg></span>
    <div>
      <span className="eyebrow">Read this before you deploy</span>
      <h3>Steps run on the host, with no isolation.</h3>
      <p>There is no container per step and no remote runner. Steps run as the EZPipeline user, on the machine hosting it. <b>Anyone who can edit a pipeline's YAML can run code on that machine.</b> Put it somewhere you would be willing to give those people a shell, and set a JWT secret before anyone else signs in.</p>
      <div className="cmd"><span className="pr">$</span>JWT_SECRET=$(openssl rand -hex 32)</div>
    </div>
    <Link className="btn btn-secondary" style={{ alignSelf: "center" }} href="/docs/deployment/">Deployment guide<svg className="ic ic-sm" viewBox="0 0 24 24"><path d="M5 12h14M12 5l7 7-7 7" /></svg></Link>
  </div>
</div></section>
<section className="sec"><div className="wrap os">
  <div>
    <span className="kick">Open source</span>
    <h2 className="h2">Free, open source,<br />Apache 2.0.</h2>
    <p className="p" style={{ marginTop: "20px", maxWidth: "520px" }}>No account, no seats, no paid tier. Read every line, run it wherever you like and change what you need. The docs say plainly what is built and what is not.</p>
    <div className="osb"><a className="btn btn-secondary btn-lg" href={GITHUB}><Github />Star on GitHub</a><Link className="btn btn-ghost btn-lg" href="/docs/development/">How to contribute<svg className="ic ic-sm" viewBox="0 0 24 24"><path d="M5 12h14M12 5l7 7-7 7" /></svg></Link></div>
  </div>
  <div className="repo">
    <div className="repo-h"><Github /><span className="muted">seanbrill /</span><b>EZPIPELINE</b><span className="badge" style={{ marginLeft: "6px" }}>Public</span></div>
    <div className="repo-m"><span><svg className="ic ic-sm" viewBox="0 0 24 24"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" /></svg>Apache-2.0</span><span><Branch />main</span><span>TypeScript · React · Express · SQLite</span></div>
    <div className="cm"><span className="h">f0b9f1a</span><span className="m"><b>feat:</b> gates, safer pipelines, passkeys, and what self-hosting costs (2.2.0)</span></div>
    <div className="cm"><span className="h">cfc8de9</span><span className="m"><b>feat:</b> where it runs, your connections, and your phone (2.1.0)</span></div>
    <div className="cm"><span className="h">16676b2</span><span className="m"><b>feat:</b> tokens choose what they may do, agents reach the whole API (2.0.5)</span></div>
    <div className="cm"><span className="h">0058f77</span><span className="m"><b>feat:</b> a Dashboard, a group tree, stars, agents over MCP, storage cleanup (2.0.4)</span></div>
  </div>
</div></section>
<section className="final">
  <div className="hero-grid"></div><div className="fglow"></div>
  <div className="wrap" style={{ position: "relative" }}>
    <Mark size={72} className="fmark" style={{ margin: "0 auto 32px", display: "block", filter: "drop-shadow(0 12px 32px rgba(16,185,129,.45))" }} />
    <h2><span className="gw">Your pipelines,</span><br /><span className="ge">on your machine.</span></h2>
    <p>Download the app and run your first pipeline in a few minutes. It's free, and it stays that way.</p>
    <div className="cta">{/* LIVE */}<DownloadButton /><Link className="btn btn-secondary btn-xl" href="/download/">All downloads</Link></div>
    <div className="dock"><span className="pr">$</span>git clone https://github.com/seanbrill/EZPIPELINE &amp;&amp; cd EZPIPELINE &amp;&amp; node scripts/docker.mjs<CopyButton className="cp" text="git clone https://github.com/seanbrill/EZPIPELINE && cd EZPIPELINE && node scripts/docker.mjs" /></div>
  </div>
</section>
    </>
  );
}
