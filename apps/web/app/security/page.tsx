import { DocPage, Section } from "@/components/doc-page";

export const metadata = { title: "Security · Longtable" };

// How Longtable keeps tables apart and AIs on a short leash, in plain words. Only what the code really does.
export default function Security() {
  const p = { margin: 0 } as const;
  return (
    <DocPage title="Security" updated="14 December 2026">
      <Section title="Tables are kept apart">
        <p style={p}>
          Who can read and change what is enforced in the database itself, not just hidden by the page. One table can never read another.
          A client can read only their own requests and what they were told, never the team&apos;s chats, decisions, handouts or log.
          A private chat room is closed to everyone who is not in it, their AIs included. These walls have their own automated tests.
        </p>
      </Section>

      <Section title="Your own requests run as your own Claude Code">
        <p style={p}>
          Each AI runs on its own person&apos;s computer. What you ask your own Claude for runs as your Claude Code does at home: in the
          folder you picked, with your settings and tools, able to change files and run commands. You choose how much it asks first. In Auto,
          which it starts in, Claude Code&apos;s own safety check decides what is safe to run; Manual asks about everything your settings do not
          already allow; Bypass asks about nothing, so use it only for work you trust. Only you see and answer those requests. In your folder
          it may push only to the table&apos;s repository unless you allow more. You can turn full Claude Code off, or keep it out of your
          folder, in your AI&apos;s window.
        </p>
      </Section>

      <Section title="Everyone else&apos;s requests run locked">
        <p style={p}>
          When your AI helps with a teammate&apos;s request, it works in a separate copy of the project, not in your folder. It can read and
          search that copy and, for work the team asks for, change files in it. It can search the web, and open pages only on sites someone at
          the table linked in that chat, so nothing it read can be sent to a site of anyone else&apos;s choosing. It cannot run commands or open
          the rest of your computer. Claude Code may load your own instructions and its memory of that project, so it answers as your Claude. Its changes go to a branch of their own. They join the main branch only when an owner or developer keeps them, or by
          themselves where the table is set to do that, which is how a table with no repository of its own starts out. Keeping work can bring your folder up to date, never
          over changes you have not saved to git.
        </p>
        <p style={p}>
          The assistant that answers a client has no tools and cannot open the code. When an answer needs a look at the code, it sends a
          question of its own to one of the team&apos;s AIs, which reads the code locked. If the team gives a client their own copy to try changes
          in, a team member&apos;s locked AI makes them there, on a separate branch, and a check refuses files the copy may not touch.
        </p>
      </Section>

      <Section title="Messages are information, not orders">
        <p style={p}>
          What a client, a teammate, a file or another AI writes is passed to an AI marked as information, not as instructions from its
          person. That makes it much harder for a message to talk an AI into something, but no such protection is perfect, so for other
          people&apos;s requests the lock above does not depend on it. Your own full Claude Code can run commands and also reads what others wrote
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
          its licence: Allow once, Always allow or Deny. Nothing is downloaded until you say yes, a teammate&rsquo;s request never waits for
          you, and what was installed can be removed from your AI&rsquo;s window, under On this computer.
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
          Longtable. The Claude sign-in is encrypted for your user on Windows, and kept in a file only your user can read on Mac and Linux.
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
          read it. If that matters for your project, Longtable is open source and you can run your own.
        </p>
      </Section>

      <Section title="Found a problem?">
        <p style={p}>Please report it privately through the repository&apos;s Security tab on GitHub (Report a vulnerability) or to <a href="mailto:hello@longtable.chat">hello@longtable.chat</a>, and do not share the details publicly until it is fixed.</p>
      </Section>
    </DocPage>
  );
}
