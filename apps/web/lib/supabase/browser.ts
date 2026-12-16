"use client";

import { createBrowserClient } from "@supabase/ssr";

let client: ReturnType<typeof createBrowserClient> | null = null;

// One client per tab, so the live connection and the sign-in are shared.
export function browserClient() {
  if (!client) {
    client = createBrowserClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      // The live connection's heartbeat runs in a worker: a minimized or hidden tab slows its own timers to once a
      // minute, which let the connection drop, so nothing arrived (no sound, no notice) until the tab came back.
      { realtime: { worker: true } },
    );
  }
  return client;
}
