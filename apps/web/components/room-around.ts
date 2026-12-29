// The part of the screen a menu opened from this element can be seen in: the window, or the scrolling box around it (a
// dialog), whichever is smaller. A menu that would stick out of it opens the other way.
export function roomAround(el: HTMLElement): { top: number; right: number; bottom: number; left: number } {
  const room = { top: 0, left: 0, right: window.innerWidth, bottom: window.innerHeight };
  for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) {
    if (!/auto|scroll|hidden|clip/.test(getComputedStyle(up).overflowY)) continue;
    const box = up.getBoundingClientRect();
    room.top = Math.max(room.top, box.top); room.bottom = Math.min(room.bottom, box.bottom);
    room.left = Math.max(room.left, box.left); room.right = Math.min(room.right, box.right);
  }
  return room;
}
