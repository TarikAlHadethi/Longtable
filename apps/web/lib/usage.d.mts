export type PlanWindow = { name: string; used: number; resets: string | null };
export function windowsNow(windows: PlanWindow[] | null | undefined, now: number): PlanWindow[];
export function tightest(windows: PlanWindow[]): PlanWindow | null;
