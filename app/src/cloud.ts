import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { CLOUD_URL } from './config';
import { File, Paths } from './fs';
import { SEED } from './seed';
import { Outcome, Reply, SyncState, newState, syncOnce } from './syncCore';
import { loadVault, noteText, removeNote, saveNote } from './vault';

export type Access = 'read' | 'write';
export type Connection = {
  id: string;
  name: string;
  access: Access;
  created: number;
  used: number | null;
  client: string | null;
  link: string;
};
export type Activity = { id: number; at: number; conn: string; name: string; tool: string; target: string; ok: number; detail: string | null };

/* ---------- Credentials: in the phone's keychain / keystore, never in a file ---------- */

type Device = { base: string; token: string };
const DEVICE = 'rubi-cloud-device';
const aiKey = (id: string) => `rubi-cloud-ai-${id}`;
const ONLY_HERE = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const webStore = new Map<string, string>(); // the browser preview forgets on reload

const getSecret = async (k: string) => (Platform.OS === 'web' ? (webStore.get(k) ?? null) : SecureStore.getItemAsync(k, ONLY_HERE));
async function setSecret(k: string, v: string | null) {
  if (Platform.OS === 'web') v === null ? webStore.delete(k) : webStore.set(k, v);
  else if (v === null) await SecureStore.deleteItemAsync(k, ONLY_HERE);
  else await SecureStore.setItemAsync(k, v, ONLY_HERE);
}

let device: Device | null | undefined;
async function getDevice() {
  if (device === undefined) {
    const raw = await getSecret(DEVICE);
    device = raw ? (JSON.parse(raw) as Device) : null;
  }
  return device;
}
export const isOn = async () => !!(await getDevice());
export const connectionToken = (id: string) => getSecret(aiKey(id));

/* ---------- Server ---------- */

export class CloudError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function cleanBase(input: string) {
  const t = input.trim();
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
  } catch {
    throw new CloudError(0, 'That is not a web address.');
  }
  const local = Platform.OS === 'web' && ['localhost', '127.0.0.1'].includes(u.hostname);
  if (u.protocol !== 'https:' && !local) throw new CloudError(0, 'The address must start with https://');
  return `${u.protocol}//${u.host}`;
}

