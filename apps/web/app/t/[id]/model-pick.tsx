"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { AiKind } from "@/components/ai-logo";
import { Arrow, Check } from "@/components/icons";
import { roomAround } from "@/components/room-around";
import { EFFORT_LEVELS } from "@/lib/slash.mjs";
import panels from "./panels.module.css";
import s from "./model-pick.module.css";

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

// "claude-opus-5-5" reads as "Opus 5.5", "opus" as "Opus"; anything unfamiliar is shown as it came.
export function prettyModel(model?: string | null): string | null {
  if (!model || /default/i.test(model)) return null;
  const name = model.replace(/^claude-/, "").replace(/-\d{8}$/, "");
  const m = name.match(/^([a-z]+)-(\d+)(?:-(\d+))?$/);
  if (m) return `${cap(m[1])} ${m[2]}${m[3] ? `.${m[3]}` : ""}`;
  return /^[a-z]+$/.test(name) ? cap(name) : model;
}

// What a person's Claude runs when they picked nothing: the connection asks Claude Code for its newest Opus.
export const AUTOMATIC_CLAUDE = "Opus 5.6";

// Claude's models as Claude's own menu lays them out: the newest of each family (the first is the default), and the older
// ones under More models. Claude Code does not say which of them a person's plan may use, so this is kept by hand;
// picking one a plan lacks makes that answer fail with a plain message.
const CLAUDE_NEWEST = ["claude-opus-5-6", "claude-fable-5-2", "claude-sonnet-5-6", "claude-haiku-5-5"];
const CLAUDE_MORE = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-1", "claude-haiku-4-5", "claude-sonnet-5", "claude-opus-5", "claude-fable-5",
  "claude-opus-4-8", "claude-opus-4-7", "claude-opus-4-6"];

export const effortName = (level: string) => (level === "xhigh" ? "Extra" : cap(level));
// What an AI's speed settings are, and how they change; left out where they have a place of their own.
export type Speed = { effort: string; ultracode?: boolean; onEffort: (level: string) => void; onUltracode?: (on: boolean) => void };

// The room the list can need below the words.
const MENU_ROOM = 290;
type Side = "effort" | "more";

