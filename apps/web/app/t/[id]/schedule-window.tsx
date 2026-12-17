"use client";

import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Select } from "@/components/select";
import { useClosing, useEscape } from "@/components/use-escape";
import { readWhen, sayNext, sayRepeat, type Repeat } from "@/lib/schedule-words.mjs";
import styles from "./room.module.css";

type Scheduled = { id: string; chat: string; words: string; repeat: Repeat; at_time: string | null; weekday: number | null; next_at: string | null; paused: boolean; runs: number };

const REPEATS = [
  { value: "once", label: "Once" },
  { value: "hourly", label: "Every hour" },
  { value: "daily", label: "Every day" },
  { value: "weekdays", label: "Every weekday" },
  { value: "weekly", label: "Every week" },
];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((label, i) => ({ value: String(i), label }));
const pad = (n: number) => String(n).padStart(2, "0");
const localInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

// Asking later, or again and again, as Claude Code's scheduled tasks: the request is said as you, in this chat, at the
// time picked in your own time zone, while your own Claude is on. Below it, every one you have at this table.
export function ScheduleWindow({ supabase, table, chat, chatName, said, onClose, onNotice }: {
  supabase: SupabaseClient; table: string; chat: string; chatName: string; said: string;
  onClose: () => void; onNotice: (words: string) => void;
}) {
  const [shut, close] = useClosing(onClose);
  useEscape(close);
  const first = readWhen(said);
  const [words, setWords] = useState(first.words);
  const [repeat, setRepeat] = useState<Repeat>(first.repeat);
  const [at, setAt] = useState(localInput(first.at ?? new Date(Date.now() + 36e5)));
  const [time, setTime] = useState(first.repeat === "hourly" ? "09:00" : first.at_time ?? "09:00");
  const [minute, setMinute] = useState(first.repeat === "hourly" ? Number((first.at_time ?? "00:00").slice(3)) : 0);
  const [weekday, setWeekday] = useState(String(first.weekday ?? 1));
  const [list, setList] = useState<Scheduled[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");

  const read = useCallback(async () => {
    const { data, error } = await supabase.rpc("my_schedules", { t: table });
    if (error) { console.warn("[schedules] could not read them:", error.code); return; }
    setList((data ?? []) as Scheduled[]);
  }, [supabase, table]);
  useEffect(() => { read(); }, [read]);

  const save = async () => {
    setProblem("");
    if (!words.trim()) { setProblem("Say what to ask."); return; }
    setSaving(true);
    const { error } = await supabase.rpc("add_schedule", {
      c: chat, words: words.trim(), rep: repeat,
      at: repeat === "once" ? new Date(at).toISOString() : null,
      at_time: repeat === "once" ? null : repeat === "hourly" ? `00:${pad(Math.max(0, Math.min(59, minute)))}` : time,
      weekday: repeat === "weekly" ? Number(weekday) : null,
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    setSaving(false);
    if (error) { setProblem(error.message || "That did not save. Try again."); return; }
    onNotice(repeat === "once" ? "Scheduled. It is asked as you at that time, while your Claude is on." : "Scheduled. It is asked as you each time, while your Claude is on.");
    setWords("");
    read();
  };
  const pause = async (s: Scheduled) => {
    const { error } = await supabase.rpc("set_schedule_paused", { s: s.id, paused: !s.paused });
    if (error) onNotice("That did not change. Try again.");
    read();
  };
  const remove = async (s: Scheduled) => {
    setList((prev) => prev?.filter((x) => x.id !== s.id) ?? prev);
    const { error } = await supabase.rpc("delete_schedule", { s: s.id });
    if (error) { onNotice("That was not deleted. Try again."); read(); }
  };

  return (
    <div className={`${styles.modalBack} ${shut ? styles.closing : ""}`} onClick={close}>
      <div className={`${styles.modal} ${styles.scheduleWindow}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Scheduled requests" data-testid="schedule-window">
        <div className={styles.modalTitle}>Ask later, or again and again</div>
        <p className="note" style={{ margin: "4px 0 14px" }}>Asked as you in #{chatName}, while your Claude is on. If your computer is off then, it runs when it is back.</p>
        <div className={styles.setupLabel}>What to ask</div>
        <textarea className="field" rows={3} value={words} onChange={(e) => setWords(e.target.value)} maxLength={2000} data-testid="schedule-words" placeholder="Check the build and tell me what broke" />
        <div className={styles.scheduleWhen}>
          <Select value={repeat} options={REPEATS} onChange={(v) => setRepeat(v as Repeat)} label="When" />
          {repeat === "once" && <input className="field" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} data-testid="schedule-at" aria-label="Date and time" />}
          {repeat === "weekly" && <Select value={weekday} options={DAYS} onChange={setWeekday} label="Day" />}
          {(repeat === "daily" || repeat === "weekdays" || repeat === "weekly") && <input className="field" type="time" value={time} onChange={(e) => setTime(e.target.value)} data-testid="schedule-time" aria-label="Time" />}
          {repeat === "hourly" && <label className={styles.scheduleMinute}>at minute <input className="field" type="number" min={0} max={59} value={minute} onChange={(e) => setMinute(Number(e.target.value))} aria-label="Minute past the hour" /></label>}
        </div>
        {problem && <div className="note" role="status" style={{ color: "var(--danger, #b42318)" }}>{problem}</div>}
        <div className={styles.modalActions}>
          <button type="button" className="btn btn-quiet" onClick={close}>Close</button>
          <button type="button" className="btn" onClick={save} disabled={saving || !words.trim()} data-testid="schedule-save">Schedule</button>
        </div>
        {list && list.length > 0 && (
          <div className={styles.scheduleList} data-testid="schedule-list">
            <div className={styles.setupLabel}>Yours at this table</div>
            {list.map((s) => (
              <div key={s.id} className={styles.scheduleRow} data-testid="schedule-row" data-paused={s.paused || undefined}>
                <div className={styles.scheduleText}>
                  <div className={styles.scheduleWords}>{s.words}</div>
                  <div className="note">
                    {sayRepeat(s)} · #{s.chat}
                    {s.paused ? " · paused" : s.next_at ? ` · next ${sayNext(s.next_at)}` : null}
                  </div>
                </div>
                {s.repeat !== "once" && <button type="button" className="btn btn-quiet" onClick={() => pause(s)} data-testid="schedule-pause">{s.paused ? "Resume" : "Pause"}</button>}
                <button type="button" className="btn btn-quiet" onClick={() => remove(s)} data-testid="schedule-delete">Delete</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
