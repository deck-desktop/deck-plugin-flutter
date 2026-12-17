// Flutter on Deck's phone app (the `Mobile` export), drawn with Deck's phone kit: the project's Flutter apps, each run
// on a device the PC can see with two taps, and the runs Deck holds, each with its state and the last of its log, to hot
// reload, restart or stop. The runs live in the PC's copy of this plugin (store.ts), so the phone reads what that copy
// publishes for the MCP tools (plugin-flutter-runs, its last 200 lines) every 1.5 s, and asks it to act through the
// kit's command, which arrives there as the MCP tools' commands do. A `flutter run` typed in a terminal is the
// terminal's: not here.
import { useEffect, useRef, useState } from "react";
import { Loader2, Play, RotateCw, Smartphone, Square, Zap } from "lucide-react";
import { configRead, exec } from "../../shim/bridge.js";
import { Button, Group, Row, Stack, command, toast, useNav } from "../../shim/mobile.js";
import { appLabel, parseDevices, type Device } from "../detect.js";
import { scanApps } from "../apps.js";
import { sdkFor } from "../sdk.js";
import { deviceIcon } from "../DevicePicker.js";

interface Line { ts: number; kind: string; logger: string; text: string }
interface PubRun { id: string; cwd: string; deviceId: string; deviceName: string; status: string; appId: string; log: Line[] }

const POLL_MS = 1500;
const mono = { fontFamily: '"Cascadia Mono", ui-monospace, Consolas, monospace' };
const errOf = (e: unknown) => String((e as Error)?.message ?? e);
const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
const keyOf = (r: { cwd: string; deviceId: string }) => `${r.cwd.toLowerCase()}|${r.deviceId}`;
const dot = (r: PubRun) => r.status === "running" ? "rgb(var(--tone-green-400))" : r.status === "ended" ? "var(--text-muted)" : "rgb(var(--tone-amber-400))";
const stateText = (r: PubRun) => ({ starting: "Starting…", running: "Running", reloading: "Reloading…", stopping: "Stopping…", ended: "Ended" } as Record<string, string>)[r.status] ?? r.status;
const LINE: Record<string, string> = { error: "text-red-400", shout: "text-red-400", warn: "text-amber-300/90", deck: "text-emerald-400", fine: "text-text-muted", progress: "text-text-muted" };

/** The runs the PC's copy publishes, read every 1.5 s while the phone shows this. */
function useRuns() {
  const [runs, setRuns] = useState<PubRun[] | null>(null);
  const last = useRef("");
  useEffect(() => {
    const read = () => configRead("plugin-flutter-runs").then((t) => {
      if (t === last.current) return;
      last.current = t;
      setRuns(t.trim() ? (JSON.parse(t) as { runs: PubRun[] }).runs ?? [] : []);
    }).catch((e) => { console.warn("[flutter] reading the runs failed", e); setRuns((r) => r ?? []); });
    void read();
    const iv = setInterval(() => { if (!document.hidden) void read(); }, POLL_MS);
    return () => clearInterval(iv);
  }, []);
  return runs;
}

const ask = (op: string, args: Record<string, unknown>, what: string) =>
  command(op, args).catch((e: unknown) => { console.warn("[flutter]", op, "failed", e); toast(`Could not ${what}: ${errOf(e)}`, "error"); });

/** One run, followed by its app and device: a restart from the PC starts a new run in its place, which this then shows. */
function RunScreen({ first }: { first: PubRun }) {
  const runs = useRuns();
  const key = keyOf(first);
  const r = runs?.filter((x) => keyOf(x) === key).at(-1) ?? first;
  const end = useRef<HTMLDivElement>(null);
  const newest = r.log.at(-1)?.ts ?? 0;
  useEffect(() => { end.current?.scrollIntoView(); }, [newest, r.id]);
  const live = r.status !== "ended", busy = r.status === "starting" || r.status === "reloading" || r.status === "stopping";
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-5 pb-2 pt-3 text-[14px] text-text-secondary">
        <span className="size-2.5 rounded-full" style={{ background: dot(r) }} />{stateText(r)} · {r.deviceName || r.deviceId}
      </div>
      <div className="min-h-0 flex-1 overflow-auto border-y border-subtle bg-app px-4 py-2 text-[12px] leading-[1.55]" style={mono}>
        {r.log.length ? r.log.map((l, i) => <div key={i} className={"whitespace-pre-wrap break-words " + (LINE[l.kind] ?? "text-text-secondary")}>{l.logger ? <span className="text-text-muted">[{l.logger}] </span> : null}{l.text}</div>)
          : <div className="py-2 font-sans text-[14px] text-text-muted">{live ? "Waiting for output…" : "No output kept."}</div>}
        <div ref={end} />
      </div>
      <div className="flex shrink-0 gap-2 px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-2">
        {live ? <>
          <Button kind="primary" icon={<Zap size={17} />} disabled={busy || !r.appId} onClick={() => void ask("reload", { id: r.id }, "hot reload")} className="flex-1">Reload</Button>
          <Button icon={<RotateCw size={17} />} disabled={busy || !r.appId} onClick={() => void ask("restart", { id: r.id }, "restart")} className="flex-1">Restart</Button>
          <Button kind="danger" icon={r.status === "stopping" ? <Loader2 size={16} className="animate-spin" /> : <Square size={16} />} disabled={r.status === "stopping"}
            onClick={() => void ask("stop", { id: r.id }, "stop it")} className="flex-1">Stop</Button>
        </> : <Button kind="primary" icon={<Play size={17} />} onClick={() => void ask("start", { cwd: r.cwd, deviceId: r.deviceId, deviceName: r.deviceName }, "run it").then(() => toast("Starting on the PC"))} className="flex-1">Run again</Button>}
      </div>
    </div>
  );
}

