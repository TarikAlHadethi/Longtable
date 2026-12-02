// Keeping a chat at its newest line, as a chat app does: what arrives glides into view, and only the reader scrolling
// up lets go of the bottom. The browser moving the scroll by itself when something above grows (scroll anchoring) is
// not the reader leaving, or a long reply could land under the message box and stay there.

// To the bottom: gliding when it is close (a reply arriving), at once when it is far (a chat just opened).
export function toBottom(el: HTMLElement) {
  const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
  if (gap <= 1) return;
  const calm = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  el.scrollTo({ top: el.scrollHeight, behavior: !calm && gap < el.clientHeight * 1.5 ? "smooth" : "auto" });
}

// Whether the reader is still at the bottom after a scroll: moving down (by them or the browser) never lets go; moving
// up lets go unless it is still within a few lines of the end.
export function stillAtBottom(el: HTMLElement, was: boolean, lastTop: number, near = 80) {
  const close = el.scrollHeight - el.scrollTop - el.clientHeight < near;
  return el.scrollTop < lastTop - 1 ? close : was || close;
}
