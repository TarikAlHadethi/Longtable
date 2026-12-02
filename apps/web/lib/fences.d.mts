export type Piece = { text: string; code?: undefined; info?: undefined } | { code: string; info: string; text?: undefined };
export function splitFences(text: string): Piece[];
export function runnable(code: string, info: string): string;
export function messageTitle(info: string): string;
