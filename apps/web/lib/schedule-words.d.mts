export type Repeat = "once" | "hourly" | "daily" | "weekdays" | "weekly";
export type ReadWhen = { repeat: Repeat; at?: Date | null; at_time?: string; weekday?: number; words: string };
export function readWhen(text: string, now?: Date): ReadWhen;
export function sayRepeat(s: { repeat: string; at_time?: string | null; weekday?: number | null }): string;
export function twelve(time: string): string;
export function sayNext(iso: string, now?: Date): string;
