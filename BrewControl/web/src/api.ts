import type { AuthStatus, PushStatus, Snapshot, BusScanResult, BusesInfo,DiscoveredItem, DiscoveredPeer, PairResult, ConfigSnapshot, DashboardConfig, LogConfig, LogSession, AppSettings, UpdateStatus, HeapDiag, NetworkStatus, ScanNetwork, ProgramConfig, ProgramAction, TimerConfig, TimerAction, ProfileConfig, ProfileLibrary, FileListing, AlarmConfig, Alert, CalibrationInfo, CalibrationMode, PinsInfo, PeripheralsInfo } from './types';
import type { TimeAxisMode } from './timeAxis';

// Central failure path for every call below. A 401 means the device is
// password-protected and this client has no valid session (or it expired) —
// announced once here as an event so no caller has to know about auth at all;
// app.tsx listens and opens the login modal.
export async function failed(r: Response): Promise<never> {
  const body = await r.text();
  if (r.status === 401) window.dispatchEvent(new Event('bc:unauthorized'));
  if (r.status === 412) throw new ConflictError('Inzwischen an anderer Stelle geändert, bitte neu laden.');
  throw new Error(`${r.status} ${body}`);
}

// A document changed since it was read. BrewServer puts a revision (`_rev`) into
// the documents it hands out and refuses to overwrite a newer one; the boards
// know no revisions, there the last write wins.
export class ConflictError extends Error {}

// Writes a document and returns it with the revision it now has. Go on working
// with the returned one: the next save of the old one would be a conflict.
export async function putDoc<T extends object>(url: string, doc: T): Promise<T> {
  const r = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(doc),
  });
  if (!r.ok) await failed(r);
  const rev = r.headers.get('ETag')?.replace(/"/g, '');
  return rev ? { ...doc, _rev: rev } : doc;
}

// `edited` as it is, on the revision of `saved`: for edits made while a save ran.
export function carryRev<T extends object>(edited: T, saved: T): T {
  const { _rev } = saved as { _rev?: string };
  return _rev ? { ...edited, _rev } : edited;
}

async function postJson(url: string, body: unknown): Promise<void> {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) await failed(r);
}

export async function getSnapshot(): Promise<Snapshot> {
  const r = await fetch('/api/snapshot');
  if (!r.ok) await failed(r);
  return (await r.json()) as Snapshot;
}

// Subscribe to the SSE stream. The browser EventSource auto-reconnects on
// transport drop, so callers don't need to handle that — but alerts raised
// during the gap are never replayed, which is what onOpen is for: it fires on
// every (re)connect, so the caller can catch up via getAlerts(lastSeq).
//
// One EventSource for both event names on purpose: each connection costs the
// device an SSE client slot and its buffer.
// Returns an unsubscribe function.
export function subscribeEvents(
  onSnapshot: (s: Snapshot) => void,
  onAlert?: (a: Alert) => void,
  onOpen?: () => void,
): () => void {
  const es = new EventSource('/api/events');
  es.addEventListener('snapshot', (e) => {
    try {
      onSnapshot(JSON.parse((e as MessageEvent).data) as Snapshot);
    } catch {
      // malformed payload — skip
    }
  });
  if (onAlert) {
    es.addEventListener('alert', (e) => {
      try {
        onAlert(JSON.parse((e as MessageEvent).data) as Alert);
      } catch {
        // malformed payload — skip
      }
    });
  }
  if (onOpen) es.addEventListener('open', onOpen);
  return () => es.close();
}

export function writeActuator(id: string, v: number): Promise<void> {
  return postJson(`/api/actuators/${encodeURIComponent(id)}`, { v });
}

export function enableActuator(id: string, enabled: boolean): Promise<void> {
  return postJson(`/api/actuators/${encodeURIComponent(id)}`, { enabled });
}

export function setActuatorInterval(id: string, onSec: number, periodSec: number): Promise<void> {
  return postJson(`/api/actuators/${encodeURIComponent(id)}`, { interval: { onSec, periodSec } });
}

