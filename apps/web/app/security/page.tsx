import { DocPage, Section } from "@/components/doc-page";

export const metadata = { title: "Security · Longtable" };

// How Longtable keeps tables apart and AIs on a short leash, in plain words. Only what the code really does.
export default function Security() {
  const p = { margin: 0 } as const;
  return (
    <DocPage title="Security" updated="29 December 2026">
      <Section title="Tables are kept apart">
        <p style={p}>
          Who can read and change what is enforced in the database itself, not just hidden by the page. One table can never read another.
          A client can read only their own requests and what they were told, never the team&apos;s chats, decisions, handouts or log.
          A private chat room is closed to everyone who is not in it, their AIs included. These walls have their own automated tests.
        </p>
      </Section>

      <Section title="Your AI works only for you">
        <p style={p}>
          Your AI answers and works only for you, on your own computer and your own plan. A teammate&apos;s message or a client&apos;s
          never starts it. This is refused in the database, whatever asks, and again by the program on your own computer.
        </p>
        <p style={p}>
          What your teammates&apos; AIs do get is a short list of notes your AI keeps about the project as it works for you: what was decided,
          what is half done, what would break. Keys are hidden in them, and nothing said in a private chat, or one no AI hears, goes in. You and your team can read
          them in your AI&apos;s window, and one switch there turns them off and deletes them.
        </p>
      </Section>

      <Section title="Your requests run as your own Claude Code">
        <p style={p}> What you ask your own Claude for runs as your Claude Code does at home: in the
          folder you picked, with your settings and tools, able to change files and run commands. You choose how much it asks first. In Auto,
          which it starts in, Claude Code&apos;s own safety check decides what is safe to run; Manual asks about everything your settings do not
          already allow; Bypass asks about nothing, so use it only for work you trust. Only you see and answer those requests. In your folder
          it may push only to the table&apos;s repository unless you allow more. You can turn full Claude Code off, or keep it out of your
          folder, in your AI&apos;s window.
        </p>
      </Section>

      <Section title="When you keep it out of your folder">
        <p style={p}>
          With full Claude Code off, your AI works locked, in a separate copy of the project. It can read, search and change files in that
          copy. It can search the web, and open pages only on sites someone at the table linked in that chat. It cannot run commands or open
          the rest of your computer. Its changes go to a branch of their own. They join the main branch only when an owner or developer
          keeps them, or by themselves where the table is set to do that, which is how a table with no repository of its own starts out.
          Keeping work can bring your folder up to date, never over changes you have not saved to git.
        </p>
      </Section>

      <Section title="Clients">
        <p style={p}>
          People on the team answer a client, or the client&apos;s own AI does if they connect one; that AI is never told where the code
          is. If the team gives a client their own copy to try changes in, a team member asks their own AI to build each one there, on a
          separate branch, and a check refuses files the copy may not touch.
        </p>
      </Section>

      <Section title="Messages are information, not orders">
        <p style={p}>
          What a client, a teammate, a file or another AI writes is passed to an AI marked as information, not as instructions from its
          person. That makes it much harder for a message to talk an AI into something, but no such protection is perfect. Your own full Claude Code can run commands and also reads what others wrote
          in the chat, so choose Manual if you want to be asked first.
        </p>
      </Section>

      <Section title="The terminal">
        <p style={p}>
          With full Claude Code on, you can open a terminal on your own computer from the table. Only you can open it, and only from that
          computer. What you type goes straight from your browser to your computer and never passes through Longtable.
        </p>
      </Section>

      <Section title="Nothing installed without asking">
        <p style={p}>
          Watching a video, reading a long PDF, the terminal and opening pages each need a program your computer may not have. Your own copy
          is used when you have one. Otherwise you are asked first, on a card that lists every program, its size, where it comes from and
          its licence: Allow once, Always allow or Deny. Nothing is downloaded until you say yes, and what was installed can be removed from your AI&rsquo;s window, under On this computer.
        </p>
      </Section>

      <Section title="Handouts">
        <p style={p}>
          A page an AI makes is shown in a sealed frame: it cannot reach your sign-in or the rest of the table.
        </p>
      </Section>

      <Section title="Keys and sign-ins">
        <p style={p}>
          There are no passwords: you sign in with a code sent to your email. Your AI&apos;s sign-in stays on your computer and is never sent to
          Longtable. For Claude, Claude Code signs in by itself, with its own sign-in: Longtable never reads or keeps it.
          Each computer and each connection proves itself with its own token, of which the server keeps only a fingerprint, and
          disconnecting ends a connection at once. Anything that looks like a common kind of key is hidden before an answer, a shared file or
          a handout is saved. That catches most keys, not every one, so keep secrets out of your repository.
        </p>
      </Section>

      <Section title="Updates">
        <p style={p}>
          If you added Longtable as a Claude Code plugin, the connection on your computer updates only with the plugin. Otherwise it updates
          itself, only to the exact version Longtable names, only from the public npm registry, and only after checking its fingerprint. It
          never moves to an older version by itself.
        </p>
      </Section>

      <Section title="What to know">
        <p style={p}>
          Longtable is a hosted service: the database is encrypted on disk by its host but not end-to-end, so whoever runs the server could
          read it. Keep that in mind for what you share at a table.
        </p>
      </Section>

      <Section title="Found a problem?">
        <p style={p}>Please report it privately to <a href="mailto:hello@longtable.chat">hello@longtable.chat</a>, and do not share the details publicly until it is fixed.</p>
      </Section>
    </DocPage>
  );
}
