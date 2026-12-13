// The room's presence keeps under the realtime server's limit (five changes in thirty seconds, or the person's whole
// team channel is closed). No database, no AI.
//
//   node tests/unit/presence.mjs

const { presenceWait, PRESENCE_MOST, PRESENCE_WINDOW } = await import("../../apps/web/lib/presence.mjs");
const results = {};
const check = (name, ok, detail) => { results[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 300)}`; };

check("nothing sent lately: now", presenceWait([], 100000) === 0);
check("one a second at most", presenceWait([99500], 100000) === 500);
check("a few spread out: now", presenceWait([60000, 80000, 90000], 100000) === 0);
check("four in the window: the next waits for the oldest to leave it", presenceWait([75000, 80000, 85000, 90000], 100000) === 5000);
check("old ones no longer count", presenceWait([10000, 20000, 75000, 80000, 85000], 100000) === 0);
// Whatever happens, never more than five in any thirty seconds: play a burst of wishes and count what went.
const sent = [];
for (let now = 0; now < 120000; now += 137) if (presenceWait(sent, now) === 0) sent.push(now);
const most = Math.max(...sent.map((t) => sent.filter((u) => u >= t && u < t + PRESENCE_WINDOW).length));
check("a stream of changes never passes the server's five in thirty seconds", most <= PRESENCE_MOST && most < 5, { most, sent: sent.length });

const failed = Object.values(results).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
console.log(`${Object.keys(results).length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