// Disables every actuator and controller and pauses every running
// program/timer. Latches: the stop is persisted and survives a reboot until
// releaseEmergencyStop() clears it.
export async function emergencyStop(): Promise<void> {
  const r = await fetch('/api/estop', { method: 'POST' });
  if (!r.ok) await failed(r);
}

// Clears the latch. Turns nothing back on — re-enabling stays manual, per item.
export async function releaseEmergencyStop(): Promise<void> {
  const r = await fetch('/api/estop', { method: 'DELETE' });
  if (!r.ok) await failed(r);
}

export function setControllerSetpoint(id: string, v: number): Promise<void> {
  return postJson(`/api/controllers/${encodeURIComponent(id)}/setpoint`, { v });
}

export function setControllerParams(
  id: string,
  params: Record<string, unknown>,
): Promise<void> {
  return postJson(`/api/controllers/${encodeURIComponent(id)}/params`, params);
}

export async function wifiReset(): Promise<void> {
  const r = await fetch('/api/admin/wifi-reset', { method: 'POST' });
  if (!r.ok) await failed(r);
}

// ── Network ──────────────────────────────────────────────────────────────

export async function getNetwork(): Promise<NetworkStatus> {
  const r = await fetch('/api/network');
  if (!r.ok) await failed(r);
  return (await r.json()) as NetworkStatus;
}

// Polls the async scan: the device replies 202 while the scan runs and
// 200 + JSON once results are ready. The scan briefly takes the radio
// off-channel, so a poll may transiently fail — keep retrying until the
// connection recovers rather than aborting on the first error.
export async function scanNetworks(): Promise<ScanNetwork[]> {
  let lastErr = '';
  for (let i = 0; i < 30; i++) {
    try {
      const r = await fetch('/api/network/scan');
      if (r.status === 200) return (await r.json()) as ScanNetwork[];
      if (r.status !== 202) lastErr = `${r.status} ${await r.text()}`;
    } catch (e) {
      lastErr = String(e);
    }
    await new Promise((res) => setTimeout(res, 1000));
  }
  throw new Error(lastErr || 'Scan-Timeout');
}

// Switches WiFi credentials; the device reboots to connect to the new network.
export function setNetwork(ssid: string, password: string): Promise<void> {
  return postJson('/api/network', { ssid, password });
}

// Changes the mDNS hostname; the device reboots to apply it.
export function setHostname(hostname: string): Promise<void> {
  return postJson('/api/network', { hostname });
}

// ── Dynamic item creation ────────────────────────────────────────────────

export function createSensor(cfg: object): Promise<void> {
  return postJson('/api/sensors', cfg);
}

export function createActuator(cfg: object): Promise<void> {
  return postJson('/api/actuators', cfg);
}

export function createController(cfg: object): Promise<void> {
  return postJson('/api/controllers', cfg);
}

// ── Dynamic item replacement (edit) ──────────────────────────────────────
// The firmware swaps the item in one step and keeps the old one if the new
// config is rejected — unlike the former delete + create, which lost the item
// when the create failed. The new id may differ from oldId.

async function putJson(url: string, body: unknown): Promise<void> {
  const r = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) await failed(r);
}

export function replaceSensor(oldId: string, cfg: object): Promise<void> {
  return putJson(`/api/sensors/${encodeURIComponent(oldId)}`, cfg);
}

export function replaceActuator(oldId: string, cfg: object): Promise<void> {
  return putJson(`/api/actuators/${encodeURIComponent(oldId)}`, cfg);
}

export function replaceController(oldId: string, cfg: object): Promise<void> {
  return putJson(`/api/controllers/${encodeURIComponent(oldId)}`, cfg);
}

// ── Pins (board table + occupancy) ───────────────────────────────────────

export async function getPins(): Promise<PinsInfo> {
  const r = await fetch('/api/pins');
  if (!r.ok) await failed(r);
  return (await r.json()) as PinsInfo;
}

