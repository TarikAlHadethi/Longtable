import { redirect } from "next/navigation";
import { serverClient } from "@/lib/supabase/server";
import { signedInUser } from "@/lib/signed-in.mjs";
import { AuthShell } from "@/components/auth-shell";
import { LinkComputer } from "./link-computer";

// Where the Longtable extension in Claude sends someone, once, to link their computer to their Longtable account.
export default async function LinkPage({ searchParams }: { searchParams: Promise<Record<string, string | string[]>> }) {
  const q = await searchParams;
  const code = String((Array.isArray(q.code) ? q.code[0] : q.code) ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  const supabase = await serverClient();
  const user = await signedInUser(supabase);
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(`/link?code=${code}`)}`);
  const { data } = code ? await supabase.rpc("device_link_preview", { code }) : { data: null };
  const found = data as { label: string; created_at: string } | null;
  if (!found) {
    return (
      <AuthShell title="This link has run out" lead="Links last fifteen minutes and work once. Ask Claude to link Longtable for a new one.">
        <a className="btn" href="/start">Your tables</a>
      </AuthShell>
    );
  }
  return (
    <AuthShell title="Link this computer?" lead={`Your ${found.label || "computer"} just added Longtable to Claude. Linking it lets your AI work at your tables from it, in the background, on your own Claude plan.`}>
      <LinkComputer code={code} />
    </AuthShell>
  );
}
