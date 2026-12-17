// Reading when out of "/schedule ..." (apps/web/lib/schedule-words.mjs): the window opens filled in from plain words,
// and what is not a time stays in the words. No database, no AI.
//
//   node tests/unit/schedule-words.mjs
import { readWhen, sayNext, sayRepeat, twelve } from "../../apps/web/lib/schedule-words.mjs";

const results = {};
const check = (name, ok, detail) => { results[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 300)}`; };
// Friday 18 Dec 2026, 10:30 in the morning, local time.
const now = new Date(2026, 11, 18, 10, 30);

let r = readWhen("every day at 9am check the build and tell me what broke", now);
check("every day at 9am", r.repeat === "daily" && r.at_time === "09:00" && r.words === "check the build and tell me what broke", r);
r = readWhen("every weekday at 5:30 pm, post what changed today", now);
check("every weekday at 5:30 pm", r.repeat === "weekdays" && r.at_time === "17:30" && r.words === "post what changed today", r);
r = readWhen("every monday at 9 plan the week", now);
check("every monday at 9 (no am/pm)", r.repeat === "weekly" && r.weekday === 1 && r.at_time === "09:00" && r.words === "plan the week", r);
r = readWhen("every morning summarise the night's errors", now);
check("every morning means 9:00", r.repeat === "daily" && r.at_time === "09:00", r);
r = readWhen("every hour check the deploy", now);
check("every hour", r.repeat === "hourly" && r.words === "check the deploy", r);
r = readWhen("in 2 hours remind me to send Daniel the update", now);
check("in 2 hours", r.repeat === "once" && r.at.getTime() === now.getTime() + 2 * 36e5 && r.words === "remind me to send Daniel the update", r);
r = readWhen("tomorrow at 8am run the tests", now);
check("tomorrow at 8am", r.repeat === "once" && r.at.getDate() === 19 && r.at.getHours() === 8, r);
r = readWhen("friday at 4pm remind me about the demo", now);
check("friday at 4pm, later today", r.repeat === "once" && r.at.getDate() === 18 && r.at.getHours() === 16, r);
r = readWhen("at 9am check the build", now);
check("at 9am already passed today means tomorrow", r.repeat === "once" && r.at.getDate() === 19 && r.at.getHours() === 9, r);
r = readWhen("look at 3 files and fix the build", now);
check("a number that is not a time stays in the words", r.repeat === "once" && !r.at && r.words === "look at 3 files and fix the build", r);
r = readWhen("every day at 25:00 do it", now);
check("a time that cannot be is not read as one", r.repeat !== "daily" || r.at_time !== "25:00", r);
check("said back plainly", sayRepeat({ repeat: "weekly", weekday: 1, at_time: "18:30" }) === "Every Monday at 6:30 pm" && sayRepeat({ repeat: "hourly", at_time: "00:15" }) === "Every hour at :15" && twelve("00:05") === "12:05 am");

check("the next run is said ahead, never as past", sayNext(new Date(2026, 11, 18, 17, 30).toISOString(), now) === "today at 5:30 pm" && sayNext(new Date(2026, 11, 19, 9).toISOString(), now) === "tomorrow at 9:00 am" && sayNext(new Date(2026, 11, 21, 9).toISOString(), now) === "Monday at 9:00 am");

const failed = Object.values(results).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
console.log(failed ? `${failed} failed` : `all ${Object.keys(results).length} passed`);
process.exit(failed ? 1 : 0);