// ── Dynamic item deletion ────────────────────────────────────────────────

async function deleteItem(url: string): Promise<void> {
  const r = await fetch(url, { method: 'DELETE' });
  if (!r.ok) await failed(r);
}

export function deleteSensor(id: string): Promise<void> {
  return deleteItem(`/api/sensors/${encodeURIComponent(id)}`);
}

export function resetSensor(id: string): Promise<void> {
  return postJson(`/api/sensors/${encodeURIComponent(id)}/reset`, {});
}

export async function getCalibration(id: string): Promise<CalibrationInfo> {
  const r = await fetch(`/api/sensors/${encodeURIComponent(id)}/calibration`);
  if (!r.ok) await failed(r);
  return (await r.json()) as CalibrationInfo;
}

// A point without `raw` means "the sensor's current live raw value"; at most
// one point per request may leave it out. `degree` is only read for mode
// 'poly', which needs at least degree+1 points.
export function calibrateSensor(id: string, body: {
  channel: string;
  mode: CalibrationMode;
  degree?: number;
  points: { raw?: number; value: number }[];
}): Promise<void> {
  return postJson(`/api/sensors/${encodeURIComponent(id)}/calibration`, body);
}

// Without `channel` every channel of the sensor goes back to uncalibrated.
export function clearCalibration(id: string, channel?: string): Promise<void> {
  const q = channel === undefined ? '' : `?channel=${encodeURIComponent(channel)}`;
  return deleteItem(`/api/sensors/${encodeURIComponent(id)}/calibration${q}`);
}

export function deleteActuator(id: string): Promise<void> {
  return deleteItem(`/api/actuators/${encodeURIComponent(id)}`);
}

export function deleteController(id: string): Promise<void> {
  return deleteItem(`/api/controllers/${encodeURIComponent(id)}`);
}

// Unlike a replace (refused while a controller references a sensor/actuator),
// setting the label works regardless of controller wiring.
export function setSensorLabel(id: string, label: string): Promise<void> {
  return postJson(`/api/sensors/${encodeURIComponent(id)}/label`, { label });
}

export function setActuatorLabel(id: string, label: string): Promise<void> {
  return postJson(`/api/actuators/${encodeURIComponent(id)}/label`, { label });
}

export function setControllerLabel(id: string, label: string): Promise<void> {
  return postJson(`/api/controllers/${encodeURIComponent(id)}/label`, { label });
}

// ── Config (original cfgJson — used by edit UI) ──────────────────────────────

export async function getConfig(): Promise<ConfigSnapshot> {
  const r = await fetch('/api/config');
  if (!r.ok) await failed(r);
  return (await r.json()) as ConfigSnapshot;
}

export function enableController(id: string, enabled: boolean): Promise<void> {
  return setControllerParams(id, { enabled });
}

export function startAutotune(id: string, method: string): Promise<void> {
  return setControllerParams(id, { autotune: 'start', autotuneMethod: method });
}

export function stopAutotune(id: string): Promise<void> {
  return setControllerParams(id, { autotune: 'stop' });
}

// ── Dashboards ───────────────────────────────────────────────────────────────

export async function getDashboards(): Promise<DashboardConfig[]> {
  const r = await fetch('/api/dashboards');
  if (!r.ok) await failed(r);
  return r.json() as Promise<DashboardConfig[]>;
}

export async function createDashboard(cfg: Omit<DashboardConfig, 'id'>): Promise<string> {
  const r = await fetch('/api/dashboards', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cfg),
  });
  if (!r.ok) await failed(r);
  const data = await r.json() as { id: string };
  return data.id;
}

export function updateDashboard(id: string, cfg: Omit<DashboardConfig, 'id'>): Promise<void> {
  return postJson(`/api/dashboards/${encodeURIComponent(id)}`, cfg);
}