async function request<T>(base: string, token: string | null, method: string, path: string, body?: unknown): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 45000);
  try {
    const res = await fetch(`${base}/api/${path}`, {
      method,
      signal: ctl.signal,
      headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body !== undefined && { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const out = await res.json().catch(() => null);
    if (!res.ok || !out) throw new CloudError(res.status, out?.error ?? `The server answered with an error (${res.status}).`);
    return out as T;
  } catch (e) {
    if (e instanceof CloudError) throw e;
    throw new CloudError(0, "Couldn't reach the server. Check your internet and the server address.");
  } finally {
    clearTimeout(timer);
  }
}

async function api<T>(method: string, path: string, body?: unknown) {
  const d = await getDevice();
  if (!d) throw new CloudError(0, 'Cloud sync is off.');
  return request<T>(d.base, d.token, method, path, body);
}

/* ---------- Connections ---------- */

export const connections = async () => (await api<{ connections: Connection[] }>('GET', 'connections')).connections;
export const activity = async () => (await api<{ activity: Activity[] }>('GET', 'activity')).activity;

/** Makes this phone's own cloud vault the first time, then a link. The server names it after the AI that signs in. */
export async function generateLink(access: Access, address: string) {
  if (!(await getDevice())) {
    const base = cleanBase(address || CLOUD_URL);
    const made = await request<{ token: string }>(base, null, 'POST', 'vaults');
    const d = { base, token: made.token };
    await setSecret(DEVICE, JSON.stringify(d));
    device = d;
  }
  const r = await api<{ connection: Connection; token: string }>('POST', 'connections', { name: 'New link', access });
  await setSecret(aiKey(r.connection.id), r.token);
  void syncNow();
  return r.connection;
}
export async function regenerate(id: string) {
  const r = await api<{ connection: Connection; token: string }>('POST', `connections/${id}/regenerate`);
  await setSecret(aiKey(id), null);
  await setSecret(aiKey(r.connection.id), r.token);
}
export async function disconnect(id: string) {
  await api('DELETE', `connections/${id}`);
  await setSecret(aiKey(id), null);
}
export const setAccess = (id: string, access: Access) => api('PATCH', `connections/${id}`, { access });

/* ---------- AI apps waiting for a yes ---------- */

export type SignIn = { id: string; name: string; place: string; number: string; expires: number; access: Access };
let signIns: SignIn[] = [];
const signInListeners = new Set<(r: SignIn[]) => void>();
function setSignIns(r: SignIn[] = []) {
  if (!r.length && !signIns.length) return;
  signIns = r;
  signInListeners.forEach((f) => f(r));
}
export function onSignIns(f: (r: SignIn[]) => void) {
  signInListeners.add(f);
  f(signIns);
  return () => void signInListeners.delete(f);
}
export async function checkSignIns() {
  if (await getDevice()) setSignIns((await api<{ requests?: SignIn[] }>('GET', 'requests')).requests);
}
export async function answerSignIn(id: string, yes: boolean) {
  try {
    setSignIns((await api<{ requests: SignIn[] }>('POST', `requests/${id}/${yes ? 'approve' : 'deny'}`)).requests);
  } catch (e) {
    if (e instanceof CloudError && e.status === 410) setSignIns(signIns.filter((r) => r.id !== id));
    throw e;
  }
}

export async function importShared(token: string) {
  const { added } = await api<{ added: number }>('POST', 'import', { token: token.trim() });
  await syncNow();
  return added;
}

/** Deletes the cloud copy and every link to it. Notes on the phone stay. */
export async function turnOff() {
  let ids: string[] = [];
  try {
    ids = (await connections()).map((c) => c.id);
    await api('DELETE', 'vault');
  } catch (e) {
    if (!(e instanceof CloudError) || e.status !== 401) throw e; // 401: already gone
  }
  for (const id of ids) await setSecret(aiKey(id), null);
  await setSecret(DEVICE, null);
  device = null;
  setSignIns();
  if (stateFile().exists) stateFile().delete();
  stored = '';
  set({ phase: 'off' });
}

/* ---------- Sync ---------- */

export type Status = { phase: 'off' | 'syncing' | 'ok' | 'error'; at?: number; message?: string };
let status: Status = { phase: 'off' };
const listeners = new Set<(s: Status, changed: boolean) => void>();
function set(s: Status, changed = false) {
  status = s;
  listeners.forEach((f) => f(s, changed));
}
export const getStatus = () => status;
/** `changed` is true when sync changed notes on this phone. */
export function onSync(f: (s: Status, changed: boolean) => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}

/** Set by the note screen, so sync never changes a note under the user's fingers. */
export const editor: { path: string | null; busy: () => boolean } = { path: null, busy: () => false };

const stateFile = () => new File(Paths.document, 'RubiVault-sync.json');
function loadState(vault: string): SyncState {
  try {
    const s = JSON.parse(stateFile().textSync()) as SyncState;
    if (s.vault === vault && s.files && Number.isInteger(s.cursor)) return s;
  } catch {}
  return newState(vault);
}
let stored = '';
function saveState(s: SyncState) {
  const next = JSON.stringify(s);
  if (next === stored) return;
  const f = stateFile();
  if (!f.exists) f.create();
  f.writeSync(next);
  stored = next;
}

const disk = {
  list: () => loadVault().notes,
  read: noteText,
  write: saveNote,
  remove: removeNote,
  locked: (path: string) => editor.path === path && editor.busy(),
  untouched: (path: string, text: string) => SEED[path] === text,
};

let running: Promise<void> | null = null;
let again = false;

/** Syncs now. If a sync is already running, one more follows it. */
export function syncNow(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await run();
    } while (again);
  })().finally(() => (running = null));
  return running;
}

async function run() {
  let changed = false;
  try {
    const d = await getDevice();
    if (!d) return;
    set({ phase: 'syncing', at: status.at });
    const state = loadState(d.token.split('_')[1]);
    let out: Outcome;
    try {
      out = await syncOnce(
        state,
        { ...disk, write: (p, t) => ((changed = true), saveNote(p, t)), remove: (p) => ((changed = true), removeNote(p)) },
        async (body) => {
          const reply = await request<Reply & { requests?: SignIn[] }>(d.base, d.token, 'POST', 'sync', body);
          setSignIns(reply.requests);
          if (device !== d) throw new CloudError(0, 'Cloud sync was turned off.');
          return reply;
        },
        () => saveState(state),
      );
    } catch (e) {
      if (device !== d) return;
      throw e;
    }
    const message = out.problems.length
      ? `${out.problems.length} note${out.problems.length > 1 ? 's' : ''} not synced: ${out.problems[0]}`
      : out.conflicts.length
        ? `Changed in two places, so both versions were kept: ${out.conflicts.map((p) => p.split('/').pop()!.slice(0, -3)).join(', ')}`
        : undefined;
    set({ phase: out.problems.length ? 'error' : 'ok', at: Date.now(), message }, changed);
  } catch (e) {
    set({ phase: 'error', at: status.at, message: (e as Error).message }, changed);
  }
}

let soon: ReturnType<typeof setTimeout> | null = null;
/** Syncs a moment after the last change. */
export function syncSoon() {
  if (soon) clearTimeout(soon);
  soon = setTimeout(() => {
    soon = null;
    void syncNow();
  }, 2500);
}
