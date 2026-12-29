"use client";

import { useEffect, useRef, useState } from "react";
import { useEscape } from "@/components/use-escape";
import { Grow } from "@/components/grow";
import { Arrow, Check, Copy, DownloadIcon, Folder, Plus, TerminalIcon } from "@/components/icons";
import { AiLogo } from "@/components/ai-logo";
import { browserClient } from "@/lib/supabase/browser";
import s from "./connect.module.css";

const PLUGIN_LINE = "/plugin install longtable --marketplace TarikAlHadethi/Longtable";

type Env = { id: string; name: string; where: string; git: boolean; at: string };
type Device = { id: string; label: string; environments: Env[]; online: boolean; last_seen: string | null };

// Where should it work? Your AI runs from Claude on your own computer: linked once (the Longtable plugin in Claude
// Code, or the extension in the Claude app), then each table only asks which of your Claude Code environments it works in, or makes a new one.
// With nothing linked yet, it shows how to add Longtable to Claude and waits for the computer to appear.
export function WhereWindow({ tableId, mine, onClose, onOlderWay }: {
  tableId: string;
  // This person's AI at the table now, from the room's live list of connections.
  mine: { id: string; online: boolean } | null;
  onClose: () => void;
  onOlderWay: () => void;
}) {
  useEscape(onClose);
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [added, setAdded] = useState(false);
  const [copied, setCopied] = useState(false);
  // The connection the pick made: ready once the computer has taken it up (it shows as on).
  const [made, setMade] = useState<string | null>(null);
  const ready = !!made && mine?.id === made && mine.online;
  const alive = useRef(true);

  // Read now, and every few seconds while there is nothing to pick from (the extension is being added) or a pick is
  // on its way to the computer.
  useEffect(() => {
    alive.current = true;
    const read = async () => {
      const { data, error } = await browserClient().rpc("my_devices");
      if (!alive.current) return;
      if (error) return setError("Your computers could not be read just now.");
      setDevices((data ?? []) as Device[]);
    };
    read();
    const t = setInterval(read, 3000);
    return () => { alive.current = false; clearInterval(t); };
  }, []);

  async function place(device: string, env: string) {
    setError("");
    setPicked(env);
    const { data, error } = await browserClient().rpc("place_ai", { t: tableId, device, env });
    if (error) { setPicked(null); setError(error.message); return; }
    setMade(data as string);
  }

  // The plugin is added by one line typed in Claude Code (from the repository's own marketplace until it is listed in
  // Anthropic's directory), so pressing the tile copies it.
  async function addPlugin() {
    setAdded(true);
    try { await navigator.clipboard.writeText(PLUGIN_LINE); setCopied(true); }
    catch (e) { console.warn("[where] the browser refused to copy:", (e as Error).name); }
  }

  async function unlink(device: string) {
    setError("");
    const { error } = await browserClient().rpc("unlink_device", { device });
    if (error) return setError(error.message);
    setDevices((prev) => (prev ?? []).filter((d) => d.id !== device));
  }

  const many = (devices?.length ?? 0) > 1;
  return (
    <div className={s.back} onClick={onClose}>
      <div className={s.modal} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Where should it work?" data-testid="where-window">
        {ready ? (
          <div className={s.done} data-testid="where-ready">
            <span className={s.doneLogo}><AiLogo kind="claude" size={44} /><i><Check size={13} stroke={3} /></i></span>
            <div className={s.title}>Your Claude is here</div>
            <p className={s.lead}>It answers you whenever your computer is on, and nobody else.</p>
            <button className="btn" onClick={onClose}>Done</button>
          </div>
        ) : devices === null ? (
          <div className={s.title}>Where should it work?</div>
        ) : devices.length === 0 ? (
          <Grow>
            <div className={s.steps} data-testid="where-add">
              <div className={s.title}>Connect your AI</div>
              <p className={s.lead}>Your AI works from Claude Code on this computer, on your own plan. Add Longtable once and every table can use it.</p>
              <div className={s.ways}>
                <button type="button" className={s.way} onClick={() => addPlugin()} style={{ "--i": 0 } as React.CSSProperties} data-testid="add-plugin">
                  <span className={s.wayIcon}>{copied ? <Check size={18} /> : <TerminalIcon size={18} />}</span>
                  <span className={s.wayText}><b>Add Longtable to Claude Code</b><em>{copied ? "Copied: paste it into Claude Code and press Enter" : PLUGIN_LINE}</em></span>
                  <span className={s.wayGo}><Copy size={16} /></span>
                </button>
                <a className={s.way} href="/longtable.mcpb" download onClick={() => setAdded(true)} style={{ "--i": 1 } as React.CSSProperties} data-testid="add-extension">
                  <span className={s.wayIcon}><DownloadIcon size={18} /></span>
                  <span className={s.wayText}><b>Or add it to the Claude app</b><em>Open the file, then press Install in Claude</em></span>
                  <span className={s.wayGo}><Arrow size={17} /></span>
                </a>
              </div>
              {added && (
                <div className={s.waiting} role="status">
                  <i className={s.spin} />
                  <span>Waiting for Claude. Once it is added, start Claude Code and your browser asks you to link this computer.</span>
                </div>
              )}
              {!added && <p className={s.lead}>Added it already, or no Node.js on this computer? Tell Claude Code "set up Longtable".</p>}
              <button type="button" className={s.link} onClick={onOlderWay}>Use ChatGPT, or connect the older way</button>
            </div>
          </Grow>
        ) : (
          <Grow>
            <div className={s.steps}>
              <div className={s.title}>Where should it work?</div>
              {devices.map((d) => (
                <div key={d.id} className={s.steps}>
                  {many && <div className={s.stepsTitle}>{d.label || "Your computer"}{d.online ? "" : ", off right now"}</div>}
                  {!many && !d.online && <p className={s.lead}>Your computer looks off right now. Pick anyway and it starts there when it is back.</p>}
                  <div className={s.ways} data-testid="where-list">
                    {d.environments.map((e, i) => (
                      <button key={e.id} className={s.way} onClick={() => place(d.id, e.id)} disabled={!!picked} style={{ "--i": i } as React.CSSProperties} data-testid="where-env">
                        <span className={s.wayIcon}><Folder size={18} /></span>
                        <span className={s.wayText}><b>{e.name}</b><em>{e.where}</em></span>
                        <span className={s.wayGo}>{picked === e.id ? <i className={s.spin} /> : <Arrow size={17} />}</span>
                      </button>
                    ))}
                    {naming === d.id ? (
                      <form className={s.repoRow} onSubmit={(ev) => { ev.preventDefault(); if (name.trim()) place(d.id, `new:${name.trim()}`); }}>
                        <input className="field" value={name} onChange={(ev) => setName(ev.target.value)} autoFocus placeholder="Its name" maxLength={60} aria-label="The new environment's name" />
                        <button className="btn" disabled={!name.trim() || !!picked}>{picked?.startsWith("new:") ? "Making…" : "Make it"}</button>
                      </form>
                    ) : (
                      <button className={s.way} onClick={() => { setNaming(d.id); setName(""); }} disabled={!!picked} data-testid="where-new">
                        <span className={s.wayIcon}><Plus size={18} /></span>
                        <span className={s.wayText}><b>New environment</b><em>A new folder for this table</em></span>
                        <span className={s.wayGo}><Arrow size={17} /></span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {picked && (
                <div className={s.waiting} role="status">
                  <i className={s.spin} />
                  <span>Your computer is getting it ready.</span>
                </div>
              )}
              {!picked && (
                <div className={s.repoLine}>
                  <span>{devices.length === 1 ? `Linked: your ${devices[0].label || "computer"}` : `${devices.length} computers linked`}</span>
                  {devices.map((d) => (
                    <button key={d.id} type="button" className={s.link} onClick={() => unlink(d.id)} data-testid="unlink-device">
                      {devices.length === 1 ? "Unlink" : `Unlink the ${d.label || "computer"}`}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </Grow>
        )}
        {error && <div className="error">{error}</div>}
        {!ready && <div className={s.actions}><button className="btn btn-quiet" onClick={onClose} data-testid="where-not-now">Not now</button></div>}
      </div>
    </div>
  );
}
