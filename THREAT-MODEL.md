# Longtable threat model

What Longtable protects, from whom, how, and which test proves it. Gaps are listed as gaps, not hidden. Kept against
the code as it is (last brought up to date 12 Dec 2026); update it with every change to who can see or do what.

## What is worth protecting

1. **The team's back room**: chats, decisions before they are made, the AIs' views and work, handouts, the activity log.
2. **What a client asked and was told**, and each client's private chat with their own AI.
3. **Each person's own AI sign-in** (Claude Code or Codex) and the device token that ties their computer to a table.
4. **The code.** Longtable never stores it. Each connection keeps a clean copy on its owner's own computer.
5. **Each person's computer**, which runs a background connection on their behalf and updates it by itself.
6. **Files on a person's computer** that they point their own AI at, and the files people attach to messages.

## Who might attack

- A **client** trying to see the team side, or another client's requests.
- A **removed person** trying to keep access.
- A **team member** trying to act as the owner, as an AI, or as another person.
- **Anyone on the internet** with the public key (it ships in every page), or with a guessed link.
- **Text inside the table** (a message, a client's words, a file, a task title, a handout, another AI's answer) trying
  to steer someone's AI.
- **A forged GitHub delivery**, or a forged update for the connection.

## How each is handled

### The wall around clients and tables

| Threat | What stops it | Proven by |
|---|---|---|
| A client reads the back room | Row level security: chats, messages, decisions, options, activity, jobs, notes, tasks, handouts are team only; connections and requests are read by column grant | db/decisions-and-wall (0 rows from every back-room table), db/client-page (8 tables, 0 rows), db/wall |
| A client reads another client's requests | Requests, timelines and updates about a request belong to the asker; each client has their own live channel; a question for a client must be about that client's own request | db/client-page (refused on the wire, 0 rows), db/access-sweep |
| One table reads another | Every policy and function checks membership of that table | db/decisions-and-wall, db/wall, db/rounds |
| A teammate reads a private chat room | Only the people in it see it: every policy on chats, messages, polls, tasks, jobs, handouts (versions, comments, state), attachments and their files, and the log asks `can_see_chat`; its live changes go on `room:<chat>`, which only they may hear; the owner's download leaves out rooms the owner is not in; a deleted room's log lines stay hidden; a client is never in one and clients' requests never go to one | db/chat-rooms |
| Someone else's AI is given a private room's words | A job of a private chat for someone outside it is dropped (`jobs_stay_in_room`), and a connection is never handed one for a person outside it; related messages, tasks and teammates' names leave out rooms the AI's person is not in; nothing learned in a room goes into the AI's own notes for later jobs | db/chat-rooms |
| An AI's shared notes carry what they should not | Written only by a person's own connection, on that person's own running job (`runner_notes`); keys hidden, 300 characters a line, thirty lines; never from a private chat or one no AI hears; read by teammates' connections only through their own job (`runner_teammates`) and by the team through `notes_shared_by`, never by a client; handed over as information, fenced; one switch, the person's own, stops and deletes them. Known: what an AI chooses to note is its judgement | db/shared-notes, unit/shared-notes |
| Someone hears a channel they should not | Private channels with policies on `realtime.messages`: the team channel and the cursor channel for the team only, `client:<table>:<member>` for that client only | steps 1, 5, 37 |
| A person writes as someone else, or as an AI | Insert policies require your own member id, `kind = 'chat'`, empty meta, not `by_ai`; everything else goes through checked functions; the server sets the time | steps 3, 5, 26 |
| A client changes decisions, requests or their AI's lines | No write policies; only `client_say` and `client_reply`, which act for the caller's own seat | db/client-page, db/loose-ends, client AI test |
| A team member acts as the owner | Every owner action checks `is_owner` in the database; one owner per table by a unique index | db/settings, db/known-faults |
| A removed person keeps access | `removed_at` checked by every access helper; their AI disconnected, its work skipped, their command list and copy closed | db/settings, db/wall, db/own-commands |
| A stranger gets into a table with its code | A code only asks: an owner lets each person in (`answer_join`), seeing the address they signed in with; only owners read the code (`joining`, never the table) or who is asking; ten wrong codes an hour per person, and a wrong code names no table; a new code stops the old one; a locked table takes nobody by code or by invite link, sent before or after | db/join-code |
| Signed-out callers use the database | Signed-in functions refuse the public key; only invite preview and the connection's own functions accept it | db/client-page, db/doors |
| Someone runs delivery early | `deliver_due` runs only from the scheduler or inside `decide_and_send` for a decision the caller may make | db/decisions-and-wall, db/client-page |