export function moveDashboard(id: string, direction: 'left' | 'right'): Promise<void> {
  return postJson(`/api/dashboards/${encodeURIComponent(id)}/move`, { direction });
}

export async function deleteDashboard(id: string): Promise<void> {
  const r = await fetch(`/api/dashboards/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!r.ok) await failed(r);
}

// ── Data logs / charts ─────────────────────────────────────────────────────────

export async function getLogs(): Promise<LogConfig[]> {
  const r = await fetch('/api/logs');
  if (!r.ok) await failed(r);
  return r.json() as Promise<LogConfig[]>;
}

export async function createLog(cfg: Omit<LogConfig, 'id' | 'session'>): Promise<string> {
  const r = await fetch('/api/logs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cfg),
  });
  if (!r.ok) await failed(r);
  return (await r.json() as { id: string }).id;
}

export function updateLog(id: string, cfg: Omit<LogConfig, 'id' | 'session'>): Promise<void> {
  return postJson(`/api/logs/${encodeURIComponent(id)}`, cfg);
}

export async function deleteLog(id: string): Promise<void> {
  const r = await fetch(`/api/logs/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!r.ok) await failed(r);
}

export function setLogEnabled(id: string, enabled: boolean): Promise<void> {
  return postJson(`/api/logs/${encodeURIComponent(id)}/enable`, { enabled });
}

export function setLogTimeAxis(id: string, timeAxis: TimeAxisMode): Promise<void> {
  return postJson(`/api/logs/${encodeURIComponent(id)}/timeaxis`, { timeAxis });
}

export function clearLog(id: string): Promise<void> {
  return postJson(`/api/logs/${encodeURIComponent(id)}/clear`, {});
}

export async function getLogSessions(id: string): Promise<LogSession[]> {
  const r = await fetch(`/api/logs/${encodeURIComponent(id)}/sessions`);
  if (!r.ok) await failed(r);
  return r.json() as Promise<LogSession[]>;
}

export async function deleteLogSession(id: string, start: number): Promise<void> {
  const r = await fetch(`/api/logs/${encodeURIComponent(id)}/sessions/${start}`, { method: 'DELETE' });
  if (!r.ok) await failed(r);
}

export function logDownloadUrl(id: string, session?: number): string {
  const base = `/api/logs/${encodeURIComponent(id)}/download`;
  return session ? `${base}?session=${session}` : base;
}

// Parsed current-session data, shaped for uPlot: data[0] = timestamps (s),
// data[i+1] = series i (null for empty cells). refs are the column headers.
export interface LogData {
  refs: string[];
  data: (number | null)[][];
}

// `win` asks only for the rows from `from` to `to` (epoch s); a firmware
// without the window sends the whole session, so callers still cut it.
export async function getLogData(id: string, session?: number, win?: { from: number; to: number }): Promise<LogData> {
  const q = new URLSearchParams();
  if (session) q.set('session', String(session));
  if (win) { q.set('from', String(win.from)); q.set('to', String(win.to)); }
  const qs = q.toString();
  const url = `/api/logs/${encodeURIComponent(id)}/data${qs ? `?${qs}` : ''}`;
  const r = await fetch(url);
  if (r.status === 404) return { refs: [], data: [[]] };
  if (!r.ok) await failed(r);
  return parseCsv(await r.text());
}

function parseCsv(text: string): LogData {
  // Firmware writes CRLF line endings; split on either so the last column's
  // header/cells don't carry a trailing '\r' (which breaks live resolveRef).
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 1 || !lines[0]) return { refs: [], data: [[]] };
  const header = lines[0].split(',');
  const refs = header.slice(1);            // drop "ts"
  const cols: (number | null)[][] = header.map(() => []);
  for (let i = 1; i < lines.length; i++) {
    const cells = lines[i].split(',');
    if (cells.length !== header.length) continue;
    for (let c = 0; c < header.length; c++) {
      const raw = cells[c];
      cols[c].push(raw === '' ? null : Number(raw));
    }
  }
  return { refs, data: cols };
}