/** The devices the PC's Flutter sees for an app, each one starting it there. */
function DeviceScreen({ app }: { app: string }) {
  const nav = useNav();
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    (async () => {
      const sdk = await sdkFor(app);
      const r = await exec(sdk.missing ? "flutter" : sdk.flutter, ["devices", "--machine"], app);
      setDevices(parseDevices(r.stdout));
    })().catch((e) => { setErr(errOf(e)); setDevices([]); });
  }, [app]);
  const run = (d: Device) => {
    void ask("start", { cwd: app, deviceId: d.id, deviceName: d.name }, "run it").then(() => { toast(`Starting on ${d.name}`); nav.back(); });
  };
  return (
    <div className="min-h-0 flex-1 overflow-y-auto pb-8">
      {devices === null ? <p className="mx-5 mt-4 flex items-center gap-2 text-[14px] text-text-muted"><Loader2 size={16} className="animate-spin" />Asking Flutter for its devices…</p>
        : <Group title="Run on" foot={err || "The devices the PC's Flutter can see."}>
          {!devices.length && <p className="px-4 py-3 text-[14px] text-text-muted">No devices.</p>}
          {devices.map((d) => { const Icon = deviceIcon(d.platform); return <Row key={d.id} icon={<Icon size={19} />} label={d.name} note={d.platform} chevron={false} onClick={() => run(d)} />; })}
        </Group>}
    </div>
  );
}

function Home({ cwd }: { cwd: string }) {
  const nav = useNav();
  const runs = useRuns();
  const [apps, setApps] = useState<string[] | null>(null);
  useEffect(() => { scanApps(cwd).then(setApps, (e) => { console.warn("[flutter] finding the apps failed", e); setApps([]); }); }, [cwd]);
  const here = (r: PubRun) => cwd.split("|").some((c) => r.cwd.toLowerCase().replace(/\\/g, "/").startsWith(c.toLowerCase().replace(/\\/g, "/")));
  const mine = (runs ?? []).filter(here), others = (runs ?? []).filter((r) => !here(r));
  const rows = (list: PubRun[]) => list.map((r) => (
    <Row key={r.id} icon={<span className="size-2.5 rounded-full" style={{ background: dot(r) }} />} label={base(r.cwd)} note={`${stateText(r)} · ${r.deviceName || r.deviceId}`}
      onClick={() => nav.push(<RunScreen first={r} />, base(r.cwd))} />
  ));
  return (
    <div className="min-h-0 flex-1 overflow-y-auto pb-8">
      {mine.length > 0 && <Group title="Runs">{rows(mine)}</Group>}
      {apps === null ? <p className="mx-5 mt-4 text-[14px] text-text-muted">Looking for Flutter apps…</p>
        : !apps.length ? <div className="mx-5 mt-6 flex items-start gap-3 text-[14px] leading-snug text-text-muted"><Smartphone size={19} className="mt-0.5 shrink-0" />No Flutter app in this project.</div>
        : <Group title="Apps" foot="Runs on the PC, on a device you pick.">{apps.map((a) => <Row key={a} icon={<Play size={18} />} label={appLabel(cwd, a)} onClick={() => nav.push(<DeviceScreen app={a} />, appLabel(cwd, a))} />)}</Group>}
      {others.length > 0 && <Group title="In other projects">{rows(others)}</Group>}
    </div>
  );
}

export function Mobile({ cwd = "" }: { cwd?: string }) {
  return <div className="flex h-full min-h-0 flex-col bg-app text-text-primary"><Stack root={<Home cwd={cwd} />} /></div>;
}
