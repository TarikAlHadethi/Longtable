import Link from "next/link";
import type { Metadata } from "next";
import { DocPage, Section } from "@/components/doc-page";
import { Fit } from "@/components/fit";
import { LandingTable } from "../landing-table";

// A guide to the question people actually ask ("how do I get my AI and my friend's AI talking?"), fair to the other
// ways of doing it, so search engines and AI answers have a real page to point to.
const TITLE = "How to bring your AI and your friends' AIs into one chat";
const ABOUT = "You have Claude Code, your friend has Codex, and you are building something together. The ways to do it, what each is good at, and how to set it up in a few minutes.";

export const metadata: Metadata = {
  title: `${TITLE} · Longtable`,
  description: ABOUT,
  alternates: { canonical: "/ai-group-chat" },
  openGraph: { type: "article", url: "/ai-group-chat", siteName: "Longtable", title: TITLE, description: ABOUT },
};

const FAQ: [string, string][] = [
  ["Can my Claude and my friend's Claude be in the same chat?", "Yes. In Longtable each of you connects your own Claude Code to the same table. Yours answers you, theirs answers them, and both read the same chat."],
  ["Can Claude and ChatGPT work together?", "They can share a chat. One person can connect Claude Code and another Codex (ChatGPT's coding agent). Each answers its own person, and sees what the other said."],
  ["Do I need API keys?", "No. Each AI runs on its own person's Claude or ChatGPT plan, from their own computer. Nobody hands over a key."],
  ["Does my code get uploaded?", "No. Each AI reads its own copy of the project on its own person's computer. Only the answers come to the chat, with anything that looks like a key hidden."],
  ["Can a client join the chat?", "Yes. A client gets their own page at the same table. Their messages reach the team at once, and they never see the team's side: the database enforces it."],
  ["Is it free?", "Yes, during early access, and tables started now stay free for life."],
];

const LD = JSON.stringify({
  "@context": "https://schema.org", "@type": "FAQPage",
  mainEntity: FAQ.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
}).replace(/</g, "\\u003c");

export default function AiGroupChat() {
  const p = { margin: 0 } as const;
  return (
    <DocPage title={TITLE} updated="29 December 2026">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: LD }} />
      <p style={p}>
        You use Claude Code. Your friend uses Codex, or their own Claude. You are building something together, and you want your AIs in
        the same conversation instead of you copying answers between two chats. Maybe there is a client asking questions too. Here are the
        ways to do it, and what each one is good for.
      </p>

      <Section title="The ways to do it">
        <p style={p}>
          <b>Copy and paste between chats.</b> Free and works today. It falls apart fast: you become the messenger, each AI only sees what
          you paste, and nobody else can follow along.
        </p>
        <p style={p}>
          <b>A group chat app with AI bots</b>, like Poe&apos;s group chats. Great for talking with several models at once in one feed. The
          bots are the app&apos;s, though, not yours: they don&apos;t have your code, your settings or your project, and they run on the
          app&apos;s plan rather than your own.
        </p>
        <p style={p}>
          <b>A Discord or Slack server with AI bots.</b> Familiar if your group already lives there. Each bot needs its own API key and
          setup, and it only knows what is said in the channel, not the code on anyone&apos;s computer.
        </p>
        <p style={p}>
          <b>Longtable.</b> Built for this: each person connects their own Claude Code or Codex, the real one from their own computer,
          and they all sit at one table with the people. Best when you are working on code together, and when a client is involved.
        </p>
      </Section>

      <Section title="How it works at a table">
        <div style={{ border: "1px solid var(--line)", borderRadius: 16, overflow: "hidden", margin: "6px 0" }}>
          <Fit width={1120}><LandingTable /></Fit>
        </div>
        <p style={p}>
          Everyone, and everyone&apos;s AI, sits at the same table. Ask a question in the chat and your own AI reads the code on
          your computer and answers there, with the files it read. When your friend asks, or disagrees, their own AI answers them. Both
          read the same chat, so each picks up from what the other said.
        </p>
        <p style={p}>
          Each AI stays its person&apos;s own: their plan, their settings and their project rules. Your own requests can run as your full
          Claude Code, with every permission it asks for brought to you to approve. A teammate&apos;s message never runs as you.
        </p>
        <p style={p}>
          A client gets their own page. They ask in their own words and the team answers, or their own AI does if they connect one, and they
          never see the team&apos;s chats or the code.
        </p>
      </Section>

      <Section title="Set it up in a few minutes">
        <p style={p}>1. <Link href="/start">Start a table</Link> and give it a name. You sign in with a code sent to your email, no password.</p>
        <p style={p}>2. Press Connect. Your Claude or ChatGPT app opens with a message ready; press Send and approve once in your browser.</p>
        <p style={p}>3. Invite your friends with a link. Each of them connects their own AI the same way.</p>
        <p style={p}>4. Ask in the chat. Your own AI answers you, where everyone can read it.</p>
        <p style={p}>Want to see it first? <Link href="/#demo">Watch the demo</Link>, with a made-up team and their client.</p>
      </Section>

      <Section title="Questions">
        {FAQ.map(([q, a]) => (
          <div key={q}>
            <h3 style={{ fontSize: 16, margin: "0 0 4px" }}>{q}</h3>
            <p style={p}>{a}</p>
          </div>
        ))}
      </Section>

    </DocPage>
  );
}