// Resolves a series ref against a live snapshot. Mirrors LogStore::resolve
// in the firmware. Returns null when the channel is absent or invalid.
export function resolveRef(snap: Snapshot, ref: string): number | null {
  const slash = ref.indexOf('/');
  if (slash < 0) return null;
  const role = ref.slice(0, slash);
  const id = ref.slice(slash + 1);
  if (role === 'sensor') {
    const s = snap.sensors.find((x) => x.id === id);
    return s && s.state.ok ? s.state.v : null;
  }
  if (role === 'actuator') {
    const a = snap.actuators.find((x) => x.id === id);
    return a ? a.state.v : null;
  }
  if (role === 'controller') {
    const c = snap.controllers.find((x) => x.id === id);
    return c ? c.setpoint : null;
  }
  return null;
}

// ── Setpoint programs ────────────────────────────────────────────────────────

type ProgramSave = Pick<ProgramConfig, 'name' | 'steps'>;

export async function getPrograms(): Promise<ProgramConfig[]> {
  const r = await fetch('/api/programs');
  if (!r.ok) await failed(r);
  return r.json() as Promise<ProgramConfig[]>;
}

export async function createProgram(cfg: ProgramSave): Promise<string> {
  const r = await fetch('/api/programs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cfg),
  });
  if (!r.ok) await failed(r);
  return (await r.json() as { id: string }).id;
}

export function updateProgram(id: string, cfg: ProgramSave): Promise<void> {
  return postJson(`/api/programs/${encodeURIComponent(id)}`, cfg);
}

export async function deleteProgram(id: string): Promise<void> {
  const r = await fetch(`/api/programs/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!r.ok) await failed(r);
}

export function controlProgram(id: string, action: ProgramAction): Promise<void> {
  return postJson(`/api/programs/${encodeURIComponent(id)}/control`, { action });
}

// ── Timer ─────────────────────────────────────────────────────────────────────

type TimerSave = Pick<TimerConfig, 'name' | 'mode' | 'durationSec' | 'timeOfDay' | 'repeat' | 'onExpire'>;

export async function getTimers(): Promise<TimerConfig[]> {
  const r = await fetch('/api/timers');
  if (!r.ok) await failed(r);
  return r.json() as Promise<TimerConfig[]>;
}

export async function createTimer(cfg: TimerSave): Promise<string> {
  const r = await fetch('/api/timers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cfg),
  });
  if (!r.ok) await failed(r);
  return (await r.json() as { id: string }).id;
}

export function updateTimer(id: string, cfg: TimerSave): Promise<void> {
  return postJson(`/api/timers/${encodeURIComponent(id)}`, cfg);
}

export async function deleteTimer(id: string): Promise<void> {
  const r = await fetch(`/api/timers/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!r.ok) await failed(r);
}

export function controlTimer(id: string, action: TimerAction): Promise<void> {
  return postJson(`/api/timers/${encodeURIComponent(id)}/control`, { action });
}

// ── Alarme & Meldungen ─────────────────────────────────────────────────
type AlarmSave = Pick<AlarmConfig, 'name' | 'enabled' | 'severity' | 'forSec' | 'cond'>;

export async function getAlarms(): Promise<AlarmConfig[]> {
  const r = await fetch('/api/alarms');
  if (!r.ok) await failed(r);
  return r.json() as Promise<AlarmConfig[]>;
}

export async function createAlarm(cfg: AlarmSave): Promise<string> {
  const r = await fetch('/api/alarms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cfg),
  });
  if (!r.ok) await failed(r);
  return (await r.json() as { id: string }).id;
}

export function updateAlarm(id: string, cfg: AlarmSave): Promise<void> {
  return postJson(`/api/alarms/${encodeURIComponent(id)}`, cfg);
}

