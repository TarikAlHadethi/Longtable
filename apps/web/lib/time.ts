// 12-hour time everywhere, written the way the design writes it: "9:15 am".
export function formatTime(iso: string) {
  const d = new Date(iso);
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, "0");
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? "am" : "pm"}`;
}

// When something happened, the way the design's timelines write it: "Just now", "Today, 10:42 am", "Yesterday",
// "Wednesday", "14 September".
export function formatWhen(iso: string, now = new Date()) {
  const d = new Date(iso);
  if (now.getTime() - d.getTime() < 2 * 60 * 1000) return "Just now";
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(now) - day(d)) / 86400000);
  if (days === 0) return `Today, ${formatTime(iso)}`;
  if (days === 1) return "Yesterday";
  if (days < 7) return d.toLocaleDateString("en-GB", { weekday: "long" });
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "long" });
}

// The day a chat's messages were said, for the line between days: "Today", "Yesterday", "Tuesday", "14 September".
export function formatDay(iso: string, now = new Date()) {
  const d = new Date(iso);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(now) - day(d)) / 86400000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days > 1 && days < 7) return d.toLocaleDateString("en-GB", { weekday: "long" });
  return d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}

// Whether two times fall on the same day where the reader is.
export function sameDay(a: string, b: string) {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

// The day and time for a log line: "9 Oct, 9:15 am".
export function formatStamp(iso: string) {
  return `${new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${formatTime(iso)}`;
}

// How long ago someone was last here, short enough for a line under a name: "5 min ago", "3 hours ago", "Yesterday",
// "Wednesday", "14 September".
export function formatAgo(iso: string, now = new Date()) {
  const mins = Math.floor((now.getTime() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  if (mins < 24 * 60 && new Date(iso).getDate() === now.getDate()) return `${Math.floor(mins / 60)} hour${mins < 120 ? "" : "s"} ago`;
  return formatWhen(iso, now);
}
