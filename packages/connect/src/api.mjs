// Talking to Longtable. The connection has no login: it uses the public key and proves itself with its device token,
// and the only things it can call are the pairing and runner functions.

export async function fetchConfig(app) {
  const res = await fetch(new URL("/api/connect/config", app));
  if (!res.ok) throw new Error(`Longtable at ${app} did not answer (${res.status})`);
  return res.json();
}

// Waits before each new try of a call cancelled for time.
const RETRIES = (process.env.LONGTABLE_RETRY_MS || "700,2000,5000").split(",").map(Number);

export function client({ supabaseUrl, publishableKey }) {
  // Where Longtable's own storage is, so an attachment is only ever fetched from there.
  rpc.base = supabaseUrl;
  // And the public key, so a helper it starts (the approval server of a full Claude Code run) can reach Longtable too.
  rpc.key = publishableKey;
  return rpc;
  // A call the database cancelled for taking too long (it allows 3 seconds) was rolled back whole, so nothing of it
  // was kept and sending it again is safe. Under load such cancels come in bursts; a listener's decision or an
  // answer lost to one used to be gone for good (a question was closed as silent). Tried again a few times.
  async function rpc(fn, args) {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`${supabaseUrl}/rest/v1/rpc/${fn}`, {
        method: "POST",
        headers: { apikey: publishableKey, "Content-Type": "application/json" },
        body: JSON.stringify(args),
      });
      const text = await res.text();
      let body;
      try { body = text ? JSON.parse(text) : null; } catch { body = text; }
      if (res.ok) return body;
      if (body?.code === "57014" && attempt < RETRIES.length) { await new Promise((r) => setTimeout(r, RETRIES[attempt])); continue; }
      throw new Error(body?.message || `Longtable said no (${res.status})`);
    }
  }
}
