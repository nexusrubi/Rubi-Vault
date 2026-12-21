import * as Clipboard from 'expo-clipboard';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as cloud from './cloud';
import type { Access, Activity, Connection } from './cloud';
import { CLOUD_URL } from './config';
import * as I from './icons';
import { C } from './theme';

const APPS = ['ChatGPT', 'Claude', 'Gemini', 'Other'];
const HOW: Record<string, string> = {
  ChatGPT: 'In ChatGPT on the web, add a custom connector (this can need developer mode and a paid plan). Paste the link and choose OAuth.',
  Claude: 'In Claude, open Settings, Connectors, Add custom connector, and paste the link.',
  Gemini: 'Works with Gemini CLI and other Gemini apps that accept MCP servers. Add the link as an HTTP server, then sign in or use the bearer token.',
  Other: 'Add the link as a remote (Streamable HTTP) MCP server. Sign in, or send the bearer token in the Authorization header.',
};
const DID: Record<string, string> = {
  search: 'Searched',
  fetch: 'Read',
  list_notes: 'Listed notes',
  get_graph: 'Looked at the graph',
  get_backlinks: 'Looked up links to',
  create_note: 'Created',
  append_to_note: 'Added to',
  edit_note: 'Edited',
  archive_note: 'Archived',
  upload: 'Uploaded',
};