// The model an AI runs, as words. For someone who may change it, the words gain a soft box the moment the pointer is
// over them; a click opens the newest models, with Effort and the older models each in a menu beside the list.
export function ModelPick({ kind, value, text, reported = [], className, canPick, centre = false, testid = "model-pick", onPick, speed }: {
  kind: AiKind;
  value: string;
  text: string;
  reported?: string[];
  className: string;
  canPick: boolean;
  centre?: boolean;
  testid?: string;
  onPick: (model: string) => void;
  speed?: Speed;
}) {
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<Side | null>(null);
  // Downward when there is room under the words and upward when there is not; to the left when the right is too close.
  const [place, setPlace] = useState({ up: false, right: false });
  const [sideAt, setSideAt] = useState({ top: 0, left: false });
  const ref = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const beside = useRef<HTMLDivElement>(null);
  const rows = useRef<Record<string, HTMLButtonElement | null>>({});
  const leaving = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  useEffect(() => { if (!open) setSide(null); }, [open]);
  useEffect(() => () => { if (leaving.current) clearTimeout(leaving.current); }, []);
  // The menu beside starts level with its line, and moves up as far as it must to stay in sight.
  useLayoutEffect(() => {
    const list = menu.current, box = beside.current, row = side && rows.current[side];
    if (!list || !box || !row) return;
    const at = list.getBoundingClientRect();
    const scale = at.height / list.offsetHeight || 1;
    const seen = roomAround(list);
    const lowest = Math.max(list.offsetHeight, (seen.bottom - at.top) / scale - 8) - box.offsetHeight - 1;
    const highest = (seen.top - at.top) / scale + 8;
    setSideAt({ top: Math.max(highest, Math.min(row.offsetTop - 7, lowest)), left: at.right + box.offsetWidth * scale > seen.right - 4 && at.left - box.offsetWidth * scale > seen.left });
  }, [side]);

  const claude = kind === "claude";
  const first = claude ? CLAUDE_NEWEST : reported;
  if (!canPick || first.length === 0) return <div className={className} key={text}>{text}</div>;
  // The default is kept as no pick at all, so it moves on by itself when a newer one comes out. An older pick may be a
  // family's short name ("sonnet"): that is its newest.
  const kept = (id: string) => (claude && id === CLAUDE_NEWEST[0] ? "" : id);
  const on = (id: string) => kept(id) === value || id === value || (claude && !!value && CLAUDE_NEWEST.includes(id) && id.startsWith(`claude-${value}-`));
  const pick = (id: string) => { setOpen(false); if (!on(id)) onPick(kept(id)); };
  const show = (next: Side) => { if (leaving.current) clearTimeout(leaving.current); setSide(next); };
  // A moment's grace, so crossing other lines on the way to the menu beside does not close it.
  const leave = () => { if (leaving.current) clearTimeout(leaving.current); leaving.current = setTimeout(() => setSide(null), 220); };
  const tick = (is: boolean) => <span className={`${s.tick} ${is ? s.tickOn : ""}`}><Check size={15} stroke={2.6} /></span>;
  const model = (id: string, i: number) => (
    <button key={id} type="button" role="menuitemradio" aria-checked={on(id)} data-model={id} className={s.item} style={{ "--i": i } as React.CSSProperties} onClick={() => pick(id)}>
      <span className={s.words}>{prettyModel(id) ?? id}{claude && id === CLAUDE_NEWEST[0] && <em className={s.tag}>Default</em>}</span>
      {tick(on(id))}
    </button>
  );
  const opener = (id: Side, words: string, now: string | null, i: number) => (
    <button ref={(el) => { rows.current[id] = el; }} type="button" role="menuitem" aria-haspopup="menu" aria-expanded={side === id} data-side={id}
      className={`${s.item} ${side === id ? s.itemOn : ""}`} style={{ "--i": i } as React.CSSProperties} onMouseEnter={() => show(id)} onClick={() => show(id)}>
      <span>{words}</span>
      <span className={s.now}>{now}<Arrow size={14} /></span>
    </button>
  );

  return (
    <span className={`${s.wrap} ${centre ? s.centre : ""}`} ref={ref}>
      <button type="button" className={`${className} ${s.pick} ${open ? s.pickOpen : ""}`} aria-haspopup="menu" aria-expanded={open}
        data-testid={testid} onClick={() => {
          if (!open && ref.current) {
            const at = ref.current.getBoundingClientRect(), seen = roomAround(ref.current);
            setPlace({ up: seen.bottom - at.bottom < MENU_ROOM && at.top - seen.top > seen.bottom - at.bottom, right: at.left + 260 > seen.right });
          }
          setOpen(!open);
        }}>
        <span key={text} className={s.pickText}>{text}</span>
      </button>
      {open && (
        <div ref={menu} className={`${s.menu} ${place.up ? s.menuUp : ""} ${place.right ? s.menuRight : ""}`} role="menu" aria-label="Choose a model">
          <div className={s.group} onMouseEnter={leave}>
            {!claude && (
              <button type="button" role="menuitemradio" aria-checked={!value} data-model="auto" className={s.item} style={{ "--i": 0 } as React.CSSProperties} onClick={() => { setOpen(false); if (value) onPick(""); }}>
                <span>Automatic</span>{tick(!value)}
              </button>
            )}
            {first.map((id, i) => model(id, i + (claude ? 0 : 1)))}
          </div>
          {speed && <><hr className={s.rule} />{opener("effort", "Effort", effortName(speed.effort), first.length + 1)}</>}
          {claude && <><hr className={s.rule} />{opener("more", "More models", null, first.length + 2)}</>}
          {side && (
            <div ref={beside} className={`${s.side} ${sideAt.left ? s.sideLeft : ""}`} style={{ "--top": `${sideAt.top}px` } as React.CSSProperties} onMouseEnter={() => show(side)} data-testid={`side-${side}`}>
              <div className={s.sideMenu} role="menu" aria-label={side === "effort" ? "Effort" : "More models"}>
                <div className={`${s.sideList} ${side === "effort" ? s.effort : ""}`} key={side}>
                  {side === "more" && CLAUDE_MORE.map((id, i) => model(id, i))}
                  {side === "effort" && speed && <>
                    <p className={s.note}>Higher effort means more thorough answers, but takes longer and uses your limits faster.</p>
                    {EFFORT_LEVELS.map((level) => (
                      <button key={level} type="button" role="menuitemradio" aria-checked={speed.effort === level} data-effort={level} className={s.item}
                        onClick={() => { setOpen(false); if (speed.effort !== level) speed.onEffort(level); }}>
                        <span className={s.words}>{effortName(level)}{level === "medium" && <em className={s.tag}>Recommended</em>}
                          {level === "max" && claude && <em className={`${s.tag} ${s.warn}`}>5× or more usage</em>}</span>
                        {tick(speed.effort === level)}
                      </button>
                    ))}
                    {speed.onUltracode && <>
                      <hr className={s.rule} />
                      <label className={s.ultra}>
                        <span><b>Ultracode</b><span>Big coding tasks. Claude splits the work between helpers. Uses a lot more of your plan.</span></span>
                        <input type="checkbox" className={panels.switch} checked={!!speed.ultracode} onChange={(e) => speed.onUltracode?.(e.target.checked)} data-testid="ultracode" />
                      </label>
                    </>}
                  </>}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </span>
  );
}
