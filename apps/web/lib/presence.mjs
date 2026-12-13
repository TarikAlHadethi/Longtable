// The realtime server allows each person five presence changes in thirty seconds and closes their whole team channel
// past that. The room keeps to four, at most one a second, and sends the newest state when a place frees.

export const PRESENCE_WINDOW = 30000;
export const PRESENCE_MOST = 4;
// Typing is said again this often while it goes on, and a person not heard from for longer than TYPING_FADES is
// taken off the bars (closed the tab, lost the network).
export const TYPING_AGAIN = 2500;
export const TYPING_FADES = 6000;

// How long to wait before the next presence change may go, given when the recent ones went: 0 means now.
export function presenceWait(sent, now) {
  const recent = sent.filter((t) => now - t < PRESENCE_WINDOW).sort((a, b) => a - b);
  const second = recent.length ? recent[recent.length - 1] + 1000 - now : 0;
  const window = recent.length >= PRESENCE_MOST ? recent[recent.length - PRESENCE_MOST] + PRESENCE_WINDOW - now : 0;
  return Math.max(0, second, window);
}