export async function deleteAlarm(id: string): Promise<void> {
  const r = await fetch(`/api/alarms/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!r.ok) await failed(r);
}

export function setAlarmEnabled(id: string, enabled: boolean): Promise<void> {
  return postJson(`/api/alarms/${encodeURIComponent(id)}/enable`, { enabled });
}

// sinceSeq > 0 returns only alerts newer than that — the catch-up call after an
// SSE (re)connect, since nothing is replayed on the stream itself.
export async function getAlerts(sinceSeq = 0): Promise<Alert[]> {
  const url = sinceSeq > 0 ? `/api/alerts?since=${sinceSeq}` : '/api/alerts';
  const r = await fetch(url);
  if (!r.ok) await failed(r);
  return r.json() as Promise<Alert[]>;
}

export function clearAlerts(): Promise<void> {
  return postJson('/api/alerts/clear', {});
}

// ── Profile library ──────────────────────────────────────────────────────────

type ProfileSave = Pick<ProfileConfig, 'name' | 'category' | 'steps'>;

export async function getProfiles(): Promise<ProfileLibrary> {
  const r = await fetch('/api/profiles');
  if (!r.ok) await failed(r);
  return r.json() as Promise<ProfileLibrary>;
}

export async function createProfile(cfg: ProfileSave): Promise<string> {
  const r = await fetch('/api/profiles', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cfg),
  });
  if (!r.ok) await failed(r);
  return (await r.json() as { id: string }).id;
}

export function updateProfile(id: string, cfg: ProfileSave): Promise<void> {
  return postJson(`/api/profiles/${encodeURIComponent(id)}`, cfg);
}

export async function deleteProfile(id: string): Promise<void> {
  const r = await fetch(`/api/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!r.ok) await failed(r);
}

