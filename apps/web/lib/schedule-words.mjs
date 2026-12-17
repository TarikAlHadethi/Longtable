// Reading when out of "/schedule every day at 9am check the build": the window opens with it filled in, and the
// person checks it before anything is kept. Only plain, common ways of saying a time; anything else is left in the words
// and the window starts on "Once", for them to pick.

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const DAY = `(${DAYS.join("|")}|sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)`;
const TIME = String.raw`(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?`;
const dayIndex = (w) => DAYS.findIndex((d) => d.startsWith(w.toLowerCase().slice(0, 3)));

// "9", "9am", "9:30 pm", "21:00" as hours and minutes, or null for something that is not a time of day.
function clock(h, m, half) {
  let hour = Number(h);
  const min = m ? Number(m) : 0;
  if (min > 59) return null;
  const p = (half || "").replace(/\./g, "").toLowerCase();
  if (p) { if (hour < 1 || hour > 12) return null; if (p === "pm" && hour < 12) hour += 12; if (p === "am" && hour === 12) hour = 0; }
  else if (hour > 23) return null;
  return { hour, min };
}
const hhmm = ({ hour, min }) => `${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
const tidy = (s) => s.replace(/\s{2,}/g, " ").replace(/^[\s,:;-]+|[\s,;-]+$/g, "").replace(/^(to|and)\s+/i, "").trim();

export function readWhen(text, now = new Date()) {
  const said = String(text || "");
  const take = (re) => { const m = said.match(re); return m ? { m, rest: tidy(said.replace(m[0], " ")) } : null; };
  let got;

  if ((got = take(new RegExp(String.raw`\b(?:every|each)\s+hour\b(?:\s+at\s+:?(\d{1,2}))?`, "i")))) {
    const min = got.m[1] ? Math.min(59, Number(got.m[1])) : 0;
    return { repeat: "hourly", at_time: hhmm({ hour: 0, min }), words: got.rest };
  }
  if ((got = take(new RegExp(String.raw`\b(?:every\s+(?:week\s?day|workday)|on\s+weekdays|weekdays)\b(?:\s+at\s+${TIME})?`, "i")))) {
    const c = got.m[1] ? clock(got.m[1], got.m[2], got.m[3]) : { hour: 9, min: 0 };
    if (c) return { repeat: "weekdays", at_time: hhmm(c), words: got.rest };
  }
  if ((got = take(new RegExp(String.raw`\b(?:every|each)\s+${DAY}s?\b(?:\s+at\s+${TIME})?`, "i")))) {
    const c = got.m[2] ? clock(got.m[2], got.m[3], got.m[4]) : { hour: 9, min: 0 };
    if (c) return { repeat: "weekly", weekday: dayIndex(got.m[1]), at_time: hhmm(c), words: got.rest };
  }
  if ((got = take(new RegExp(String.raw`\b(?:every\s+(?:day|morning|evening|night)|daily)\b(?:\s+at\s+${TIME})?`, "i")))) {
    const word = got.m[0].toLowerCase();
    const fallback = /evening/.test(word) ? { hour: 18, min: 0 } : /night/.test(word) ? { hour: 21, min: 0 } : { hour: 9, min: 0 };
    const c = got.m[1] ? clock(got.m[1], got.m[2], got.m[3]) : fallback;
    if (c) return { repeat: "daily", at_time: hhmm(c), words: got.rest };
  }
  if ((got = take(/\bin\s+(\d{1,3})\s*(minutes?|mins?|hours?|hrs?|days?)\b/i))) {
    const n = Number(got.m[1]);
    const unit = got.m[2].toLowerCase();
    const ms = unit.startsWith("d") ? 864e5 : unit.startsWith("h") ? 36e5 : 6e4;
    if (n > 0) return { repeat: "once", at: new Date(now.getTime() + n * ms), words: got.rest };
  }
  if ((got = take(new RegExp(String.raw`\b(?:(today|tonight|tomorrow)|(?:on\s+)?${DAY})?\s*at\s+${TIME}`, "i")))) {
    const c = clock(got.m[3], got.m[4], got.m[5]);
    if (c && (got.m[1] || got.m[2] || got.m[5] || got.m[4])) {
      const at = new Date(now);
      at.setHours(c.hour, c.min, 0, 0);
      const when = (got.m[1] || "").toLowerCase();
      if (when === "tomorrow") at.setDate(at.getDate() + 1);
      else if (got.m[2]) { const want = dayIndex(got.m[2]); let add = (want - at.getDay() + 7) % 7; if (add === 0 && at <= now) add = 7; at.setDate(at.getDate() + add); }
      else if (at <= now) at.setDate(at.getDate() + 1);
      return { repeat: "once", at, words: got.rest };
    }
  }
  return { repeat: "once", at: null, words: tidy(said) };
}

// How a scheduled request is said back: "Every weekday at 9:00 am", "Every Monday at 6:30 pm", "Once".
export function sayRepeat(s) {
  const t = s.at_time ? twelve(s.at_time) : "";
  if (s.repeat === "hourly") return `Every hour at :${(s.at_time || "00:00").slice(3)}`;
  if (s.repeat === "daily") return `Every day at ${t}`;
  if (s.repeat === "weekdays") return `Every weekday at ${t}`;
  if (s.repeat === "weekly") return `Every ${DAYS[s.weekday ?? 1][0].toUpperCase()}${DAYS[s.weekday ?? 1].slice(1)} at ${t}`;
  return "Once";
}
export function twelve(time) {
  const [h, m] = String(time).split(":").map(Number);
  return `${h % 12 || 12}:${String(m || 0).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

// When it next runs, said ahead: "today at 5:30 pm", "tomorrow at 9:00 am", "Monday at 9:00 am", "Jan 5 at 9:00 am".
export function sayNext(iso, now = new Date()) {
  const d = new Date(iso);
  const at = twelve(`${d.getHours()}:${d.getMinutes()}`);
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(d) - day(now)) / 864e5);
  if (days <= 0) return `today at ${at}`;
  if (days === 1) return `tomorrow at ${at}`;
  if (days < 7) return `${DAYS[d.getDay()][0].toUpperCase()}${DAYS[d.getDay()].slice(1)} at ${at}`;
  return `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })} at ${at}`;
}
