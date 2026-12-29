"use client";

import { useInBrowser } from "@/components/time";
import { tightest, windowsNow } from "@/lib/usage.mjs";
import type { Connection } from "./types";
import { Meters, meterTone } from "./usage-panel";
import styles from "./room.module.css";

// The viewer's own plan at the foot of the sidebar: the limit closest to running out, quiet until it nearly has.
// Pointing at it shows every limit and when it resets; pressing it opens Usage. Only ever their own AI's numbers, and
// nothing at all until it has reported some.
export function UsageBar({ mine, href }: { mine: Connection | undefined; href: string }) {
  const here = useInBrowser();
  const windows = here ? windowsNow(mine?.limits?.windows, Date.now()) : [];
  const most = tightest(windows);
  if (!most) return null;
  const used = Math.round(most.used);
  return (
    <a className={styles.useBar} href={href} aria-label={`Your usage: ${used}%`} data-testid="usage-bar">
      <span className={styles.meterBar}><span className={`${styles.meterFill} ${meterTone(most.used) || styles.meterQuiet}`} style={{ width: `${Math.min(100, Math.max(2, most.used))}%` }} /></span>
      <span className={styles.useBarNow}>{used}%</span>
      <div className={styles.useBarCard} data-testid="usage-card"><Meters windows={windows} /></div>
    </a>
  );
}