export function ago(at: number) {
  const m = Math.floor((Date.now() - at) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.floor(m / 60)} h ago`;
  return new Date(at).toLocaleDateString();
}

export function ConnectScreen() {
  const [on, setOn] = useState<boolean | null>(null);
  const [list, setList] = useState<Connection[]>([]);
  const [log, setLog] = useState<Activity[]>([]);
  const [status, setStatus] = useState(cloud.getStatus());
  const [app, setApp] = useState(APPS[0]);
  const [access, setAccess] = useState<Access>('read');
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [oldToken, setOldToken] = useState<string | null>(null);
  const [imported, setImported] = useState('');
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    const isOn = await cloud.isOn();
    const [c, a] = isOn ? await Promise.all([cloud.connections(), cloud.activity()]) : [[], []];
    if (!alive.current) return;
    setOn(isOn);
    setList(c);
    setLog(a);
  }, []);

  /** Runs one action at a time and shows what went wrong, if anything. */
  const act = useCallback(
    async (what: string, fn: () => Promise<unknown>) => {
      setBusy(what);
      setError('');
      try {
        await fn();
        await refresh();
      } catch (e) {
        if (alive.current) setError((e as Error).message);
      } finally {
        if (alive.current) setBusy('');
      }
    },
    [refresh],
  );

  useEffect(() => {
    alive.current = true;
    cloud.isOn().then((x) => alive.current && setOn(x), () => {});
    void act('load', async () => {});
    const off = cloud.onSync((s) => {
      setStatus(s);
      if (s.phase === 'ok') refresh().catch(() => {});
    });
    return () => {
      alive.current = false;
      off();
    };
  }, [act, refresh]);

  if (on === null) return <View style={s.fill}>{error ? <Text style={s.error}>{error}</Text> : <ActivityIndicator color={C.dim} style={{ marginTop: 60 }} />}</View>;

  return (
    <ScrollView style={s.fill} contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
      <Text style={s.h1}>Connect AI</Text>
      <Text style={s.p}>Let ChatGPT, Claude or another AI app use your notes. Each app gets its own link, and you can cut it off at any time.</Text>
      {!on && (
        <Text style={s.p}>
          Your notes get copied to a private cloud vault made just for this phone, and stay in sync with it. No account needed. AI apps you connect can
          read all of them.
        </Text>
      )}
      {!!error && (
        <Text style={s.error} accessibilityRole="alert">
          {error}
        </Text>
      )}

      <View style={s.card}>
        <Text style={s.label}>AI APP</Text>
        <View style={s.row}>
          {APPS.map((a) => (
            <Chip key={a} text={a} on={app === a} onPress={() => setApp(a)} />
          ))}
        </View>
        <Text style={s.label}>IT CAN</Text>
        <AccessPicker value={access} onChange={setAccess} />
        {!on && !CLOUD_URL && (
          <>
            <Text style={s.label}>SERVER ADDRESS</Text>
            <TextInput
              value={address}
              onChangeText={setAddress}
              placeholder="rubivault.your-name.workers.dev"
              placeholderTextColor={C.faint}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              accessibilityLabel="Server address"
              style={s.input}
            />
          </>
        )}
        <Button
          icon={I.Link}
          text="Generate MCP Link"
          bright
          busy={busy === 'new'}
          disabled={!!busy || (!on && !CLOUD_URL && !address.trim())}
          onPress={() => act('new', () => cloud.generateLink(app, access, address))}
        />
      </View>

      {list.map((c) => (
        <ConnectionCard key={c.id} c={c} busy={busy} act={act} />
      ))}

      {on && (
        <>
          <Text style={s.section}>SYNC</Text>
          <View style={s.syncRow}>
            <Text style={[s.p, s.grow, status.phase === 'error' && s.error]}>
              {status.phase === 'syncing'
                ? 'Syncing…'
                : [status.message, status.at && `Last synced ${ago(status.at)}`].filter(Boolean).join('. ') || 'Not synced yet'}
            </Text>
            <Button icon={I.RefreshCw} text="Sync now" disabled={status.phase === 'syncing'} onPress={() => void cloud.syncNow()} />
          </View>

          <Text style={s.section}>AI ACTIVITY</Text>
          {!log.length && <Text style={s.p}>Nothing yet. Everything an AI app reads or changes shows up here.</Text>}
          {log.map((a) => (
            <View key={a.id} style={s.logRow}>
              <Text style={s.logText}>
                <Text style={s.strong}>{a.name}</Text> · {DID[a.tool] ?? a.tool} {a.target}
              </Text>
              {!a.ok && <Text style={s.error}>Refused: {a.detail}</Text>}
              <Text style={s.when}>{ago(a.at)}</Text>
            </View>
          ))}

          <Text style={s.section}>CLOUD VAULT</Text>
          {oldToken === null ? (
            <Button text="Import from the old shared vault" onPress={() => setOldToken('')} />
          ) : (
            <View style={s.card}>
              <Text style={s.p}>Paste the VAULT_TOKEN you used before. Those notes get copied here; the old ones stay where they are.</Text>
              <TextInput
                value={oldToken}
                onChangeText={setOldToken}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="VAULT_TOKEN"
                placeholderTextColor={C.faint}
                accessibilityLabel="Old vault token"
                style={s.input}
              />
              <Button
                text="Import"
                busy={busy === 'import'}
                disabled={!!busy || !oldToken.trim()}
                onPress={() =>
                  act('import', async () => {
                    const n = await cloud.importShared(oldToken);
                    setOldToken(null);
                    setImported(`Imported ${n} note${n === 1 ? '' : 's'}.`);
                  })
                }
              />
            </View>
          )}
          {!!imported && <Text style={s.p}>{imported}</Text>}
          <Confirm
            text="Turn off and delete cloud copy"
            sure="Tap again to delete it"
            disabled={!!busy}
            onPress={() => act('off', cloud.turnOff)}
          />
          <Text style={s.p}>Disconnects every AI app. The notes on this phone stay.</Text>
        </>
      )}
    </ScrollView>
  );
}

function ConnectionCard({ c, busy, act }: { c: Connection; busy: string; act: (what: string, fn: () => Promise<unknown>) => Promise<void> }) {
  const [code, setCode] = useState<{ code: string; expires: number } | null>(null);
  const [copied, setCopied] = useState('');
  useEffect(() => {
    if (!code) return;
    const t = setTimeout(() => setCode(null), Math.max(0, code.expires - Date.now()));
    return () => clearTimeout(t);
  }, [code]);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(''), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = async (what: string, text: string) => {
    await Clipboard.setStringAsync(text);
    setCopied(what);
  };
  const off = !!busy;

  return (
    <View style={s.card}>
      <View style={s.syncRow}>
        <Text style={[s.name, s.grow]}>{c.name}</Text>
        <Text style={s.when}>{c.used ? `Used ${ago(c.used)}` : 'Not used yet'}</Text>
      </View>
      <AccessPicker value={c.access} disabled={off} onChange={(a) => a !== c.access && act(`access${c.id}`, () => cloud.setAccess(c.id, a))} />
      <Text style={s.link} numberOfLines={2} selectable>
        {c.link}
      </Text>
      <Button icon={I.Copy} text={copied === 'link' ? 'Copied' : 'Copy Link'} bright onPress={() => copy('link', c.link)} />
      <Text style={s.p}>{HOW[c.name] ?? HOW.Other} When a sign-in page opens, type a code from here.</Text>
      {code ? (
        <View>
          <Text style={s.code} selectable accessibilityLabel={`Sign-in code ${code.code}`}>
            {code.code}
          </Text>
          <Text style={[s.when, s.center]}>Works once, for 10 minutes. Don't share it.</Text>
        </View>
      ) : (
        <Button
          icon={I.KeyRound}
          text="Get code"
          busy={busy === `code${c.id}`}
          disabled={off}
          onPress={() => act(`code${c.id}`, async () => setCode(await cloud.signInCode(c.id)))}
        />
      )}
      <Button
        text={copied === 'token' ? 'Copied. Treat it like a password' : 'Copy bearer token instead'}
        disabled={off}
        onPress={() =>
          act(`token${c.id}`, async () => {
            const t = await cloud.connectionToken(c.id);
            if (!t) throw new Error('The token is not on this phone. Regenerate the link to get a new one.');
            await copy('token', t);
          })
        }
      />
      <View style={s.row}>
        <Confirm
          icon={I.RotateCcw}
          text="Regenerate Link"
          sure="Old link stops. Sure?"
          disabled={off}
          onPress={() => act(`re${c.id}`, () => cloud.regenerate(c.id))}
        />
        <Confirm icon={I.Unplug} text="Disconnect" sure="Tap again" disabled={off} onPress={() => act(`off${c.id}`, () => cloud.disconnect(c.id))} />
      </View>
    </View>
  );
}

function AccessPicker(p: { value: Access; onChange: (a: Access) => void; disabled?: boolean }) {
  return (
    <View style={s.row}>
      <Chip text="Read only" on={p.value === 'read'} disabled={p.disabled} onPress={() => p.onChange('read')} />
      <Chip text="Read and write" on={p.value === 'write'} disabled={p.disabled} onPress={() => p.onChange('write')} />
    </View>
  );
}

function Chip(p: { text: string; on: boolean; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      onPress={p.onPress}
      disabled={p.disabled}
      accessibilityRole="button"
      accessibilityState={{ selected: p.on }}
      style={[s.chip, p.on && s.chipOn]}
    >
      <Text style={[s.chipText, p.on && s.chipTextOn]}>{p.text}</Text>
    </Pressable>
  );
}

type ButtonProps = { text: string; onPress: () => void; icon?: typeof I.Link; bright?: boolean; busy?: boolean; disabled?: boolean };
function Button(p: ButtonProps) {
  const color = p.bright ? '#000' : C.text;
  return (
    <Pressable
      onPress={p.onPress}
      disabled={p.disabled || p.busy}
      accessibilityRole="button"
      style={({ pressed }) => [s.btn, p.bright && s.btnBright, (pressed || (p.disabled && !p.busy)) && { opacity: 0.45 }]}
    >
      {p.busy ? <ActivityIndicator size="small" color={color} /> : p.icon && <p.icon size={16} color={color} />}
      <Text style={[s.btnText, { color }]}>{p.text}</Text>
    </Pressable>
  );
}

/** A button that has to be tapped twice. */
function Confirm({ sure, ...p }: ButtonProps & { sure: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <Button
      {...p}
      text={armed ? sure : p.text}
      onPress={() => {
        setArmed(!armed);
        if (armed) p.onPress();
      }}
    />
  );
}

const s = StyleSheet.create({
  fill: { flex: 1, backgroundColor: '#000' },
  page: { paddingHorizontal: 20, paddingBottom: 40, gap: 12 },
  grow: { flex: 1 },
  center: { textAlign: 'center' },
  h1: { color: C.text, fontSize: 30, fontWeight: '700', letterSpacing: -0.5, paddingTop: 8 },
  p: { color: '#a8a8a8', fontSize: 14, lineHeight: 20 },
  strong: { color: C.text, fontWeight: '600' },
  error: { color: '#ff9a9a', fontSize: 14, lineHeight: 20 },
  card: { borderWidth: 1, borderColor: '#242424', borderRadius: 14, padding: 14, gap: 12, backgroundColor: '#0a0a0a' },
  label: { color: C.dim, fontSize: 11.5, fontWeight: '700', letterSpacing: 1.2 },
  section: { color: C.dim, fontSize: 11.5, fontWeight: '700', letterSpacing: 1.2, marginTop: 14 },
  name: { color: C.text, fontSize: 18, fontWeight: '600' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  syncRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  chip: { borderWidth: 1, borderColor: '#2a2a2a', borderRadius: 16, paddingHorizontal: 13, paddingVertical: 8 },
  chipOn: { backgroundColor: '#e6e6e6', borderColor: '#e6e6e6' },
  chipText: { color: '#c9c9c9', fontSize: 14 },
  chipTextOn: { color: '#000', fontWeight: '600' },
  input: { color: C.text, fontSize: 15, backgroundColor: '#141414', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 11 },
  btn: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#2a2a2a',
    borderRadius: 10,
    paddingHorizontal: 14,
    minHeight: 44,
  },
  btnBright: { backgroundColor: '#fff', borderColor: '#fff' },
  btnText: { fontSize: 14.5, fontWeight: '600' },
  link: { color: '#c9c9c9', fontSize: 12.5, fontFamily: 'monospace', backgroundColor: '#141414', borderRadius: 8, padding: 10 },
  code: { color: '#fff', fontSize: 32, fontWeight: '700', letterSpacing: 4, textAlign: 'center' },
  when: { color: '#7d7d7d', fontSize: 12 },
  logRow: { borderBottomWidth: 1, borderBottomColor: '#1a1a1a', paddingBottom: 10, gap: 3 },
  logText: { color: '#b5b5b5', fontSize: 14 },
});
