"use client";

import { Check, Plus } from "@/components/icons";
import { Mark } from "@/components/mark";
import { useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import styles from "./room.module.css";

type Row = { table_id: string; role: string; tables: { name: string } | null };

// The table's name opens the tables this person is at, the one in front ticked, and starting a new one at the bottom.
// Moving to another table loads it afresh, so nothing of this one (its live channels, its drafts in hand) goes along.
export function TableMenu({ supabase, tableId, tableName, className }: {
  supabase: SupabaseClient; tableId: string; tableName: string; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  // Read each time it opens: a table joined or started in another tab shows here too.
  useEffect(() => {
    if (!open) return;
    let gone = false;
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const { data, error } = session
        ? await supabase.from("members")
          // Named by its key: tables point back at members too, so the plain name is two ways.
          .select("table_id, role, tables!members_table_id_fkey(name)")
          .eq("user_id", session.user.id).is("removed_at", null).order("created_at", { ascending: false })
        : { data: null, error: { code: "signed out" } };
      if (gone) return;
      if (error) { console.warn("[tables] could not be read:", error.code); setFailed(true); return; }
      setFailed(false);
      setRows((data ?? []) as unknown as Row[]);
    })();
    return () => { gone = true; };
  }, [open, supabase]);

  const go = (href: string) => { setOpen(false); window.location.href = href; };

  return (
    <div className={`${styles.tableSwitch} ${className ?? ""}`} ref={ref}>
      <button type="button" className={styles.tableSwitchButton} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="table-switch">
        <span className={styles.tableSwitchName}>{tableName}</span>
        <svg className={styles.tableSwitchCaret} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && (
        <div className={`${styles.meMenu} ${styles.tableMenu}`} role="menu" data-testid="table-menu">
          {failed && <div className={styles.tableMenuNote}>Your tables could not be read just now.</div>}
          {!failed && rows === null && <div className={styles.tableMenuNote}>Reading your tables…</div>}
          {(rows ?? []).map((r) => {
            const here = r.table_id === tableId;
            return (
              <button key={r.table_id} role="menuitem" className={`${styles.meItem} ${here ? styles.tableHere : ""}`} aria-current={here ? "page" : undefined}
                data-testid="table-option" data-table={r.table_id} onClick={() => (here ? setOpen(false) : go(`/t/${r.table_id}`))}>
                <Mark size={18} />
                <span className={styles.tableMenuName}>{r.tables?.name ?? "A table"}</span>
                {here ? <Check size={16} /> : <span className={styles.tableMenuRole}>{r.role}</span>}
              </button>
            );
          })}
          <button role="menuitem" className={`${styles.meItem} ${styles.meOut}`} onClick={() => go("/start?new=1")} data-testid="table-new"><Plus size={16} />Create a table</button>
        </div>
      )}
    </div>
  );
}
