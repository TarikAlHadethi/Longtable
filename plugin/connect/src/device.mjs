// This computer, linked once to its person's Longtable account (by the Longtable extension in Claude). The person
// then picks, per table, which environment their AI works in; the computer picks those placements up here and each
// becomes an ordinary per-table connection, with its own token, kept beside any made the older way.

import { client, fetchConfig } from "./api.mjs";
import { findEnvironments, makeEnvironment, reported } from "./environments.mjs";
import { freshCopy, resolveSource } from "./repo.mjs";
import { existsSync } from "node:fs";
import { forgetSecret, loadSecret, log, readConfig, saveSecret, secretPath, writeConfig } from "./store.mjs";

export const DEVICE_SECRET = "device";
const LABEL = { win32: "Windows computer", darwin: "Mac", linux: "Linux computer" }[process.platform] || "computer";

// Asked every few seconds, so only whether the file is there (reading it decrypts it).
export const isLinked = () => existsSync(secretPath(DEVICE_SECRET));

// Ask Longtable for a link code, show the person the page that links this computer to their account, and wait for
// their yes. `open` shows the page (their browser); `wait` is how long to wait for the yes.
export async function linkDevice({ app, open, say = () => {}, wait = 15 * 60 * 1000 }) {
  const cfg = await fetchConfig(app);
  const rpc = client(cfg);
  const { code, secret } = await rpc("device_link_start", { device_label: LABEL });
  const url = new URL("/link", app);
  url.searchParams.set("code", code);
  open(url.href);
  say(`Waiting for you to link this computer at ${url.href}`);
  for (const end = Date.now() + wait; Date.now() < end;) {
    await new Promise((r) => setTimeout(r, 2000));
    let r;
    try { r = await rpc("device_link_poll", { secret }); } catch (e) { log(`link: ${e.message}`); continue; }
    if (r?.status === "expired") break;
    if (r?.status === "linked") {
      saveSecret(DEVICE_SECRET, r.token);
      const config = readConfig();
      writeConfig({ ...config, app, supabaseUrl: cfg.supabaseUrl, publishableKey: cfg.publishableKey, device: { id: r.device_id, name: r.name || null } });
      log(`linked this computer to ${r.name || "its person"}'s Longtable account`);
      return r;
    }
  }
  return null;
}

// Where a placement works on this computer: the environment's folder, or a new one made for it.
function folderOf(place, envs, config) {
  if (String(place.env_id || "").startsWith("new:")) {
    const made = config.made || {};
    if (made[place.env_id]) return made[place.env_id];
    const folder = makeEnvironment(place.env_id.slice(4), envs);
    config.made = { ...made, [place.env_id]: folder };
    log(`made a new environment for "${place.table_name}"`);
    return folder;
  }
  return envs.find((e) => e.id === place.env_id)?.path || null;
}

// Check in: say which environments this computer has, take up any new placement (a token handed over once), and
// let go of the ones a table took away. Returns the connections added and the tables dropped.
let deviceToken = null;
export async function syncDevice(rpc, { version } = {}) {
  // Held after the first read: reading it decrypts it, and this runs every few seconds.
  const token = (deviceToken ??= loadSecret(DEVICE_SECRET));
  if (!token) return { added: [], dropped: [] };
  const config = readConfig();
  const envs = findEnvironments(Object.values(config.made || {}));
  const res = await rpc("device_hello", { token, environments: reported(envs), version: version || null });
  const places = res?.places || [];
  const added = [];
  for (const p of places) {
    if (!p.token) continue;
    const folder = folderOf(p, envs, config);
    if (!folder) { log(`tripwire: "${p.table_name}" was placed in an environment this computer no longer has`); continue; }
    let source = null;
    if (p.role !== "client") { try { source = resolveSource(folder); } catch { source = null; } }
    saveSecret(`device-${p.table_id}-${p.kind}`, p.token);
    config.connections = (config.connections || []).filter((c) => c.table_id !== p.table_id);
    const entry = { table_id: p.table_id, kind: p.kind, table_name: p.table_name, member_name: p.member_name, role: p.role,
      source, folder, model: null, connection_id: p.connection_id, by_device: true };
    config.connections.push(entry);
    if (source) { try { freshCopy(p.table_id, source); } catch (e) { log(`could not copy "${p.table_name}"'s code yet: ${e.message}`); } }
    added.push(entry);
    log(`placed at "${p.table_name}" for ${p.member_name}, working in ${p.env_name || "a new environment"}`);
  }
  const live = new Set(places.map((p) => p.connection_id));
  const dropped = (config.connections || []).filter((c) => c.by_device && !live.has(c.connection_id));
  for (const c of dropped) forgetSecret(`device-${c.table_id}-${c.kind}`);
  config.connections = (config.connections || []).filter((c) => !dropped.includes(c));
  if (added.length || dropped.length) writeConfig(config);
  return { added, dropped };
}

// Unlinked from Longtable (or the extension removed): forget the device and the tables it brought.
export function forgetDevice() {
  const config = readConfig();
  deviceToken = null;
  forgetSecret(DEVICE_SECRET);
  for (const c of (config.connections || []).filter((x) => x.by_device)) forgetSecret(`device-${c.table_id}-${c.kind}`);
  writeConfig({ ...config, device: undefined, connections: (config.connections || []).filter((x) => !x.by_device) });
}