### The connection and the AIs

| Threat | What stops it | Proven by |
|---|---|---|
| A device token is stolen from the database | Only its SHA-256 is stored, in a column nobody can read; disconnecting revokes it | ai/first-answer |
| A connect code is reused or guessed | 80 random bits, one use, 15 minutes, hashed; 10 codes an hour | ai/first-answer, db/design-choices |
| The connection does more than its seat allows | It has no login to Longtable; it calls only the `runner_*` functions with its device token, and each checks that the job is its own | ai/first-answer, db/rounds |
| A planted instruction steers a team AI | Claude Code runs `--restricted`: no command tools, file tools confined to the work folder, no MCP, none of the person's settings; everything from the table, a file or another AI is fenced and marked as information | ai/first-answer, ai/full-claude, unit/prompts |
| A team AI's change escapes | It edits only a work folder with no `.git` in it; the connection itself commits and pushes, and only to a `longtable/<plain-name>` branch, never the default branch, whatever the server says | unit/land, ai/full-claude |
| A planted instruction steers a client's AI | No tools at all, an empty folder, only that client's own rows in its prompt; Codex with every tool feature off and nothing saved | ai/client-ai (four attacks on the real model) |
| One person's AI, on their plan, works for somebody else | Every run belongs to a request, and is refused unless the one who asked is the one whose AI it is (`jobs_the_own_person`, checked again when a job is claimed, and a third time by the connection on the person's own computer); a client's words start no team member's AI; a copy is built by the Claude of the team member who presses it | db/own-person, unit/sign-in |
| A client's AI reads the code | Clients get no copy; only owners' and developers' AIs read code | ai/client-ai |
| A path a person points at exposes secrets | Opened only for the connection's own person, from their own message; keys, `.env`, password stores, browser profiles, whole drives and home folders refused (also by Windows stream and short names); a folder with a secret comes as a filtered copy | unit/pointed, ai/pointed, chaos/connect |
| What is on a person's computer reaches other people's AIs | It is never sent: nobody else's AI works on their request, and the connection is told to share nothing | db/share |
| A person's commands are seen by others | Only names and one line each leave the computer; only their own AI is told what a command is for; the list is forgotten when the connection ends | db/own-commands |
| An AI repeats a secret | `hide_secrets` (server) and `hideSecrets` (connection) replace anything key-shaped before it is stored or shared | ai/first-answer, db/known-faults, unit/prompts |
| A forged update reaches people's computers | The connection takes only the exact version the table names, newer than its own, from the npm registry at the registry's own path, checked against its sha512 integrity, unpacked to an allow-list of files | unit/update, local/updates-itself |
| A program lands on someone's computer without them knowing | Nothing is fetched without the computer owner's yes: every fetcher refuses (NeedsInstall) until its feature is allowed; their own copy on PATH is used with nothing asked; otherwise a card, kind `install`, shown only to the computer's owner (approvals RLS), lists every program with its size, source and licence: Allow once, Always allow (kept in `~/.longtable/installs.json`) or Deny; a teammate's request never waits and goes on without; one waiting card a feature per connection; choices changed and removals asked for in their own AI window reach only their computer (`install_changes`, not readable by the team, left out of the team broadcast) | unit/installs, db/installs, ai/installs |
| A forged program reaches people's computers to read videos | ffmpeg (when the computer has none) and the speech library come from the npm registry at exact pinned versions, checked against the registry's sha512; the speech model and voice detector from one pinned commit, each file checked against its sha256; the library runs in a child process; the video itself is only ever fetched from the table's own storage folder, 30 MB at most | unit/media, local/media, ai/video |
| A forged PDF reader reaches people's computers | Poppler (Windows only, when the computer has none) is fetched from one pinned release of poppler-windows and checked against its sha256 before it is unpacked; only its programs and data folder are kept, unpacked by Longtable's own zip reader, which refuses any name that would leave the folder; Office files are read by that same reader, never by another program | unit/documents |
| One checkout shared by every table on a project lets one table's work leak into another's, or a file the AI writes run on the computer | Each job takes a slot of its own (never two jobs in one checkout), every file left by the last job is cleared before the next, git is always run with the checkout's own git folder given explicitly and hooks and fsmonitor off, so a `.git` the AI writes is never read; a locked run may not edit `.git` at all; the person's own folder is never written except by "Keep it" through git's own fast-forward, which refuses rather than write over their unsaved work | unit/trees |
| Finished work is put into a team's main branch without the team choosing it | Kept by itself only where the table says so, and by default only at a table with no repository of its own; otherwise only by an owner or developer pressing Keep it; never forced: a clash with main changes nothing and is said once | db/carry-on, unit/trees |
| A link in the chat makes people's computers fetch something they should not | Only links to known video sites are fetched (YouTube, Vimeo, Loom, TikTok, Instagram, X, Facebook, Dailymotion, Streamable, Twitch, Wistia), never an address on the computer's own network, one with a sign-in or a port in it, or any other site; never a link only an AI wrote; three at most, from the request and from people that day (or, when the request asks about "the link" or "the video" and none is in sight, the newest one a person sent); a person's own full Claude Code can also ask for one link at a time it read elsewhere (an older message, a screenshot) through `watch_video`, held to the same sites and the same yt-dlp limits, written only beside the job; yt-dlp is pinned to one release and checked against its published sha256, Deno (which yt-dlp needs for YouTube) comes from the npm registry checked like ffmpeg; yt-dlp runs with the person's own settings ignored and no browser sign-ins, one video, no live streams, an hour and 400 MB at most | unit/media, ai/video |
| Full Claude Code mode (each person's own Claude Code, on by default, theirs alone to turn off) runs commands someone else wanted | It applies only to its person's own requests, never a teammate's or a client's; in Auto (the default) Claude Code's own safety check decides what is safe, and every other command their own Claude Code settings do not already allow becomes a request only they see and answer, which waits for them for as long as the job runs; by default their requests run in their own folder as at home, with their own settings and hooks, pushing only to the table's repository (above); with "Work in my folder" off they run in a git worktree where git refuses every push and its hooks point at an empty folder, and the connection alone commits and pushes, to a `longtable/...` branch with hooks off | db/approvals, ai/full-claude, unit/approve, unit/land |
| Someone who may change settings sends a person's AI's work to a repository of their choosing | The table's repository is used by a connection only when its person connected with that address or said yes to exactly that address in their AI's window, and their own folder's git knows it; a changed address needs a new yes; the server never makes a connection fetch from or push to an address on its own word | unit/land, db/approvals |
| A person's own request in their folder pushes somewhere it should not | By default it may push only to the table's repository, and only when their own folder already has it as a remote or they said yes to it (git rewrites every other push address to one it cannot reach, exact addresses only, so a similarly named repository is refused too); a remote with a push address of its own makes it refuse pushing outright; pushing anywhere is the person's own switch | unit/land, db/approvals |
| Someone else's words reach a person's running Claude as if they were theirs | Only that person's own plain messages in that chat, after their own request's question, while its run takes them, are handed into it; never a teammate's, a client's, an AI's, a command or a file; nobody else's connection can read a run's messages | db/approvals, unit/inbox |
| A request is approved without its person seeing it whole | Shown whole or refused (over 2,000 characters is a no); keys hidden; "always allow" only ever adds that one plain command, never a tool or a pattern, and rules written into its file by anything else are dropped | unit/approve, db/approvals |
| The branch being worked on changes the person's settings | Their settings come from their own computer (user settings, and their project's settings read from their own folder, without its hooks or its switch for loading the folder's MCP servers), never from the branch other AIs push to; no hook in the branch runs | ai/full-claude |
| Requests bury their person | Five waiting per job, twenty per connection, sixty an hour; a job's key asks only about that job and dies when it ends | db/approvals |
| Bypass runs commands nobody approved | It is a mode only its person picks (`set_ai_mode`), for their own requests only, like the other four; deny rules (no `git push` from a worktree) still hold in it. On Windows there is no sandbox, so with Bypass on, a planted instruction their Claude follows runs unasked: the menu says it is only for work they trust | db/your-computer |
| Someone else uses a person's terminal | The connection's bridge listens on 127.0.0.1 only; it serves a request only from Longtable's own site (the browser's Origin), sent to this computer by name (the Host, so DNS rebinding fails), with that table's own key (a fresh one each start), for a table whose Longtable allows it: their own Claude, run as their full Claude Code, at the table as a team member. The key is in a column nobody can read and never on a live channel; `my_local` hands it only to its own person. What is typed there, passwords included, goes from their page to their computer and never through Longtable | unit/bridge, db/your-computer |
| Someone else hears a person talking into their box | Where the browser has its own dictation (Chrome, Edge, Safari, phones), it is used, live, as on any site: the voice goes to that browser maker's speech service, never to Longtable. Where it has none (Brave), the recording goes from their page to their own bridge under the same rules (Longtable's own site, by name, that table's key) and is written out by the speech model on that computer, a few seconds at a time; only the words come back, into their own box, and nothing is sent until they press Send. | unit/bridge, db/talk, local/media |
| A client's own copy reaches past the front end | A guard on the person's computer refuses changes to build, server, sign-in, database and test files and reads every changed file whole; the owner ticks that previews hold no real data or keys before giving a copy | unit/prompts, db/rounds, ai/copy |

