// The plan limits every usage bar shows (apps/web/lib/usage.mjs): a window past its reset has started again, and the
// one closest to running out is the one at the foot of the sidebar.
import { tightest, windowsNow } from "../../apps/web/lib/usage.mjs";
let pass = 0, fail = 0;
const check = (name, ok) => { if (ok) pass++; else fail++; console.log(`${ok ? "pass" : "FAIL"} ${name}`); };
const now = Date.UTC(2026, 11, 30);
const at = (h) => new Date(now + h * 3600e3).toISOString();
const session = { name: "5-hour", used: 90, resets: at(-1) }, week = { name: "weekly", used: 40, resets: at(50) };
check("nothing reported is nothing to show", windowsNow(null, now).length === 0 && tightest([]) === null);
check("a window past its reset is empty again, with no reset known", windowsNow([session], now)[0].used === 0 && windowsNow([session], now)[0].resets === null);
check("one not yet reset is as it was reported", windowsNow([week], now)[0] === week);
check("the fullest one is shown", tightest([{ ...session, resets: at(1) }, week]).name === "5-hour");
check("not one that has already reset", tightest(windowsNow([session, week], now)).name === "weekly");
check("of two the same, the one that takes longer to come back", tightest([{ ...week, used: 5 }, { ...session, used: 5, resets: at(1) }]).name === "weekly");
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
