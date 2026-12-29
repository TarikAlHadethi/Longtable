// A plan's limits as they stand now, from what an AI last reported: the same for every place that shows usage.
// A window whose reset time has passed has started again: its old share is gone, and its next reset is only known after
// the AI's next answer.
export const windowsNow = (windows, now) => (windows ?? []).map((w) => (w.resets && Date.parse(w.resets) <= now ? { ...w, used: 0, resets: null } : w));

// The window closest to running out; of two as full as each other, the one that takes longer to come back.
export function tightest(windows) {
  const back = (w) => (w.resets ? Date.parse(w.resets) : 0);
  return windows.reduce((most, w) => (!most || w.used > most.used || (w.used === most.used && back(w) > back(most)) ? w : most), null);
}