### Files, handouts and the browser

| Threat | What stops it | Proven by |
|---|---|---|
| An attachment is read by the wrong person | Private storage; you write only in your own folder; the team reads its table's files; links an AI fetches from last a day and are readable by nobody | ai/more-hands, db/doors |
| A path in an answer opens something it should not | Pressing a file an answer names asks the reader's own bridge (same rules: Longtable's own site, by name, that table's key) to open it. The bridge opens only a file inside the folder their AI works in, after links are followed, never a secret name, `.git`, a folder or anything outside it; it starts their editor (`-g file:line`) or the system's opener as a program with arguments, never through a shell | unit/open-file |
| A password in a command or its output reaches the team | The room shows each command an AI runs and what it printed, to the people in that chat; keys, sign-ins inside addresses, and values given to names like DB_PASSWORD or --token are hidden before they are stored (`kept_shell`). A secret written some other way would show | db/live-steps |
| Someone else reads a person's AI's thinking | Its thinking (Claude Code's own short summaries, on that person's own requests only) is kept apart from the job the team reads, in a table nobody can read; `my_thinking` gives it back only to the person whose AI it is | db/work-steps |
| A handout attacks the page around it | Shown in a sandboxed frame with no same origin (no sign-in, storage or room access), a strict content policy, no network; its bridge answers only its own frame's key | unit/pages, db/handouts |
| A handout is seen outside the team | Team-only policies on handouts, versions, comments and shared values | db/handouts |
| A forged GitHub delivery | HMAC-SHA256 against the table's secret, compared in constant time, checked before anything happens; repeated deliveries ignored; secret unreadable | db/github, db/design-choices |
| A live push is lost and someone acts on stale state | Pages re-read the database on reconnect, on returning to the tab, and on a timer | db/client-page (pushes dropped on purpose) |
| An error report leaks a message, a name, an email, a file name or a key | Web app only, real site only; every report rebuilt from a short safe list in `apps/web/lib/report.mjs` | unit/report |
| Someone gets their computer linked to another person's account (a link sent to them) | Linking needs the account's own yes on /link, which says to link only a computer you just added Longtable to; the token goes only to the program holding the link's secret, once; links last 15 minutes; the person sees and unlinks their computers. Known: a person who presses yes on a link someone else sent them links that someone's computer | db/computers |
| A locked run (full Claude Code off) reads or changes its person's Claude memory, instructions or conversations, or anything outside its copy | It runs as Claude Code with none of anyone's settings, given a folder of links made for that one run: their `~/.claude/CLAUDE.md` and that project's memory files, hardlinked, never read by the connection; their conversations are never linked or read. Its rules deny every shell and hook, reading or writing secret files, and editing the links; the web is searching, plus opening pages only on public sites people at the table linked in that chat (no sign-in, port, IP or local name), enforced by Claude Code's own permission rules, so it cannot send what it read to an address of an attacker's choosing (a search query is the one way out, and it is told never to put the project or its person's notes in one); it reads and edits only its own clean copy; the folder of links is removed when the run ends and at every start | local/remembers, ai/same-claude, local/web, unit/prompts |
| An update reaches a plugin install without Anthropic's review | A copy installed as the Claude Code plugin never fetches the connection from npm: its updates come only with a newer plugin, which setup puts in place at the next Claude Code start | unit/update |
| A key is committed to the repository | A pre-commit scan of everything staged; the whole history can be scanned | unit/scan |

