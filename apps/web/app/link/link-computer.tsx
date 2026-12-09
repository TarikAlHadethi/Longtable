"use client";

import { useState } from "react";
import { Grow } from "@/components/grow";
import { browserClient } from "@/lib/supabase/browser";
import s from "@/components/auth.module.css";

// One yes. The computer that asked picks up its own key with a secret only it holds, so this page never sees one.
export function LinkComputer({ code }: { code: string }) {
  const [state, setState] = useState<"ask" | "busy" | "done" | "no">("ask");
  const [error, setError] = useState("");

  async function link() {
    setState("busy");
    setError("");
    const { error } = await browserClient().rpc("device_link_claim", { code });
    if (error) { setState("ask"); return setError(error.message); }
    setState("done");
  }

  return (
    <Grow>
      {state === "done" ? (
        <div className={s.choices} data-testid="linked">
          <p className={s.lead}>Linked. Open a table and pick where your AI works.</p>
          <a className="btn" href="/start">Your tables</a>
        </div>
      ) : state === "no" ? (
        <div className={s.choices}>
          <p className={s.lead}>Nothing was linked. You can close this tab.</p>
        </div>
      ) : (
        <div className={s.choices}>
          <p className={s.lead} style={{ fontSize: 15 }}>Only link it if you just added Longtable to Claude on this computer yourself.</p>
          {error && <p role="status" className="error">{error}</p>}
          <div className={s.row} style={{ justifyContent: "flex-start", alignItems: "center" }}>
            <button className="btn" onClick={link} disabled={state === "busy"} data-testid="link-yes">Link this computer</button>
            <button className={s.quiet} onClick={() => setState("no")}>Not mine</button>
          </div>
        </div>
      )}
    </Grow>
  );
}