export async function createProfileCategory(name: string): Promise<string> {
  const r = await fetch('/api/profile-categories', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  if (!r.ok) await failed(r);
  return (await r.json() as { id: string }).id;
}

export function updateProfileCategory(id: string, name: string): Promise<void> {
  return postJson(`/api/profile-categories/${encodeURIComponent(id)}`, { name });
}

export async function deleteProfileCategory(id: string): Promise<void> {
  const r = await fetch(`/api/profile-categories/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!r.ok) await failed(r);
}

// ── Buses ────────────────────────────────────────────────────────────────────

export async function getBuses(): Promise<BusesInfo> {
  const r = await fetch('/api/buses');
  if (!r.ok) await failed(r);
  return (await r.json()) as BusesInfo;
}

// def: type, pin keys of that type, optional label. The firmware derives the
// id from type and pins.
export function createBus(def: object): Promise<void> {
  return postJson('/api/buses', def);
}

export function updateBus(id: string, def: object): Promise<void> {
  return putJson(`/api/buses/${encodeURIComponent(id)}`, def);
}

export function deleteBus(id: string): Promise<void> {
  return deleteItem(`/api/buses/${encodeURIComponent(id)}`);
}

// ── Peripheral devices ───────────────────────────────────────────────────────

export async function getPeripherals(): Promise<PeripheralsInfo> {
  const r = await fetch('/api/peripherals');
  if (!r.ok) await failed(r);
  return (await r.json()) as PeripheralsInfo;
}

// def: { type, bus, address, label? } — the firmware derives the id.
export function createPeripheral(def: object): Promise<void> {
  return postJson('/api/peripherals', def);
}

export function updatePeripheral(id: string, def: object): Promise<void> {
  return putJson(`/api/peripherals/${encodeURIComponent(id)}`, def);
}

export function deletePeripheral(id: string): Promise<void> {
  return deleteItem(`/api/peripherals/${encodeURIComponent(id)}`);
}

export async function scanBus(id: string): Promise<BusScanResult> {
  const r = await fetch(`/api/bus/scan?bus=${encodeURIComponent(id)}`);
  if (!r.ok) await failed(r);
  return r.json() as Promise<BusScanResult>;
}

// ── Remote discovery ─────────────────────────────────────────────────────────

// Asks every device on the transport which items it publishes. Same polling
// shape as scanNetworks: 202 while the ~3 s scan window runs, 200 + JSON after.
// Non-202 errors (e.g. 409 "mqtt not available") abort immediately.
export async function discoverRemote(
  transport: 'mqtt' | 'espnow' | 'websocket',
): Promise<DiscoveredItem[]> {
  for (let i = 0; i < 15; i++) {
    const r = await fetch(`/api/remote/discover?transport=${transport}`);
    if (r.status === 200) return ((await r.json()) as { items: DiscoveredItem[] }).items;
    if (r.status !== 202) await failed(r);
    await new Promise((res) => setTimeout(res, 1000));
  }
  throw new Error('Such-Timeout');
}

// Browses the LAN for other boards (mDNS _sensactctrl._tcp). Same 202-polling
// shape as discoverRemote.
export async function discoverPeers(): Promise<DiscoveredPeer[]> {
  for (let i = 0; i < 15; i++) {
    const r = await fetch('/api/remote/peers');
    if (r.status === 200) return ((await r.json()) as { peers: DiscoveredPeer[] }).peers;
    if (r.status !== 202) await failed(r);
    await new Promise((res) => setTimeout(res, 1000));
  }
  throw new Error('Such-Timeout');
}

// Tells `host` to connect to this device's WebSocket hub. The firmware runs the
// call from its main loop, so this arms the job (202) and then polls the
// outcome; `password` is only needed when the target board is protected.
// Resolves with the finished result — the caller decides how to present
// code 401 (password needed) versus 200.
export async function pairPeer(host: string, password?: string): Promise<PairResult> {
  const r = await fetch('/api/remote/pair', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(password ? { host, password } : { host }),
  });
  if (r.status !== 202) await failed(r);
  for (let i = 0; i < 15; i++) {
    await new Promise((res) => setTimeout(res, 500));
    const p = await fetch('/api/remote/pair');
    if (!p.ok) await failed(p);
    const result = (await p.json()) as PairResult;
    if (result.state === 'done') return result;
  }
  throw new Error('Kopplung: Zeitüberschreitung');
}

// ── App Settings ─────────────────────────────────────────────────────────────

export async function getSettings(): Promise<AppSettings> {
  const r = await fetch('/api/settings');
  if (!r.ok) await failed(r);
  return (await r.json()) as AppSettings;
}

export function updateSettings(patch: Partial<AppSettings>): Promise<void> {
  return postJson('/api/settings', patch);
}

// ── Firmware update ────────────────────────────────────────────────────────────

export async function getUpdateStatus(): Promise<UpdateStatus> {
  const r = await fetch('/api/update/status');
  if (!r.ok) await failed(r);
  return (await r.json()) as UpdateStatus;
}

export function checkUpdate(channel: 'stable' | 'preview'): Promise<void> {
  return postJson('/api/update/check', { channel });
}

export function installUpdate(channel: 'stable' | 'preview'): Promise<void> {
  return postJson('/api/update/install', { channel });
}

export async function getHeapDiag(): Promise<HeapDiag> {
  const r = await fetch('/api/diag/heap');
  if (!r.ok) await failed(r);
  return (await r.json()) as HeapDiag;
}

function uploadFile(url: string, file: File, onProgress: (pct: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append('f', file);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300
      ? resolve() : reject(new Error(`${xhr.status} ${xhr.responseText}`)));
    xhr.onerror = () => reject(new Error('network error'));
    xhr.send(form);
  });
}

export function uploadFirmware(file: File, onProgress: (pct: number) => void): Promise<void> {
  return uploadFile('/api/update/firmware', file, onProgress);
}

export function uploadAssets(file: File, onProgress: (pct: number) => void): Promise<void> {
  return uploadFile('/api/update/assets', file, onProgress);
}

// ── Backup & Restore ───────────────────────────────────────────────────────────

export async function downloadBackup(): Promise<void> {
  const r = await fetch('/api/backup');
  if (!r.ok) await failed(r);
  const blob = await r.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `brewcontrol-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// Offers `text` as a JSON file download.
export function saveJson(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// Posts the raw backup file text; on 200 the device reboots to apply.
export async function restoreBackup(text: string): Promise<void> {
  const r = await fetch('/api/backup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: text,
  });
  if (!r.ok) await failed(r);
}

// ── SD file manager ─────────────────────────────────────────────────────────

export async function listFiles(path: string): Promise<FileListing> {
  const r = await fetch(`/api/files?path=${encodeURIComponent(path)}`);
  if (!r.ok) await failed(r);
  return (await r.json()) as FileListing;
}

export function fileDownloadUrl(path: string): string {
  return `/api/files/download?path=${encodeURIComponent(path)}`;
}

export async function deleteFile(path: string): Promise<void> {
  const r = await fetch(`/api/files?path=${encodeURIComponent(path)}`, { method: 'DELETE' });
  if (!r.ok) await failed(r);
}

export function renameFile(from: string, to: string): Promise<void> {
  return postJson('/api/files/rename', { from, to });
}

export function mkdirFile(path: string): Promise<void> {
  return postJson('/api/files/mkdir', { path });
}

export function uploadFileTo(dir: string, file: File, onProgress: (pct: number) => void): Promise<void> {
  return uploadFile(`/api/files/upload?path=${encodeURIComponent(dir)}`, file, onProgress);
}

// ── Access protection ──────────────────────────────────────────────────────────

export async function getAuthStatus(): Promise<AuthStatus> {
  const r = await fetch('/api/auth/status');
  if (!r.ok) await failed(r);
  return (await r.json()) as AuthStatus;
}

export function login(password: string): Promise<void> {
  return postJson('/api/auth/login', { password });
}

export async function logout(): Promise<void> {
  const r = await fetch('/api/auth/logout', { method: 'POST' });
  if (!r.ok) await failed(r);
}

// An empty newPassword clears the password and turns the protection off.
export function setDevicePassword(currentPassword: string, newPassword: string): Promise<void> {
  return postJson('/api/auth/password', { currentPassword, password: newPassword });
}

export async function revokeAllSessions(): Promise<void> {
  const r = await fetch('/api/auth/revoke-all', { method: 'POST' });
  if (!r.ok) await failed(r);
}

export function setUiProtection(enabled: boolean): Promise<void> {
  return postJson('/api/auth/ui-protection', { enabled });
}

// ── Web Push ────────────────────────────────────────────────────────────────

export async function getPush(): Promise<PushStatus> {
  const r = await fetch('/api/push');
  if (!r.ok) await failed(r);
  return (await r.json()) as PushStatus;
}

// Body is what the bootstrap page handed back through the URL fragment.
export function setPushSubscription(sub: {
  publicKey: string; privateKey: string; endpoint: string; p256dh: string; auth: string;
}): Promise<void> {
  return postJson('/api/push/subscription', sub);
}

export async function deletePushSubscription(id: number): Promise<void> {
  const r = await fetch(`/api/push/subscription/${id}`, { method: 'DELETE' });
  if (!r.ok) await failed(r);
}

// The full VAPID pair, so the bootstrap page can keep its copy current — the
// one read besides getBackup() that needs a session when a password is set.
// Never put this in a URL query: it goes on as a fragment.
export async function getPushKeypair(): Promise<{ publicKey: string; privateKey: string }> {
  const r = await fetch('/api/push/keypair');
  if (!r.ok) await failed(r);
  return (await r.json()) as { publicKey: string; privateKey: string };
}

export async function testPush(): Promise<void> {
  const r = await fetch('/api/push/test', { method: 'POST' });
  if (!r.ok) await failed(r);
}

export async function resetPush(): Promise<void> {
  const r = await fetch('/api/push/reset', { method: 'POST' });
  if (!r.ok) await failed(r);
}