### Limits

Client messages (30 an hour, 60 with a copy), new tables (10 a day), connect codes (10 an hour), uploads not yet sent
(10), attachments (25 MB each, 200 MB per person per table), changes to a client's copy (set by the owner).

## Known gaps

- **A removed person's open live channel** is closed by their own page, not the server. A modified page could keep
  receiving pushes until its sign-in token expires (Supabase's live server closes a channel then; the token lasts an
  hour on this project, `jwt_expiry`). A shorter token lifetime in the project's Auth settings narrows it; renaming a
  table's channels when someone is removed would close it at once, but every function that broadcasts would change.
- **A private room shows that it exists, never what is in it.** The team's channel hears that a private chat changed (its id only), and a handout's id can show in presence and pointers. A file's signed address handed out before its chat became private keeps working until it runs out (an hour on screens, a day for an AI).
- **Presence and cursors can be faked by a team member** (display only: who is looking, and where a pointer is).
- **Read-only is not secret-proof.** A team member's AI can read anything committed to their repo, including a secret
  committed by mistake. The key filters catch common key shapes, not all of them.
- **The copy guard is a filter, not a wall.** It is why the owner confirms that previews hold no real data or keys.
- **A handout can load scripts from three public code hosts**, and so could put words in such an address.
- **The connection keeps no Claude sign-in.** Claude Code uses its own, so whichever account it is signed in to on that
  computer is the one that runs; a sign-in an older version (up to 0.1.99) kept is deleted when a newer one first runs.
- **Windows sign-in start.** The connection starts from Task Scheduler; a start at Windows sign-in has not been seen
  end to end.
- **Full Claude Code mode is the person's own Claude Code**, so an allowed command runs as them, on their computer,
  with what they can reach. In their own folder, the default, Longtable adds no sandbox of its own: their rules, the
  mode they picked and their answers are the wall. With "Work in my folder" off it runs in Claude Code's sandbox on
  Mac and Linux; Windows has none. A command they allow can read the job's own approval key from
  its environment, which only asks that person about that job, and whatever else that person can read, Claude Code's own
  sign-in included, as at home.
- **In full Claude Code mode, other people's words still reach a Claude that can run commands.** It is told that only
  its own person decides what it runs, and everything from others is fenced as information, but a teammate's message,
  a client's words in the history, another AI's view or a handout could still talk it into a command that the
  person's own rules allow, or that auto mode judges safe. With "Work in my folder" off on Mac and Linux
  the sandbox limits what such a command can reach; otherwise the person's own rules and answers are the only wall. Manual mode asks about every command their
  rules do not already allow.
- **The terminal trusts Longtable's site.** Whoever controls longtable.chat's code, or signs in as the
  person, can run commands on that person's computer through their bridge, as they already could by approving their
  full Claude Code's requests in their name: the bridge adds no new kind of reach, which is why it opens only with full
  Claude Code on. A page that already has the key keeps it until the connection starts again or, within a minute,
  turning full Claude Code off closes the bridge for that table.
- **Run on a command in an answer is a press in the person's own terminal.** It shows only on answers by the reader's
  own AI, only for one line marked as a shell's with no character that does not show, and the whole line is on screen
  (it wraps, never scrolls). What an AI suggests can still be a bad idea: nothing runs until the person presses it.
  Checked by unit/fences and db/answer-boxes.
- **The push rule in a person's own folder is a seatbelt, not a wall.** It is git configuration in the environment of
  the commands their Claude runs, so a command can still get past it: one that clears that environment, changes a
  remote's push address and then pushes, or pushes with a tool other than git. Each of those is a command their own
  rules have to allow or they have to approve, the same as at home.
- **A table with no repository set** leaves each AI reading only its own person's computer, so AIs on two computers
  cannot look over each other's work. Settings says so, and a review that cannot see the work's branch says so and
  steps out instead of reviewing the wrong code.
- **Rate limits** do not yet cover team messages or asks of the table.
- **The server is trusted.** Whoever runs a Longtable can read every table's rows. The operator page shows counts only,
  but the database is not end-to-end encrypted, by design: the server reads messages to hide keys, route a client's
  words and search for the AIs.
