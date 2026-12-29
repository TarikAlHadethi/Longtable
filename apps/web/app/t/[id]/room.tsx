"use client";

import { stillFailed } from "@/lib/failures.mjs";
import { stillAtBottom, toBottom } from "@/components/stick";
import { Face } from "@/components/face";
import { Crown } from "@/components/icons";
import Link from "next/link";
import dynamic from "next/dynamic";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { DayRule } from "@/components/time";
import { sameDay } from "@/lib/time";
import { AI_NAME } from "@/components/ai-logo";
import { Mark, WorkingMark } from "@/components/mark";
import { browserClient } from "@/lib/supabase/browser";
import { AttachTray, DropOverlay, dropHandlers, useAttach } from "./attach";
import { AiWindow, TableWindow } from "./seat-windows";
import { PageIcon, PagesList, PageWindow } from "./page-window";
import { arrived, MessageRow, NONE } from "./message-row";
import { ChatList } from "./chat-list";
import { useUnread } from "./use-unread";
import { TypingBars } from "./typing";
import { TableMenu } from "./table-menu";
import { presenceWait, PRESENCE_WINDOW, TYPING_AGAIN, TYPING_FADES } from "@/lib/presence.mjs";
import { useFreshLinks } from "./use-fresh-links";
import { DecisionCard } from "./decision-card";
import { Invite } from "./invite";
import { BugButton, LogsPanel } from "./panels";
import { PersonWindow } from "./person-window";
import type { SettingsData } from "./settings/settings-form";
import type { Join } from "./settings/joining-settings";
import { ProfileMenu } from "./profile-menu";
import { TableView } from "./table-view";
import { UsageBar } from "./usage-bar";
import { UsagePanel } from "./usage-panel";
import {
  DECISION_COLUMNS, MEMBER_COLUMNS, MESSAGE_COLUMNS,
  type Chat, type Command, type Connection, type Decision, type Job, type Member, type Message, type Request,
  type SandboxChange, type SandboxRow, type Task,
  APPROVAL_COLUMNS, type Approval, CHAT_COLUMNS, isOnline,
  type Step,
} from "./types";
import { ApprovalCards } from "./approvals";
import { RewindWindow } from "./rewind-window";
import { ScheduleWindow } from "./schedule-window";
import { ReconnectWindow } from "./reconnect-window";
import { ModePick } from "./mode-pick";
import { usePages } from "./use-pages";
import { tableReads } from "./reads";
import { Composer, runsHere } from "./composer";
import { BackRoom, useBackRoom, useThinking } from "./back-room";
import { bridge, useLocal } from "./computer";
import { useMyThinking } from "./thinking";
import { useDictate } from "./dictate";
import { ComputerWindows, type ComputerApi, type Pane } from "./computer-windows";
import { SearchIcon, SidebarIcon, TerminalIcon } from "@/components/icons";
import { ChatSearch } from "./chat-search";
import styles from "./room.module.css";
import { firstName } from "@/lib/names";
import { formatAgo } from "@/lib/time";
import { useLastSeen } from "@/components/last-seen";
import { fitHeight, useDraft } from "@/components/text-box";
import { namesMe, pingsMe, useNeeds, type Need } from "@/lib/chime";
import { EFFORT_LEVELS, slashEntry } from "@/lib/slash.mjs";
// Windows and views opened now and then are fetched when first opened, so a room's first load carries none of them.
const ConnectModal = dynamic(() => import("./connect-modal").then((m) => m.ConnectModal), { ssr: false });
const WhereWindow = dynamic(() => import("./where-window").then((m) => m.WhereWindow), { ssr: false });
const NewDecision = dynamic(() => import("./new-decision").then((m) => m.NewDecision), { ssr: false });
const ClientPage = dynamic(() => import("./client-page").then((m) => m.ClientPage), { ssr: false });
const SettingsForm = dynamic(() => import("./settings/settings-form").then((m) => m.SettingsForm), { ssr: false });
const SandboxReview = dynamic(() => import("./sandbox-review").then((m) => m.SandboxReview), { ssr: false });
const ChatSetup = dynamic(() => import("./chat-setup").then((m) => m.ChatSetup), { ssr: false });

const byTime = <T extends { created_at: string }>(a: T, b: T) => a.created_at.localeCompare(b.created_at);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

type Change = { table?: string; record?: Record<string, unknown> };
type View = "table" | "chat" | "client" | "logs" | "settings" | "sandbox";

// Times from the server and from this computer are written differently; they are compared as moments, not as text.
const after = (a: string, b: string) => new Date(a).getTime() > new Date(b).getTime();


// "5m", "3h", "2d": how long ago, in as few letters as fit beside a name.
function shortAgo(iso: string) {
  const mins = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000));
  return mins < 1 ? "now" : mins < 60 ? `${mins}m` : mins < 24 * 60 ? `${Math.floor(mins / 60)}h` : `${Math.floor(mins / 1440)}d`;
}

export function Room({ table, me, initialMembers, initialChats, initialMessages, initialDecisions, initialJobs, initialConnections, initialRequests, initialChatId, initialView, initialTasks, initialChanges, initialSandboxes, initialSandboxSettings, initialSandbox }: {
  table: { id: string; name: string; main_owner?: string | null };
  me: Member;
  initialMembers: Member[];
  initialChats: Chat[];
  initialMessages: Message[];
  initialDecisions: Decision[];
  initialJobs: Job[];
  initialConnections: Connection[];
  initialRequests: Request[];
  initialChatId: string;
  initialView: View;
  initialTasks: Task[];
  initialChanges: SandboxChange[];
  initialSandboxes: SandboxRow[];
  initialSandboxSettings: { ours: string | null; cap: number | null; paths: string };
  initialSandbox: string | null;
}) {
  const supabase = useMemo(() => browserClient(), []);
  // Which clients have a copy of their own is kept apart from the people (clients can read those), and laid over
  // them here for the team.
  const boxes = useRef(new Map(initialSandboxes.map((b) => [b.member_id, b])));
  const boxed = useCallback((list: Member[]) => list.map((m) => {
    const b = boxes.current.get(m.id);
    return { ...m, client_mode: b?.mode ?? "chat", sandbox_branch: b?.branch ?? null, sandbox_url: b?.url ?? null } as Member;
  }), []);
  const [members, setMembersRaw] = useState(() => boxed(initialMembers));
  const setMembers = useCallback((next: Member[] | ((prev: Member[]) => Member[])) => setMembersRaw((prev) => boxed(typeof next === "function" ? next(prev) : next)), [boxed]);
  const [chats, setChats] = useState(initialChats);
  const [messages, setMessages] = useState(initialMessages);
  const [decisions, setDecisions] = useState(initialDecisions);
  const [jobs, setJobs] = useState(initialJobs);
  const [tasks, setTasks] = useState(initialTasks);
  // Clients' own copies: what each changed there, whose copy is open in the middle, and where the versions open.
  const [changes, setChanges] = useState(initialChanges);
  const [sandboxOf, setSandboxOf] = useState<string | null>(initialSandbox);
  const [links, setLinks] = useState(initialSandboxSettings);
  // When this person last cleared the list of work: what finished before then is not shown to them.
  const [connections, setConnections] = useState(initialConnections);
  // Bringing your AI: "Where should it work?" first; the older Connect message only when asked for (or for ChatGPT).
  const [connectOpen, setConnectOpen] = useState(false);
  const [olderWay, setOlderWay] = useState(false);
  const [requests, setRequests] = useState(initialRequests);
  const [askingFor, setAskingFor] = useState<Request | null>(null);
  const [notice, setNotice] = useState("");
  // Something pressed did not go through: the screen goes back to how it was, and this says so for a few seconds.
  // Before, each of these failures was silent and the new value stayed showing as if it had been kept.
  const [failed, setFailed] = useState("");
  const failTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const didNotTake = useCallback((message?: string) => {
    setFailed(message || "That did not go through. Try again.");
    if (failTimer.current) clearTimeout(failTimer.current);
    failTimer.current = setTimeout(() => setFailed(""), 6000);
  }, []);
  const [chatId, setChatId] = useState(initialChatId);
  // The room opens on the table itself; a chat opens from there or from the list.
  const [view, setView] = useState<View>(initialView);
  // A person opens in a window over the room, wherever you are in it.
  const [personId, setPersonId] = useState<string | null>(null);
  const [editingMe, setEditingMe] = useState(false);
  // Whose side is being looked at, when there is more than one client.
  const [clientId, setClientId] = useState<string | null>(null);
  const [tableName, setTableName] = useState(table.name);
  // Who the main owner is changes with a hand-over: read again whenever someone's role changes.
  const [mainOwnerId, setMainOwnerId] = useState<string | null>(table.main_owner ?? null);
  const [inviting, setInviting] = useState(false);
  // The model the table's own answer is written on; null leaves it to the AI that writes it.
  const [online, setOnline] = useState<Set<string>>(() => new Set([me.id]));
  const [live, setLive] = useState(false);
  const [gone, setGone] = useState(false);
  // What is waiting to go with the next message, and the windows of an AI and of the table.
  const attach = useAttach(supabase, table.id, me.id);
  const [aiOf, setAiOf] = useState<string | null>(null);
  // Their own AI's commands and skills: read for this person alone, never with the team's view of connections.
  const [myCommands, setMyCommands] = useState<Command[]>([]);
  const readCommands = useCallback(async () => {
    const { data, error } = await supabase.rpc("my_commands", { t: table.id });
    if (error) console.warn("[commands] could not be read:", error.code);
    else setMyCommands((data as Command[] | null) ?? []);
  }, [supabase, table.id]);
  useEffect(() => { readCommands(); }, [readCommands]);
  // What this person's own full Claude Code is waiting for them to allow. Only they can read it (row level security).
  const [setTab, setSetTab] = useState<"general" | "people" | "clients">("general");
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const readApprovals = useCallback(async () => {
    const { data, error } = await supabase.from("approvals").select(APPROVAL_COLUMNS).eq("table_id", table.id).eq("status", "waiting").order("created_at");
    if (error) console.warn("[approvals] could not be read:", error.code);
    else setApprovals((data as Approval[] | null) ?? []);
  }, [supabase, table.id]);
  useEffect(() => { readApprovals(); }, [readApprovals]);
  // While something waits, or their own AI is at work and may ask, look again every few seconds: a live push can be
  // lost, and a request now waits for its person for as long as its work runs, so a lost one must still show.
  const myWorkGoing = jobs.some((j) => j.member_id === me.id && (j.status === "running" || j.status === "queued"));
  useEffect(() => {
    if (!approvals.length && !myWorkGoing) return;
    const t = setInterval(readApprovals, 5000);
    return () => clearInterval(t);
  }, [approvals.length, myWorkGoing, readApprovals]);
  const { pages, pageVersions, pageComments, pageValues, pins, setPins, openPage, setOpenPage, pagesOpen, setPagesOpen, viewing, setViewing, readPages, applyPage, pagesByJob } = usePages(supabase, table.id, me.id);
  const channelRef = useRef<RealtimeChannel | null>(null);
  // Who else has a page open: told through the team's own presence, never stored.
  const presenceRef = useRef<{ at: number; page: string | null }>({ at: Date.now(), page: null });
  // The realtime server allows each person five presence changes in thirty seconds and closes their whole team channel
  // past that, so presence carries only what changes rarely, at most four times in thirty seconds and once a second,
  // the newest state last. Typing goes over its own channel (below).
  const toldAt = useRef<number[]>([]);
  const tellLater = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tracked = useCallback((ch: RealtimeChannel) => {
    toldAt.current = [...toldAt.current.filter((t) => Date.now() - t < PRESENCE_WINDOW), Date.now()];
    return ch.track(presenceRef.current).catch((e: unknown) => console.warn("[presence] could not be told:", e));
  }, []);
  const tell = useCallback((patch: Partial<{ page: string | null }>) => {
    presenceRef.current = { ...presenceRef.current, ...patch, at: Date.now() };
    if (tellLater.current) return;
    const send = () => {
      tellLater.current = null;
      const ch = channelRef.current;
      if (!ch) return;
      const wait = presenceWait(toldAt.current, Date.now());
      if (wait > 0) { tellLater.current = setTimeout(send, wait); return; }
      tracked(ch);
    };
    send();
  }, [tracked]);
  useEffect(() => () => { if (tellLater.current) clearTimeout(tellLater.current); }, []);
  useEffect(() => { tell({ page: openPage }); }, [openPage, tell]);
  const [typers, setTypers] = useState<{ who: string; chat: string; since: number }[]>([]);
  // Typing: said once when it starts, and again when it stops (4 s after the last key, on sending, or leaving the chat).
  const typingStop = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingChannel = useRef<RealtimeChannel | null>(null);
  const typingNow = useRef<{ chat: string | null; since: number; sentAt: number }>({ chat: null, since: 0, sentAt: 0 });
  const sayTyping = useCallback((chat: string | null) => {
    const t = typingNow.current;
    typingNow.current = { chat, since: chat === t.chat ? t.since : Date.now(), sentAt: Date.now() };
    typingChannel.current?.send({ type: "broadcast", event: "typing", payload: { m: me.id, chat, since: typingNow.current.since } })
      .catch((e: unknown) => console.warn("[typing] could not be told:", e));
  }, [me.id]);
  const stopTyping = useCallback(() => {
    if (typingStop.current) clearTimeout(typingStop.current);
    typingStop.current = null;
    if (typingNow.current.chat) sayTyping(null);
  }, [sayTyping]);
  const typed = useCallback((text: string, where: string | undefined) => {
    if (!where || !text.trim()) return stopTyping();
    // Said when it starts, then again every few seconds while it goes on: a line not heard again fades by itself.
    if (typingNow.current.chat !== where || Date.now() - typingNow.current.sentAt > TYPING_AGAIN) sayTyping(where);
    if (typingStop.current) clearTimeout(typingStop.current);
    typingStop.current = setTimeout(stopTyping, 4000);
  }, [sayTyping, stopTyping]);
  const [tableOpen, setTableOpen] = useState(false);
  const [draft, setDraft] = useDraft(`lt-draft:${table.id}`);
  // Sent or emptied: no longer typing; nor once they leave the chat or the page.
  useEffect(() => { if (!draft.trim()) stopTyping(); }, [draft, stopTyping]);
  useEffect(() => stopTyping, [chatId, stopTyping]);
  const [rightOpen, setRightOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // The sidebar put away on a wide screen (kept per device), and whether it is showing over the room for the moment.
  const [sideAway, setSideAway] = useState(false);
  const [sidePeek, setSidePeek] = useState(false);
  useEffect(() => { try { setSideAway(localStorage.getItem("lt-sidebar") === "away"); } catch {} }, []);
  const putSideAway = (away: boolean) => {
    setSideAway(away);
    setSidePeek(false);
    try { localStorage.setItem("lt-sidebar", away ? "away" : "shown"); } catch {}
  };
  // The window that sets a chat up: a new one from "+", or an existing one.
  const [setupFor, setSetupFor] = useState<Chat | "new" | null>(null);
  const [newName, setNewName] = useState("");
  const [asking, setAsking] = useState(false);
  // The live channel is set up once; it reaches the newest dropChat through this.
  const dropRef = useRef<(id: string) => void>(() => {});
  // The handler of the team's live channel, used by each private room's own channel too.
  const handlerRef = useRef<((kind: "INSERT" | "UPDATE") => (msg: { payload: unknown }) => void) | null>(null);
  const chatIdRef = useRef(initialChatId);
  const viewRef = useRef<View>(initialView);
  const generalRef = useRef<string | null>(initialChats.find((c) => c.is_general)?.id ?? null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const atBottom = useRef(true);
  const lastTop = useRef(0);
  const known = useRef(new Set(initialMembers.map((m) => m.id)));

  const byId = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  // This person as the table has them now: their role can change while the page is open (the table handed over).
  const self = byId.get(me.id) ?? me;
  const seen = useLastSeen(supabase, table.id, self.role !== "client");
  // What this person may change: owners everything, a developer what an owner turned on for them.
  const mayTable = self.role === "owner" || !!self.can_settings;
  const mayInvite = self.role === "owner" || !!self.can_invite;
  const mayClients = self.role === "owner" || !!self.can_clients;
  const settingsTabs = ([...(mayTable ? ["general"] : []), ...(self.role === "owner" ? ["people"] : []), ...(mayClients ? ["clients"] : [])]) as ("general" | "people" | "clients")[];
  const maySettings = settingsTabs.length > 0;
  // People waiting to be let in with the table's code. Only owners can read them (row level security) or answer.
  const iOwn = self.role === "owner";
  const [joins, setJoins] = useState<Join[]>([]);
  const readJoins = useCallback(async () => {
    if (!iOwn) return setJoins([]);
    const { data, error } = await supabase.from("join_requests").select("id, name, email, note, created_at").eq("table_id", table.id).eq("status", "waiting").order("created_at");
    if (error) console.warn("[joins] could not be read:", error.code);
    else setJoins((data as Join[] | null) ?? []);
  }, [supabase, table.id, iOwn]);
  useEffect(() => { readJoins(); }, [readJoins]);
  const readJoinsRef = useRef(readJoins);
  readJoinsRef.current = readJoins;
  // Clients who wrote since this person last opened their chat, for whoever may write back.
  const [wrote, setWrote] = useState<{ client: string; at: string }[]>([]);
  const readWrote = useCallback(async () => {
    if (!mayClients) return setWrote([]);
    const { data, error } = await supabase.rpc("clients_wrote", { t: table.id });
    if (error) console.warn("[client wrote] could not be read:", error.code);
    else setWrote((data as { client: string; at: string }[] | null) ?? []);
  }, [supabase, table.id, mayClients]);
  useEffect(() => { readWrote(); }, [readWrote]);
  const readWroteRef = useRef(readWrote);
  readWroteRef.current = readWrote;
  const readClient = useCallback((client: string, upto: string) => {
    setWrote((prev) => prev.filter((w) => w.client !== client || w.at > upto));
    supabase.rpc("client_chat_read", { m: client, upto }).then(({ error }: { error: { code?: string } | null }) => { if (error) console.warn("[client wrote] could not be marked read:", error.code); });
  }, [supabase]);
  // The tab says so too, so a request or a client's message is seen from another tab.
  const tabCount = approvals.length + wrote.length;
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\) /, "");
    document.title = tabCount ? `(${tabCount}) ${base}` : base;
  }, [tabCount]);
  // Someone naming this person in a chat they are not looking at (or while the tab is away), heard as it arrives.
  const [mentions, setMentions] = useState<{ id: string; who: string; chat: string }[]>([]);
  const mentionRef = useRef<(m: Message) => void>(() => {});
  mentionRef.current = (m: Message) => {
    if (m.member_id === me.id || m.by_ai || m.kind !== "chat" || !namesMe(m.body, firstName(self.display_name))) return;
    const pinged = pingsMe(m.body, firstName(self.display_name));
    if (!pinged && !document.hidden && m.chat_id === chatIdRef.current && viewRef.current === "chat") return;
    const who = byId.get(m.member_id)?.display_name ?? "Someone";
    const where = chatById.get(m.chat_id)?.name ?? "a chat";
    setMentions((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev.slice(-30), { id: m.id, who: firstName(who), chat: where }]));
  };
  // Their own AI finishing something while they are not looking at it (another chat, another window, the tab away or
  // minimized): as Claude's own app does, a sound and a desktop notice, so they can turn to something else while it
  // works. Read from the jobs however they arrived (a live push, or the catch-up after a quiet connection), so a
  // background tab whose live connection slept still hears it.
  const [finished, setFinished] = useState<{ id: string; chat: string }[]>([]);
  const jobWas = useRef<Map<string, string> | null>(null);
  const openedAt = useRef(Date.now());
  useEffect(() => {
    const was = jobWas.current;
    jobWas.current = new Map(jobs.map((j) => [j.id, j.status]));
    if (!was) return;
    const away = document.hidden || !document.hasFocus() || viewRef.current !== "chat";
    const done = jobs.filter((j) => j.status === "done" && j.member_id === me.id && ["answer", "look", "work", "combine"].includes(j.kind)
      && was.get(j.id) !== "done" && (was.has(j.id) || Date.parse(j.created_at) > openedAt.current)
      && (away || j.chat_id !== chatIdRef.current));
    if (done.length) setFinished((prev) => [...prev, ...done.filter((j) => !prev.some((x) => x.id === j.id))
      .map((j) => ({ id: j.id, chat: chats.find((c) => c.id === j.chat_id)?.name ?? "a chat" }))].slice(-30));
  }, [jobs, me.id, chats]);
  // Everything that needs this person makes a sound when it is new: their AI asking, being named, a client writing,
  // someone asking to join, their AI done with something long.
  const needs = useMemo<Need[]>(() => [
    ...approvals.map((a) => ({ key: `a:${a.id}`, title: "Your AI is asking", body: a.kind === "question" ? "Your AI has a question for you." : "Your AI wants your OK to go on." })),
    ...mentions.map((x) => ({ key: `m:${x.id}`, title: `${x.who} needs you`, body: `${x.who} named you in #${x.chat}.` })),
    ...wrote.map((w) => {
      const who = byId.get(w.client);
      return { key: `w:${w.client}:${w.at}`, title: "A client wrote", body: `${who ? (who.test ? who.display_name : firstName(who.display_name)) : "A client"} wrote to the table.` };
    }),
    ...joins.map((j) => ({ key: `j:${j.id}`, title: "Someone is asking to join", body: `${firstName(j.name)} is asking to join.` })),
    ...finished.map((f) => ({ key: `f:${f.id}`, title: "Your AI is done", body: `Your AI finished in #${f.chat}.` })),
  ], [approvals, mentions, wrote, joins, byId, finished]);
  useNeeds(needs);
  const [settingsFocus, setSettingsFocus] = useState<string | null>(null);
  const openSettings = (tab?: "general" | "people" | "clients", focus: string | null = null) => {
    const t = tab && settingsTabs.includes(tab) ? tab : settingsTabs[0];
    if (!t) return;
    setSettingsFocus(focus);
    setSetTab(t);
    go("settings", `${base}/settings`);
  };
  // The table's settings are read once here, so Settings is whole the moment it is opened.
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const readsSettings = self.role === "owner" || !!self.can_settings || !!self.can_clients;
  useEffect(() => {
    if (!readsSettings) return;
    let cancelled = false;
    // A failed read leaves it to Settings itself, which reads again when opened and says so if it still cannot.
    import("./settings/settings-form").then((m) => m.loadSettings(supabase, table.id)).then((d) => { if (!cancelled) setSettings(d); })
      .catch((e: Error) => console.warn("[settings]", e.message))
      .finally(() => { if (!cancelled) setSettingsRead(true); });
    return () => { cancelled = true; };
  }, [supabase, table.id, readsSettings]);
  const [settingsRead, setSettingsRead] = useState(false);
  // The table's repository, so a file an AI names in its answer links to it there (the team reads it; settings keep it).
  // Read once here and handed to the windows that show it; undefined while it is not known yet. Whoever reads the
  // settings already has it from them, so it is not read a second time.
  const [tableRepo, setTableRepo] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (readsSettings && !settingsRead) return;
    if (readsSettings && settings?.repo !== undefined) { setTableRepo(settings.repo); return; }
    let cancelled = false;
    supabase.from("table_code").select("repo_url").eq("table_id", table.id).maybeSingle()
      .then(({ data, error }: { data: { repo_url: string } | null; error: { code?: string } | null }) => {
        if (error) console.warn("[repo] the table's repository could not be read:", error.code);
        else if (!cancelled) setTableRepo(data?.repo_url ?? null);
      });
    return () => { cancelled = true; };
  }, [supabase, table.id, settings?.repo, readsSettings, settingsRead]);
  const chatById = useMemo(() => new Map(chats.map((c) => [c.id, c])), [chats]);
  const requestById = useMemo(() => new Map(requests.map((r) => [r.id, r])), [requests]);
  const clients = members.filter((m) => m.role === "client");
  const client = clients[0];
  // Who hears a decision meant for the client: one client by name; with several, every one of them.
  const clientName = clients.length > 1 ? "every client" : client?.display_name ?? "the client";
  const chat = chatById.get(chatId) ?? chats[0];
  // Every file sent in this chat stays reachable for the AIs: its links are signed afresh when opened or written in.
  const renewLinks = useFreshLinks(supabase, chat?.id);
  // How many messages wait in each chat, beside it in the sidebar, counted live as they arrive.
  const { unread, heard, readUnread } = useUnread({ supabase, tableId: table.id, meId: me.id, openChat: view === "chat" ? chat?.id ?? null : null });
  const heardRef = useRef(heard);
  heardRef.current = heard;
  const readUnreadRef = useRef(readUnread);
  readUnreadRef.current = readUnread;
  const unset = chat?.set_up === false;
  const myConnection = connections.find((c) => !c.revoked_at && c.member_id === me.id);
  // What this person wrote at this table, in any chat, oldest first, for the up arrow, as Claude Code keeps a project's
  // history (messages with files are left out: their words may be only the files' names; a repeat counts once).
  // Up to when, in the open chat, an AI has started on something: one's own messages after it can still be changed
  // or taken back (the server checks again, and says when an AI got there first).
  const aiFrom = useMemo(() => {
    let at = "";
    for (const m of messages) if (m.chat_id === chat?.id && m.by_ai && m.created_at > at) at = m.created_at;
    for (const j of jobs) if (j.chat_id === chat?.id && !["listen", "notes", "catchup"].includes(j.kind) && ["running", "done", "waiting"].includes(j.status) && j.created_at > at) at = j.created_at;
    return at;
  }, [messages, jobs, chat?.id]);
  const editMessage = useCallback(async (m: Message, words: string) => {
    const w = words.trim();
    if (!w || w === m.body) return true;
    const before = m.body;
    setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, body: w, meta: { ...x.meta, edited: new Date().toISOString() } } : x)));
    const { data, error } = await supabase.rpc("edit_message", { m: m.id, words: w });
    if (error || data?.status === "started") {
      setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, body: before } : x)));
      didNotTake(data?.status === "started" ? "An AI already started on that message, so it stays as it was." : undefined);
      if (error) console.warn("[edit]", error.code);
      return data?.status === "started";
    }
    return true;
  }, [supabase, didNotTake]);
  const takeBack = useCallback(async (m: Message) => {
    setMessages((prev) => prev.filter((x) => x.id !== m.id));
    const { data, error } = await supabase.rpc("take_back_message", { m: m.id });
    if (error || data?.status === "started") {
      setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m].sort(byTime)));
      didNotTake(data?.status === "started" ? "An AI already started on that message, so it stays." : undefined);
      if (error) console.warn("[take back]", error.code);
    }
  }, [supabase, didNotTake]);
  const sentHere = useMemo(() => {
    const said = messages.filter((m) => m.member_id === me.id && !m.by_ai && (m.kind ?? "chat") === "chat" && !m.meta?.files?.length && m.body.trim())
      .sort((a, b) => a.created_at.localeCompare(b.created_at)).map((m) => m.body);
    return said.filter((b, i) => b !== said[i + 1]).slice(-100);
  }, [messages, me.id]);
  // Their own computer's terminal (computer.tsx): only while their AI runs as their full Claude Code, which
  // can already run commands there with their approval.
  const canComputer = self.role !== "client" && myConnection?.kind === "claude" && !!myConnection.full_claude;
  const { local, refresh: refreshLocal } = useLocal(supabase, table.id, canComputer);
  // Rewinding, as Claude Code does: the chat goes back to before one of your own messages, and its words come back to the
  // box. Offered while nobody else has written since (the server checks again); everything after it is yours or the AIs'.
  const othersFrom = useMemo(() => {
    let at = "";
    for (const m of messages) if (m.chat_id === chat?.id && !m.by_ai && m.member_id !== me.id && m.created_at > at) at = m.created_at;
    return at;
  }, [messages, chat?.id, me.id]);
  // What their own AI changed in their folder on the requests a rewind would remove: undone through their own computer,
  // first, so the chat only goes back once the files have (or with nothing to undo).
  const changedAfter = useCallback((m: Message) => messages
    .filter((x) => x.chat_id === m.chat_id && x.created_at >= m.created_at && x.by_ai && x.member_id === me.id && x.meta?.job && /^changed \d+ files? in /.test(x.meta?.read ?? ""))
    .map((x) => x.meta!.job as string), [messages, me.id]);
  const [rewindAsk, setRewindAsk] = useState<Message | null>(null);
  const [scheduling, setScheduling] = useState<string | null>(null);
  const rewind = useCallback(async (m: Message, undo = false) => {
    let said = "";
    if (undo && local) {
      try {
        const r = await bridge(local, table.id, "/undo", { jobs: changedAfter(m) }) as { undone?: string[]; kept?: string[] };
        const n = r.undone?.length ?? 0;
        said = `Put back ${n} file${n === 1 ? "" : "s"}.`;
        if (r.kept?.length) said += ` Kept ${r.kept.length} you changed since: ${r.kept.slice(0, 3).join(", ")}${r.kept.length > 3 ? "..." : ""}`;
      } catch (e) {
        didNotTake(`Your computer could not undo the changes, so nothing was rewound. ${(e as Error).message}`);
        return;
      }
    }
    const { data, error } = await supabase.rpc("rewind_chat", { m: m.id });
    if (error || data?.status !== "rewound") {
      didNotTake(data?.status === "others" ? "Someone else wrote after that message, so the chat can't go back past their words." : undefined);
      if (error) console.warn("[rewind]", error.code);
      return;
    }
    setMessages((prev) => prev.filter((x) => x.chat_id !== m.chat_id || x.created_at < m.created_at));
    setDraft((d) => (d.trim() ? `${m.body}\n${d}` : m.body));
    requestAnimationFrame(() => { fitHeight(inputRef.current, 200); inputRef.current?.focus(); });
    if (said) setNotice(said);
  }, [supabase, didNotTake, setDraft, local, table.id, changedAfter]);
  // Talking into the box: what is said goes in after what was already written, live as it is heard where the browser
  // can, and all at once when their own computer writes it out.
  const talkBase = useRef<string | null>(null);
  const talk = useDictate({ local, table: table.id, write: (words, final) => {
    talkBase.current ??= draft;
    const base = talkBase.current;
    setDraft(words ? base + (base && !/\s$/.test(base) ? " " : "") + words : base);
    if (final) talkBase.current = null;
    requestAnimationFrame(grow);
  } });
  useEffect(() => { if (talk.error) { attach.setError(talk.error); talk.setError(""); } }, [talk.error]);
  const computer = useRef<ComputerApi>(null);
  // Run on a command in an answer by their own AI, and nobody else's: in their own terminal, as they press it.
  const runLine = useCallback((line: string) => computer.current?.run(line), []);
  // A file an answer names, pressed: opened in my editor on my own computer, at its line, through my connection, which
  // opens only files in my own folder. Not on this computer: its place on GitHub when there is one.
  const openFile = useCallback(async (path: string, line: number | null, href: string | null) => {
    if (!local) { if (href) window.open(href, "_blank", "noopener"); return; }
    try { await bridge(local, table.id, "/open", { path, line }); }
    catch (e) {
      if (href) window.open(href, "_blank", "noopener");
      else setNotice(e instanceof Error ? e.message : "That file could not be opened.");
    }
  }, [local, table.id]);
  const [shownPanes, setShownPanes] = useState<Pane[]>([]);
  // "!" and a command runs it in their terminal, as in Claude Code; nothing goes to the chat. ("!!!" is just words.)
  function bang(body: string) {
    const line = canComputer ? body.match(/^!\s*([^!\s][\s\S]*)$/)?.[1] : null;
    if (!line) return false;
    if (!local) { setNotice("Your terminal opens once your computer's connection is on and up to date."); return true; }
    setDraft("");
    requestAnimationFrame(grow);
    computer.current?.run(line);
    setNotice("");
    return true;
  }
  // Coming back to Longtable with your own AI off: the reconnect window, once a tab (Close means not again here). A
  // drop while the page is open needs no window: the connection comes back by itself.
  const [reconnecting, setReconnecting] = useState<Connection | null>(null);
  const shutKey = `lt-reconnect-shut-${table.id}`;
  useEffect(() => {
    const mine = initialConnections.find((c) => !c.revoked_at && c.member_id === me.id);
    let shut = false;
    try { shut = sessionStorage.getItem(shutKey) === "1"; } catch {}
    if (mine && !isOnline(mine) && !shut) setReconnecting(mine);
    // Only as the page opens.
  }, []);
  // A table where your AI has no place yet, once your computer is linked: "Where should it work?" opens by itself,
  // once a tab (Not now means not again here). Someone with no computer linked yet is shown it from Connect.
  const whereKey = `lt-where-shut-${table.id}`;
  useEffect(() => {
    if (self.role === "client" || initialConnections.some((c) => !c.revoked_at && c.member_id === me.id)) return;
    try { if (sessionStorage.getItem(whereKey) === "1") return; } catch {}
    let cancelled = false;
    browserClient().rpc("my_devices").then(({ data }: { data: unknown }) => {
      if (!cancelled && Array.isArray(data) && data.length > 0) setConnectOpen(true);
    });
    return () => { cancelled = true; };
    // Only as the page opens.
  }, []);
  // What to call a person's AI: Claude or ChatGPT once it is connected, their AI before that.
  // Under each person in the sidebar: their AI, connected (a green dot) or not (a grey one). Nothing for someone who
  // never connected one.
  const aiState = (id: string) => {
    const mine = connections.filter((x) => !x.revoked_at && x.member_id === id).sort((a, b) => Number(b.kind === "claude") - Number(a.kind === "claude"));
    const on = mine.find((x) => isOnline(x));
    const c = on ?? mine[0];
    return c ? { word: c.kind === "codex" ? "Codex" : "Claude", on: !!on } : null;
  };
  const aiWord = (id: string) => { const c = connections.find((x) => !x.revoked_at && x.member_id === id); return c ? AI_NAME[c.kind] : "AI"; };
  // The note-taker reads along quietly: its job is never shown as the AIs at work. Nor is an answer started early beside
  // the listener while the listener is still deciding: until then it is the table thinking, and it may yet be stopped.
  const deciding = jobs.some((j) => j.chat_id === chat?.id && j.kind === "listen" && (j.status === "queued" || j.status === "running"));
  const working = jobs.filter((j) => j.chat_id === chat?.id && j.kind !== "notes" && j.kind !== "catchup" && !(j.early && deciding) && (["queued", "running", "waiting"].includes(j.status) || (j.status === "failed" && stillFailed(j, jobs, messages))))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  const thinking = useThinking({ messages, chat, working, connections, members, byId });

  const refreshMembers = useCallback(async () => {
    const { data } = await supabase.from("members").select(MEMBER_COLUMNS).eq("table_id", table.id).is("removed_at", null).order("created_at");
    if (data) {
      known.current = new Set((data as Member[]).map((m) => m.id));
      setMembers(data as Member[]);
    }
  }, [supabase, table.id]);

  // Live pushes can be lost (a reconnect, the server moving its database feed), so the room also reads the
  // database: when the channel opens or reopens, when the tab comes back, and every few seconds while an AI is
  // working or a decision is on its way out.
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event: string) => { if (event === "SIGNED_OUT") window.location.href = "/sign-in"; });
    return () => data.subscription.unsubscribe();
  }, [supabase]);
  // Reads can overlap. One is thrown away only when a newer one has already been put on the page: on a slow link
  // each still lands, and an older one never undoes a newer one.
  const reads = useRef(0);
  const shown = useRef(0);
  // When the last live change arrived. A read that began before it may hold the state from before it, so it is not
  // put on the page; another read follows instead (at most a few times, so a busy table still settles).
  const pushedAt = useRef(0);
  const retries = useRef(0);
  // When this page was made from the server's read, and whether the team's channel has been joined since.
  const loadedAt = useRef(typeof performance === "undefined" ? 0 : performance.now());
  const joined = useRef(false);
  // A light read, every few seconds while work runs, takes only what work changes (messages, jobs, tasks, and
  // decisions while one is on its way out); everything else is read whole at most every 30 seconds. Pages and the
  // person's commands arrive live and change rarely, so even a whole read takes them at most once a minute.
  const lastFull = useRef(Date.now());
  const lastRare = useRef(Date.now());
  const delivering = useRef(false);
  const read = useMemo(() => tableReads(supabase, table.id), [supabase, table.id]);
  const catchUp = useCallback(async (light = false) => {
    const mine = ++reads.current;
    const began = performance.now();
    if (!light) lastFull.current = Date.now();
    const none = Promise.resolve({ data: null });
    const ask = (go: boolean, read: () => PromiseLike<{ data: unknown }>) => (go ? read() : none);
    if (!light) { readApprovals(); readJoinsRef.current(); readWroteRef.current(); readUnreadRef.current(); }
    const [{ data: recent }, { data: inFlight }, { data: ds }, { data: rq }, { data: cs }, { data: tk }, { data: sc }, { data: bx }, { data: ch }] = await Promise.all([
      read.messages(light ? 40 : 100),
      read.jobs(),
      ask(!light || delivering.current, read.decisions),
      ask(!light, read.requests),
      ask(!light, read.connections),
      read.tasks(),
      ask(!light, read.changes),
      ask(!light, read.sandboxes),
      ask(!light, read.chats),
    ]);
    if (mine < shown.current) return;
    if (pushedAt.current > began && retries.current < 3) {
      retries.current++;
      setTimeout(() => catchUpRef.current?.(light), 700);
      return;
    }
    retries.current = 0;
    // The table was closed, or this person was taken off it, with no word reaching this page.
    if (!light) {
      const { data: still, error: gone } = await supabase.from("members").select("id").eq("id", me.id).is("removed_at", null).maybeSingle();
      if (!gone && !still) return setGone(true);
    }
    if (mine < shown.current) return;
    shown.current = mine;
    if (tk) setTasks(tk as Task[]);
    // The chat list too: one made, renamed or deleted while this page missed the word is put right here.
    if (ch && (ch as Chat[]).length) setChats((ch as Chat[]).slice().sort(byTime));
    if (sc) setChanges(sc as SandboxChange[]);
    if (bx) { boxes.current = new Map((bx as SandboxRow[]).map((b) => [b.member_id, b])); setMembers((prev) => [...prev]); }
    if (recent) setMessages((prev) => {
      const have = new Set(prev.map((m) => m.id));
      const fresh = (recent as Message[]).filter((m) => !have.has(m.id));
      return fresh.length ? arrived(prev, fresh) : prev;
    });
    if (inFlight) setJobs(inFlight as Job[]);
    if (ds) setDecisions(ds as unknown as Decision[]);
    if (rq) setRequests(rq as Request[]);
    if (cs) setConnections(cs as Connection[]);
    if (!light && Date.now() - lastRare.current >= 60000) {
      lastRare.current = Date.now();
      readCommands();
      readPages();
    }
  }, [supabase, read, me.id, readCommands, readPages, readApprovals]);

  const catchUpRef = useRef<((light?: boolean) => void) | null>(null);
  catchUpRef.current = catchUp;

  const loadDecision = useCallback(async (id: string) => {
    const { data } = await supabase.from("decisions").select(DECISION_COLUMNS).eq("id", id).maybeSingle();
    if (data) setDecisions((prev) => [...prev.filter((d) => d.id !== id), data as unknown as Decision]);
  }, [supabase]);

  // Live: messages, chats and decisions, plus who is here, all on the table's private team channel.
  useEffect(() => {
    let channel: RealtimeChannel | null = null;
    let cancelled = false;
    const onChange = (kind: "INSERT" | "UPDATE") => ({ payload }: { payload: unknown }) => {
      pushedAt.current = performance.now();
      const { table: name, record } = (payload ?? {}) as Change;
      if (!record) return;
      if (applyPage(name, record)) return;
      if (name === "join_requests") { readJoinsRef.current(); return; }
      if (name === "client_wrote") { readWroteRef.current(); return; }
      if (name === "messages") {
        const m = record as unknown as Message;
        // Taken back by its writer: gone from every screen.
        if ((record as { deleted?: boolean }).deleted) { setMessages((prev) => prev.filter((x) => x.id !== m.id)); return; }
        setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev.map((x) => (x.id === m.id ? { ...x, ...m } : x)) : arrived(prev, [m])));
        if (kind === "INSERT") { mentionRef.current(m); heardRef.current(m); }
        if (!known.current.has(m.member_id)) refreshMembers();
      } else if (name === "members") {
        const { id, display_name, role, color, created_at, avatar, name_color, status, bubble, test } = record as unknown as Member;
        const fresh: Member = { id, display_name, role, color, created_at, avatar, name_color, status, bubble, test };
        // This person cleared their list of work somewhere else: it is cleared here too.
        // Taken off the table: gone from the list, and if it is this person, their page closes.
        if ((record as { removed_at?: string | null }).removed_at) {
          if (id === me.id) setGone(true);
          setMembers((prev) => prev.filter((m) => m.id !== id));
          return;
        }
        known.current.add(id);
        supabase.from("tables").select("main_owner").eq("id", table.id).maybeSingle()
          .then(({ data }: { data: { main_owner: string | null } | null }) => { if (data) setMainOwnerId(data.main_owner); });
        // What a person may change comes with the change too; anything the record leaves out keeps what was known, so
        // a change to someone never wipes their access from the screen.
        const access = Object.fromEntries((["can_settings", "can_invite", "can_clients"] as const)
          .filter((k) => k in (record as object)).map((k) => [k, (record as Record<string, unknown>)[k]]));
        setMembers((prev) => (prev.some((m) => m.id === id)
          ? prev.map((m) => (m.id === id ? { ...m, ...fresh, ...access } : m))
          : [...prev, { ...fresh, ...access }]));
      } else if (name === "jobs") {
        const j = record as unknown as Job;
        setJobs((prev) => [...prev.filter((x) => x.id !== j.id), j]);
      } else if (name === "sandboxes") {
        const b = record as unknown as SandboxRow;
        boxes.current.set(b.member_id, b);
        setMembers((prev) => [...prev]);
      } else if (name === "sandbox_changes") {
        const c = record as unknown as SandboxChange;
        setChanges((prev) => [c, ...prev.filter((x) => x.id !== c.id)]);
      } else if (name === "tasks") {
        const t = record as unknown as Task;
        setTasks((prev) => [t, ...prev.filter((x) => x.id !== t.id)]);
      } else if (name === "connections") {
        const c = record as unknown as Connection;
        setConnections((prev) => [...prev.filter((x) => x.id !== c.id), { ...prev.find((x) => x.id === c.id), ...c }]);
        if (c.member_id === me.id) readCommands();
      } else if (name === "approvals") {
        // Only an id and whose it is come over the team's channel; the request itself is read by its person alone.
        if ((record as { member_id?: string }).member_id === me.id) readApprovals();
      } else if (name === "requests") {
        const r = record as unknown as Request;
        setRequests((prev) => [...prev.filter((x) => x.id !== r.id), r]);
      } else if (name === "chats") {
        const c = record as unknown as Chat;
        // A private chat changed somewhere: the team hears only that, never its name. The list is read again, and
        // shows it only to its people.
        if (c.private && !("name" in (record as object))) return catchUpRef.current?.();
        if ((record as { deleted?: boolean }).deleted) return dropRef.current(c.id);
        // The chat this person just named arrives here too, often before their own call returns: it takes the place of the
        // row already showing, keeping its key, so the list never shows it twice or redraws it.
        setChats((prev) => {
          const kept = prev.find((x) => x.id === c.id) ?? prev.find((x) => x.pending && x.name === c.name && x.created_by === c.created_by);
          const rest = prev.filter((x) => x !== kept && x.id !== c.id);
          // Still "being made" until this person's own call opens it, so the highlight never jumps back meanwhile.
          return [...rest, { ...c, local_key: kept?.local_key, pending: kept?.pending ?? false }].sort(byTime);
        });
      } else if (name === "decisions") {
        const d = record as unknown as Omit<Decision, "options">;
        if (kind === "INSERT") loadDecision(d.id);
        else setDecisions((prev) => {
          if (!prev.some((x) => x.id === d.id)) { loadDecision(d.id); return prev; }
          return prev.map((x) => (x.id === d.id ? { ...x, ...d, options: x.options } : x));
        });
      }
    };
    handlerRef.current = onChange;
    (async () => {
      await supabase.realtime.setAuth();
      if (cancelled) return;
      const ch = supabase.channel(`team:${table.id}`, { config: { private: true, presence: { key: me.id } } });
      channel = ch;
      ch.on("broadcast", { event: "INSERT" }, onChange("INSERT"))
        .on("broadcast", { event: "UPDATE" }, onChange("UPDATE"))
        .on("presence", { event: "sync" }, () => {
          const state = ch.presenceState() as Record<string, { page?: string | null }[]>;
          const ids = new Set(Object.keys(state));
          ids.add(me.id);
          setOnline(ids);
          const looking = new Map<string, string[]>();
          for (const [who, metas] of Object.entries(state)) for (const p of new Set(metas.map((x) => x.page).filter(Boolean) as string[])) looking.set(p, [...(looking.get(p) ?? []), who]);
          setViewing(looking);
          if ([...ids].some((id) => !known.current.has(id))) refreshMembers();
        })
        .subscribe(async (status: string) => {
          setLive(status === "SUBSCRIBED");
          if (status === "SUBSCRIBED") {
            channelRef.current = ch;
            presenceRef.current = { ...presenceRef.current, at: Date.now() };
            await tracked(ch);
            // The first join right after the page was made would only read again what the server just read for it
            // (about thirty requests for nothing). Rejoining, or joining late, may have missed something, so it reads.
            const first = !joined.current;
            joined.current = true;
            if (!first || performance.now() - loadedAt.current > 5000) {
              catchUp();
              refreshMembers();
            }
          }
          // Refused: if this person is no longer at the table (it was closed, or they were removed), stop trying.
          if (status === "CHANNEL_ERROR") {
            const { data, error } = await supabase.from("members").select("id").eq("id", me.id).maybeSingle();
            if (!error && !data) {
              setGone(true);
              supabase.removeChannel(ch);
            }
          }
        });
    })();
    return () => {
      cancelled = true;
      if (channel) supabase.removeChannel(channel);
    };
  }, [supabase, table.id, me.id, refreshMembers, loadDecision, catchUp, applyPage, tracked]);

  // Who is typing in which chat, for the bars over the box: the team's own channel for it, nothing stored. A person
  // not heard from for a few seconds (gone, closed the tab) is taken off.
  const heardTyping = useRef(new Map<string, { chat: string; since: number; at: number }>());
  const membersRef = useRef(members);
  membersRef.current = members;
  useEffect(() => {
    let gone = false;
    let ch: RealtimeChannel | null = null;
    const show = () => setTypers([...heardTyping.current].map(([who, t]) => ({ who, chat: t.chat, since: t.since })));
    (async () => {
      await supabase.realtime.setAuth();
      if (gone) return;
      const c = supabase.channel(`typing:${table.id}`, { config: { private: true, broadcast: { self: false } } });
      ch = c;
      c.on("broadcast", { event: "typing" }, ({ payload }: { payload: { m?: string; chat?: string | null; since?: number } }) => {
        const who = payload?.m;
        if (!who || who === me.id || !membersRef.current.some((p) => p.id === who)) return;
        if (payload.chat) heardTyping.current.set(who, { chat: payload.chat, since: Number(payload.since) || Date.now(), at: Date.now() });
        else heardTyping.current.delete(who);
        show();
      }).subscribe((status: string) => { if (status === "SUBSCRIBED") typingChannel.current = c; });
    })();
    const prune = setInterval(() => {
      const before = heardTyping.current.size;
      for (const [who, t] of heardTyping.current) if (Date.now() - t.at > TYPING_FADES) heardTyping.current.delete(who);
      if (heardTyping.current.size !== before) show();
    }, 1000);
    return () => {
      gone = true;
      clearInterval(prune);
      typingChannel.current = null;
      if (ch) supabase.removeChannel(ch);
    };
  }, [supabase, table.id, me.id]);

  // Each private room this person is in has its own live channel: what is said there never goes over the team's.
  const roomIds = chats.filter((c) => c.private && !c.pending).map((c) => c.id).sort().join(",");
  useEffect(() => {
    if (!roomIds) return;
    let cancelled = false;
    const subs: RealtimeChannel[] = [];
    (async () => {
      await supabase.realtime.setAuth();
      if (cancelled) return;
      for (const id of roomIds.split(",")) {
        const ch = supabase.channel(`room:${id}`, { config: { private: true } });
        ch.on("broadcast", { event: "INSERT" }, (m: { payload: unknown }) => handlerRef.current?.("INSERT")(m))
          .on("broadcast", { event: "UPDATE" }, (m: { payload: unknown }) => handlerRef.current?.("UPDATE")(m))
          .subscribe((status: string) => { if (status === "SUBSCRIBED" && performance.now() - loadedAt.current > 5000) catchUpRef.current?.(); });
        subs.push(ch);
      }
    })();
    return () => { cancelled = true; for (const ch of subs) supabase.removeChannel(ch); };
  }, [supabase, roomIds]);

  // Back to the tab: read what happened while it was away.
  useEffect(() => {
    const onShow = () => { if (document.visibilityState === "visible") catchUp(); };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [catchUp]);

  // While an AI is working or a decision is on its way out, check every few seconds; otherwise now and then. A lost
  // push only delays what anyone sees.
  const waitingOnSomething = jobs.some((j) => ["queued", "running", "waiting"].includes(j.status))
    || decisions.some((d) => d.status === "decided" && !d.delivered_at);
  delivering.current = decisions.some((d) => d.status === "decided" && !d.delivered_at);
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      catchUp(waitingOnSomething && Date.now() - lastFull.current < 30000);
    }, waitingOnSomething ? 4000 : 30000);
    return () => clearInterval(t);
  }, [waitingOnSomething, catchUp]);

  const items = useMemo(() => {
    const ms = messages.filter((m) => m.chat_id === chat?.id && m.kind !== "view").map((m) => ({ kind: "message" as const, created_at: m.created_at, m }));
    const ds = decisions.filter((d) => d.chat_id === chat?.id).map((d) => ({ kind: "decision" as const, created_at: d.created_at, d }));
    return [...ms, ...ds].sort(byTime);
  }, [messages, decisions, chat?.id]);
  // The newest answer, when it is a plan this person asked for and nothing has been said since: it offers Approve.
  const planToApprove = useMemo(() => {
    const last = items.at(-1);
    if (!last || last.kind === "decision" || !last.m.by_ai || !last.m.meta?.plan) return undefined;
    const asked = [...items].reverse().find((o) => o.kind !== "decision" && !o.m.by_ai);
    return asked && asked.kind !== "decision" && asked.m.member_id === me.id ? last.m.id : undefined;
  }, [items, me.id]);
  // Like texting: one person's messages one after another, within a few minutes, sit under each other with their
  // name and picture said once. `follows` drops them from a message; `held` keeps the time for the last of the run.
  const runs = useMemo(() => {
    const key = (it: (typeof items)[number]) => it.kind !== "message" || it.m.kind === "intro" || it.m.kind === "github" || it.m.state === "failed" ? null
      : `${it.m.kind === "client" ? "client" : it.m.by_ai ? `ai:${it.m.meta?.round ? "table" : "own"}` : "say"}:${it.m.member_id}`;
    const close = (a: (typeof items)[number], b: (typeof items)[number]) => Math.abs(new Date(b.created_at).getTime() - new Date(a.created_at).getTime()) < 5 * 60 * 1000 && sameDay(a.created_at, b.created_at);
    return items.map((it, i) => {
      const k = key(it);
      return {
        follows: !!k && i > 0 && key(items[i - 1]) === k && close(items[i - 1], it),
        held: !!k && i < items.length - 1 && key(items[i + 1]) === k && close(it, items[i + 1]),
      };
    });
  }, [items]);

  const viewsByRound = useMemo(() => {
    const map = new Map<string, Message[]>();
    for (const m of messages) {
      if (m.kind !== "view" || !m.meta?.round) continue;
      map.set(m.meta.round, [...(map.get(m.meta.round) ?? []), m].sort(byTime));
    }
    return map;
  }, [messages]);

  const backRoom = useBackRoom(working, chat?.id, viewsByRound);
  // My own AI's thinking while it works (only mine is ever given back).
  // Everything a job's steps showed, read when one is opened (live updates leave it out).
  const loadSteps = useCallback(async (id: string) => {
    const { data, error } = await supabase.from("jobs").select("steps").eq("id", id).maybeSingle();
    if (error) console.warn("[steps] could not be read:", error.code);
    return ((data?.steps ?? []) as Step[]);
  }, [supabase]);
  const thoughts = useMyThinking(supabase, backRoom.filter((e) => !e.done && e.j.status === "running" && e.j.member_id === me.id).map((e) => e.j.id));
  // What was in a chat when it was opened is simply there; only what arrives after moves in. Decided once for each
  // row, by its key, the first time it is drawn, so a later redraw never cuts its arrival short and a message of your
  // own that replaces its stand-in does not move in twice. Anything from before the chat was opened, or in its first
  // seconds while its history loads, never moves in.
  const arrivedSince = useRef<{ chat: string | null; since: number; seen: Map<string, boolean> }>({ chat: null, since: 0, seen: new Map() });
  if (arrivedSince.current.chat !== (chat?.id ?? null)) arrivedSince.current = { chat: chat?.id ?? null, since: Date.now(), seen: new Map() };
  const isFresh = (m: Message) => {
    const a = arrivedSince.current, key = m.local_key ?? m.id;
    let fresh = a.seen.get(key);
    if (fresh === undefined) {
      fresh = Date.now() - a.since > 2500 && Date.parse(m.created_at) > a.since - 5000;
      a.seen.set(key, fresh);
    }
    return fresh;
  };

  // Stay at the bottom while new things arrive, unless someone scrolled up to read. And when the chat comes into
  // view: while another page of the room is showing, the chat is not laid out, so there was no bottom to go to.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && atBottom.current) toBottom(el);
  }, [items, view]);
  // Anything that grows at the end keeps it in view too: the table thinking, the back room, a picture loading, a line
  // still rising in. Only while the reader is at the bottom.
  useEffect(() => {
    const el = scrollRef.current;
    const inner = el?.firstElementChild;
    if (!el || !inner || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => { if (atBottom.current) toBottom(el); });
    ro.observe(inner);
    return () => ro.disconnect();
  }, []);

  // The room's pages are views of this one page. Going to one changes the address and what is in the middle, and
  // nothing else: no request, so it is there at once.
  const base = `/t/${table.id}`;
  function go(next: View, path: string) {
    setView(next);
    window.history.pushState(null, "", path);
    setRightOpen(false);
    setDrawerOpen(false);
  }
  function openPerson(id: string, edit = false) { setEditingMe(edit); setPersonId(id); setDrawerOpen(false); }

  function goHome() {
    setView("table");
    window.history.pushState(null, "", base);
    setRightOpen(false);
    setDrawerOpen(false);
  }

  // Search in the open chat: Ctrl+F (Cmd+F) opens it while a chat is in front, as in Slack or Discord; a match picked is
  // read in if it is older than what is on screen, brought into view and lit for a moment.
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f" && viewRef.current === "chat") { e.preventDefault(); setSearching(true); }
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, []);
  useEffect(() => { setSearching(false); }, [chat?.id, view]);
  async function showFound(m: Message) {
    setSearching(false);
    // Found in another chat: that chat opens first, then the message is brought into view there.
    if (m.chat_id !== chatId) { openChat(m.chat_id); await new Promise((r) => setTimeout(r, 400)); }
    if (!messages.some((x) => x.id === m.id)) {
      const oldest = messages.filter((x) => x.chat_id === m.chat_id).map((x) => x.created_at).sort()[0] ?? new Date().toISOString();
      const { data, error } = await supabase.from("messages").select(MESSAGE_COLUMNS).eq("chat_id", m.chat_id)
        .gte("created_at", m.created_at).lt("created_at", oldest).order("created_at").limit(1000);
      if (error) console.warn("[search] the messages around it could not be read:", error.code);
      const older = (data as Message[] | null) ?? [m];
      setMessages((prev) => { const have = new Set(prev.map((x) => x.id)); return [...older.filter((x) => !have.has(x.id)), ...prev].sort(byTime); });
    }
    atBottom.current = false;
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const row = document.querySelector<HTMLElement>(`[data-mid='${m.id}']`);
      if (!row) continue;
      row.scrollIntoView({ block: "center" });
      row.removeAttribute("data-found");
      void row.offsetWidth;
      row.setAttribute("data-found", "");
      setTimeout(() => row.removeAttribute("data-found"), 2400);
      return;
    }
  }
  function openChat(id: string) {
    setView("chat");
    setChatId(id);
    atBottom.current = true;
    window.history.pushState(null, "", `${base}?c=${id}`);
    setRightOpen(false);
    setDrawerOpen(false);
  }

  // Back and forward in the browser move between the room's views.
  useEffect(() => {
    const onPop = () => {
      const url = new URL(window.location.href);
      const c = url.searchParams.get("c");
      if (url.pathname.endsWith("/settings")) setView(maySettings ? "settings" : "logs");
      else if (url.pathname.endsWith("/activity")) setView("logs");
      else if (url.searchParams.get("sandbox")) { setSandboxOf(url.searchParams.get("sandbox")); setView("sandbox"); }
      else if (url.searchParams.get("side") === "client") setView("client");
      else if (c) { setChatId(c === "general" ? generalRef.current ?? chatIdRef.current : c); setView("chat"); }
      else setView("table");
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [self.role]);

  function onScroll() {
    const el = scrollRef.current;
    if (!el) return;
    atBottom.current = stillAtBottom(el, atBottom.current, lastTop.current);
    lastTop.current = el.scrollTop;
  }

  const grow = () => fitHeight(inputRef.current, 200);

  // The box sits over the bottom of the chat: the messages go on behind everything above the box's middle, and only
  // the box (and the line of tools under it) stands in front of them. The chat leaves room under its last message for
  // all of it, and stays at the bottom when the box grows.
  const chatMainRef = useRef<HTMLElement | null>(null);
  const composerWrapRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const wrap = composerWrapRef.current;
    const main = chatMainRef.current;
    if (!wrap || !main) return;
    const measure = () => {
      const box = wrap.querySelector<HTMLElement>("[data-composer]");
      main.style.setProperty("--below", `${wrap.offsetHeight}px`);
      main.style.setProperty("--clear", `${box ? box.offsetTop + box.offsetHeight / 2 : 0}px`);
      const el = scrollRef.current;
      if (el && atBottom.current) el.scrollTop = el.scrollHeight;
    };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(wrap);
    return () => seen.disconnect();
  }, []);

  // A message with things attached: they are uploaded first, then the message carries them. One at a time: a second
  // Enter while the first was still on its way sent it all twice. The box is emptied at once, as for any message, so
  // what is typed during a long upload is kept; if it does not go, the words come back ahead of anything new.
  const sendingFiles = useRef(false);
  async function sendFiles(ask = false) {
    if (!chat || attach.busy || sendingFiles.current) return;
    sendingFiles.current = true;
    renewLinks();
    const body = draft.trim();
    const pasted = takePasted(body);
    const putBack = () => { setDraft((d) => (d.trim() ? `${body}\n${d}` : body)); requestAnimationFrame(grow); };
    setDraft("");
    requestAnimationFrame(grow);
    try {
      const files = await attach.upload();
      if (!files) return putBack();
      wakeMine();
      const { data, error } = ask
        ? await supabase.rpc("ask_table", { c: chat.id, body, files })
        : await supabase.rpc("send_with_files", { c: chat.id, body, files });
      if (error) {
        await supabase.storage.from("attachments").remove(files.map((f) => f.path)).catch(() => {});
        putBack();
        return setNotice(error.message);
      }
      attach.clear();
      setNotice("");
      markPasted(ask ? (data as { message_id: string }).message_id : (data as string), pasted);
      finishFiles(ask, data);
    } finally {
      sendingFiles.current = false;
    }
  }
  async function finishFiles(ask: boolean, data: unknown) {
    atBottom.current = true;
    const id = ask ? (data as { message_id: string }).message_id : (data as string);
    const { data: row } = await supabase.from("messages").select(MESSAGE_COLUMNS).eq("id", id).single();
    if (row) setMessages((prev) => (prev.some((m) => m.id === (row as Message).id) ? prev.map((m) => (m.id === (row as Message).id ? (row as Message) : m)) : [...prev, row as Message]));
    if (ask) catchUp(true);
  }

  // Text pasted from somewhere else (a long block, or several lines) is noted, and where it sits in the message is sent
  // with it, counted in characters, so the AIs read it as something brought in, never as the person's instructions.
  const pastedRef = useRef<string[]>([]);
  const takePasted = (body: string) => {
    const out: [number, number][] = [];
    for (const t of pastedRef.current) {
      const piece = t.trim();
      const at = piece ? body.indexOf(piece) : -1;
      if (at >= 0) out.push([Array.from(body.slice(0, at)).length, Array.from(piece).length]);
    }
    pastedRef.current = [];
    return out.slice(0, 10);
  };
  const markPasted = (m: string | undefined, ranges: [number, number][]) => {
    if (!m || !ranges.length) return;
    supabase.rpc("mark_pasted", { m, ranges }).then(({ error }: { error: { code?: string } | null }) => { if (error) console.warn("[pasted] could not be marked:", error.code); });
  };

  // My own computer looks for the work the moment I send, instead of at its next look at the table (up to a second).
  // Nothing rides on it: without the bridge, or if it does not answer, the connection finds the work as before.
  function wakeMine() { if (local) bridge(local, table.id, "/wake", {}).catch(() => {}); }
  async function send() {
    if (attach.pending.length) return sendFiles();
    const body = draft.trim();
    if (!body || !chat) return;
    // A poll (what a client is told, or a question to the team) is made from "/poll", not from a button.
    if (/^\/poll\s*$/i.test(body)) { setDraft(""); requestAnimationFrame(grow); setAskingFor(null); setAsking(true); return; }
    if (body.startsWith("/") && doSlash(body)) { setDraft(""); requestAnimationFrame(grow); return; }
    if (body.startsWith("!") && bang(body)) return;
    renewLinks();
    wakeMine();
    setDraft("");
    requestAnimationFrame(grow);
    atBottom.current = true;
    const tempId = `sending-${crypto.randomUUID()}`;
    setMessages((prev) => [...prev, { id: tempId, chat_id: chat.id, member_id: me.id, body, created_at: new Date().toISOString(), state: "sending" }]);
    const pasted = takePasted(body);
    const { data, error } = await supabase
      .from("messages")
      .insert({ table_id: table.id, chat_id: chat.id, member_id: me.id, body })
      .select(MESSAGE_COLUMNS)
      .single();
    if (error || !data) {
      // It did not go: the words come back to the box (unless something new was typed meanwhile), and it says so.
      setDraft((d) => (d.trim() ? `${body}\n${d}` : body));
      requestAnimationFrame(grow);
      setNotice("That message was not sent. It is back in the box.");
    } else { setNotice(""); markPasted((data as Message).id, pasted); }
    setMessages((prev) => {
      if (error || !data) return prev.filter((m) => m.id !== tempId);
      return prev.some((m) => m.id === (data as Message).id) ? prev.filter((m) => m.id !== tempId) : arrived(prev, [data as Message]);
    });
  }

  async function askTable() {
    if (attach.pending.length) return sendFiles(true);
    const body = draft.trim();
    if (!body || !chat) return;
    // A poll (what a client is told, or a question to the team) is made from "/poll", not from a button.
    if (/^\/poll\s*$/i.test(body)) { setDraft(""); requestAnimationFrame(grow); setAskingFor(null); setAsking(true); return; }
    if (body.startsWith("/") && doSlash(body)) { setDraft(""); requestAnimationFrame(grow); return; }
    if (body.startsWith("!") && bang(body)) return;
    // Asked outright, an AI may pick it up at once: the chat's files are made reachable first (quick when none ran out).
    await renewLinks();
    wakeMine();
    setDraft("");
    setNotice("");
    requestAnimationFrame(grow);
    atBottom.current = true;
    const pasted = takePasted(body);
    const { data, error } = await supabase.rpc("ask_table", { c: chat.id, body });
    if (error) {
      setDraft(body);
      return setNotice(error.message);
    }
    const res = data as { message_id: string; job_id: string | null; answered_by: string | null };
    markPasted(res.message_id, pasted);
    const { data: row } = await supabase.from("messages").select(MESSAGE_COLUMNS).eq("id", res.message_id).single();
    if (row) setMessages((prev) => (prev.some((m) => m.id === (row as Message).id) ? prev : [...prev, row as Message]));
    if (!res.answered_by) setNotice("No AI is connected at this table yet, so nobody will answer. Connect yours from the table (press Longtable, top left).");
    // Learn about the job straight away, so the room keeps checking until the answer lands even if a push is lost.
    else catchUp(true);
  }

  // A "/" command that steers this person's own AI or the table's screens is done here and never sent to the chat.
  // True when it was one; a command that runs (theirs, or one the table does in its own words) goes on as a message.
  function doSlash(body: string): boolean {
    const m = body.match(/^\/([A-Za-z0-9:_-]+)\s*([\s\S]*)$/);
    if (!m || !myConnection) return false;
    const [, name, rest] = m;
    const args = rest.trim();
    const e = slashEntry(name, runsHere(myCommands, name));
    if (e.act === "run") return false;
    if (e.act === "say") { setNotice(e.words); return true; }
    if (e.act === "open") {
      if (e.where === "ai") setAiOf(me.id);
      else if (e.where === "usage") window.location.assign(`/t/${table.id}/usage`);
      else if (e.where === "profile") openPerson(me.id, true);
      else if (e.where === "schedule") {
        if (!chat || chat.answers === "off") setNotice("No AI hears this chat, so nothing can be scheduled here.");
        else setScheduling(args);
      }
      else if (e.where === "new-chat") { setNewName(args.slice(0, 60)); setSetupFor("new"); }
      else if (e.where === "rename-chat") {
        if (!chat || chat.is_general) setNotice("General keeps its name. Open another chat to rename it.");
        else if (!args) setNotice("Type the new name after /rename.");
        else renameChat(chat.id, args.slice(0, 60)).then((problem) => setNotice(problem ?? `This chat is now called ${args.slice(0, 60)}.`));
      }
      return true;
    }
    if (e.act === "effort") {
      const level = args.toLowerCase();
      if (!level) { setAiOf(me.id); return true; }
      if (/^ultracode( on| off)?$/.test(level)) {
        const on = level !== "ultracode off";
        if (myConnection.kind !== "claude" || !myConnection.full_claude) { setNotice("Ultracode needs your full Claude Code: turn it on in your AI's window."); return true; }
        setSpeed(myConnection.id, { ultracode: on }).then((ok) => ok && setNotice(on ? "Ultracode is on: big coding tasks are split between helpers." : "Ultracode is off."));
        return true;
      }
      if (!(EFFORT_LEVELS as readonly string[]).includes(level) && level !== "default") { setNotice("Effort is low, medium, high, xhigh or max (or default), and /effort ultracode for big tasks."); return true; }
      setSpeed(myConnection.id, { effort: level === "default" ? "" : level }).then((ok) => ok && setNotice(level === "default" ? "Your Claude is back to medium effort here." : `Your Claude now works at ${level} effort here.`));
      return true;
    }
    if (e.act === "fast") {
      if (myConnection.kind !== "claude") { setNotice("Fast mode is Claude's; ChatGPT has no such mode. /effort works for both."); return true; }
      const word = args.toLowerCase();
      const on = word === "on" ? true : word === "off" ? false : !myConnection.fast;
      setSpeed(myConnection.id, { fast: on }).then((ok) => ok && setNotice(on ? "Fast mode is on for your Claude here, if your account allows it (its window says)." : "Fast mode is off for your Claude here."));
      return true;
    }
    return false;
  }

  // How their own full Claude Code asks before acting, picked under the box as in Claude Code.
  async function setMode(id: string, mode: string) {
    const was = connections.find((c) => c.id === id)?.mode ?? null;
    setConnections((prev) => prev.map((c) => (c.id === id ? { ...c, mode } : c)));
    const { error } = await supabase.rpc("set_ai_mode", { conn: id, mode });
    if (error) { setConnections((prev) => prev.map((c) => (c.id === id ? { ...c, mode: was } : c))); didNotTake("The mode did not change. Try again."); }
  }
  async function setSpeed(id: string, patch: { effort?: string; fast?: boolean; ultracode?: boolean }) {
    const before = connections.find((c) => c.id === id);
    setConnections((prev) => prev.map((c) => (c.id === id ? { ...c, ...(patch.effort !== undefined ? { effort: patch.effort || null } : {}), ...(patch.fast !== undefined ? { fast: patch.fast } : {}), ...(patch.ultracode !== undefined ? { ultracode: patch.ultracode } : {}) } : c)));
    const { error } = patch.ultracode !== undefined ? await supabase.rpc("set_ultracode", { conn: id, on_: patch.ultracode }) : await supabase.rpc("set_ai_speed", { conn: id, effort: patch.effort ?? null, fast: patch.fast ?? null });
    if (error && before) { setConnections((prev) => prev.map((c) => (c.id === id ? before : c))); didNotTake("That setting was not kept. Try again."); return false; }
    return true;
  }

  async function disconnect(id: string) {
    const { error } = await supabase.rpc("disconnect", { conn: id });
    if (error) return didNotTake("Your AI was not disconnected. Try again.");
    setConnections((prev) => prev.map((c) => (c.id === id ? { ...c, revoked_at: new Date().toISOString() } : c)));
  }

  // A chat made or set up in its window: the list is read again (a private one arrives only for its people), and a
  // new one opens.
  async function chatReady(id: string, made: boolean) {
    const { data } = await supabase.from("chats").select(CHAT_COLUMNS).eq("table_id", table.id);
    if (data) setChats((data as Chat[]).slice().sort(byTime));
    if (made) openChat(id);
  }
  // Whoever made a chat sets it up, and an owner can; the table's own Chat room, made by nobody, is the owners'.
  const canSetUp = (c: Chat) => !c.pending && (self.role === "owner" || (!!c.created_by && c.created_by === me.id));
  // Opening a chat that is not set up yet, as someone who may set it up, opens its window once.
  const offered = useRef<string | null>(null);
  useEffect(() => {
    if (view !== "chat" || !chat || chat.set_up !== false || !canSetUp(chat) || offered.current === chat.id) return;
    offered.current = chat.id;
    setSetupFor(chat);
  }, [view, chat?.id, chat?.set_up]);

  async function renameChat(id: string, name: string) {
    const old = chats.find((c) => c.id === id)?.name;
    setChats((prev) => prev.map((c) => (c.id === id ? { ...c, name } : c)));
    const { error } = await supabase.rpc("rename_chat", { c: id, chat_name: name });
    if (error) { if (old !== undefined) setChats((prev) => prev.map((c) => (c.id === id && c.name === name ? { ...c, name: old } : c))); return error.message; }
    return null;
  }

  // Deleting a chat takes its messages and decisions with it, here and for everyone else at the table.
  function dropChat(id: string) {
    setChats((prev) => prev.filter((c) => c.id !== id));
    setMessages((prev) => prev.filter((m) => m.chat_id !== id));
    setDecisions((prev) => prev.filter((d) => d.chat_id !== id));
    setTasks((prev) => prev.filter((t) => t.chat_id !== id));
    setJobs((prev) => prev.filter((j) => j.chat_id !== id));
    if (chatIdRef.current === id && viewRef.current === "chat") goHome();
  }
  async function deleteChat(id: string) {
    const { error } = await supabase.rpc("delete_chat", { c: id });
    if (error) return error.message;
    dropChat(id);
    return null;
  }

  dropRef.current = dropChat;
  chatIdRef.current = chatId;
  viewRef.current = view;
  generalRef.current = chats.find((c) => c.is_general)?.id ?? generalRef.current;
  // A person's copy that is gone (they were taken off) has nothing to show: back to the table, not an empty middle.
  useEffect(() => {
    if (view === "sandbox" && sandboxOf && !byId.get(sandboxOf)) setView("table");
  }, [view, sandboxOf, byId]);

  function patchDecision(id: string, patch: Partial<Decision>) {
    setDecisions((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  }

  // Each task by its id, for the answer that finished it to carry its branch and Keep it.
  const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  // A client's changes waiting for the team's answer show under People, so nobody has to go looking.
  const toReview = members.filter((m) => m.role === "client" && m.client_mode === "sandbox")
    .map((m) => ({ m, n: changes.filter((c) => c.member_id === m.id && c.status === "ready" && !c.verdict && !c.test).length })).filter((x) => x.n > 0);
  function openSandbox(id: string) {
    setSandboxOf(id); setPersonId(null); setDrawerOpen(false); setRightOpen(false); setView("sandbox");
    window.history.pushState(null, "", `/t/${table.id}?sandbox=${id}`);
  }
  // Only the table's home has a panel on the right (usage). Work is in the chat itself, where it happens, as Claude
  // shows its own: the live steps under the request, then the finished answer with what it changed and Keep it.
  const noSide = view !== "table";
  const here = members.filter((m) => online.has(m.id));

  // A decision about a request is told to the person who asked; any other, to every client at the table.
  const toldFor = (d: Decision) => (d.request_id && byId.get(requestById.get(d.request_id)?.member_id ?? "")?.display_name) || clientName;
  const card = (d: Decision) => (
    <DecisionCard key={`c-${d.id}`} decision={d} members={byId} clientName={capital(toldFor(d))} onChange={(patch) => patchDecision(d.id, patch)} />
  );

  // Model choices show at once, and go back if the table did not keep them.
  async function setModelKept(conn: string, model: string) {
    const before = connections.find((c) => c.id === conn)?.model_choice ?? null;
    setConnections((prev) => prev.map((c) => (c.id === conn ? { ...c, model_choice: model || null } : c)));
    const { error } = await supabase.rpc("set_model", { conn, model });
    if (error) {
      setConnections((prev) => prev.map((c) => (c.id === conn ? { ...c, model_choice: before } : c)));
      didNotTake("The model was not changed. Try again.");
    }
  }
  // Approving a plan: their AI goes back to its mode before plan mode, and "Go ahead with the plan." goes out as them.
  function approvePlan(id: string) {
    supabase.rpc("approve_plan", { m: id }).then(({ error }: { error: { message?: string } | null }) => {
      if (error) didNotTake("The plan was not approved. Try again.");
      catchUp(true);
    });
  }
  // A client's request built in their copy by this person's own Claude: asked for by them, so it is their own request.
  const [building, setBuilding] = useState<string[]>([]);
  function buildInCopy(request: string) {
    setBuilding((b) => [...b, request]);
    supabase.rpc("build_in_copy", { req: request }).then(({ error }: { error: { message?: string } | null }) => {
      if (!error) return catchUp(true);
      setBuilding((b) => b.filter((x) => x !== request));
      didNotTake(error.message && !/^[A-Z0-9]{5}$/.test(error.message) ? `Not built: ${error.message}.` : "It was not started. Try again.");
    });
  }
  // Stopping work says so when it did not stop.
  function keepTask(id: string) {
    setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, kept: "keeping", kept_note: null } : t)));
    supabase.rpc("keep_task", { task: id }).then(({ error }: { error: { message?: string } | null }) => {
      if (error) didNotTake(error.message && !/^[A-Z0-9]{5}$/.test(error.message) ? `Not kept: ${error.message}.` : "That work was not kept. Try again.");
      catchUp(true);
    });
  }
  // Stop takes effect on screen at once (the job and the rest of its round, as the server stops them); a refusal puts
  // them back with the next read.
  function stopJob(id: string) {
    const j = jobs.find((x) => x.id === id);
    const by = `stopped by ${firstName(me.display_name)}`;
    setJobs((prev) => prev.map((x) => (["queued", "running", "waiting"].includes(x.status) && (x.id === id || (j?.round && x.round === j.round)) ? { ...x, status: "skipped", error: by } : x)));
    supabase.rpc("stop_job", { job: id }).then(({ error }: { error: unknown }) => { if (error) didNotTake("That work was not stopped. Try again."); catchUp(true); });
  }

  // A test client: a pretend client seat the owner adds to try the client's side for real, and takes off again.
  const testClient = clients.find((c) => c.test);
  const addTest = async () => {
    const { data: id, error } = await supabase.rpc("add_test_client", { t: table.id });
    if (error || !id) return didNotTake(error?.message || "The test client was not added. Try again.");
    const { data: row } = await supabase.from("members").select(MEMBER_COLUMNS).eq("id", id as string).maybeSingle();
    if (row) setMembers((prev) => (prev.some((m) => m.id === id) ? prev : [...prev, row as unknown as Member]));
    setClientId(id as string);
  };
  const removeTest = async () => {
    // What was attached as the test client goes from storage first: removing the seat used to leave the files behind.
    if (testClient) {
      const { data: files } = await supabase.from("attachments").select("path").eq("table_id", table.id).eq("member_id", testClient.id);
      const paths = ((files ?? []) as { path: string }[]).map((f) => f.path);
      if (paths.length) await supabase.storage.from("attachments").remove(paths);
    }
    const { error } = await supabase.rpc("remove_test_client", { t: table.id });
    if (error) return didNotTake("The test client was not removed. Try again.");
    setMembers((prev) => prev.filter((m) => !m.test));
    setClientId(null);
  };

  // The client's own page, whole, in place of the room. A real client's is looked at, never used; the test client's
  // is used by the owner as if they were the client.
  if (view === "client" && !gone) {
    const seen = clients.find((c) => c.id === clientId) ?? client;
    if (seen) {
      return (
        <>
        {failed && <div className={styles.toast} role="alert" data-testid="did-not-take">{failed}</div>}
        <ClientPage key={seen.id} table={{ id: table.id, name: tableName }} me={{ id: seen.id, display_name: seen.display_name, color: seen.color }}
          initialRequests={requests.filter((r) => r.member_id === seen.id)} initialEvents={[]} initialUpdates={[]} initialLines={[]}
          initialConnections={connections.filter((c) => c.member_id === seen.id && !c.revoked_at)} initialJobs={[]}
          viewer={{ onBack: goHome, others: clients, onPick: setClientId, acting: !!seen.test && self.role === "owner", uploader: self.id, writeAs: mayClients ? self.display_name : undefined, onRead: mayClients ? (upto: string) => readClient(seen.id, upto) : undefined,
            onTest: self.role === "owner" && !testClient ? addTest : undefined, onRemoveTest: seen.test && self.role === "owner" ? removeTest : undefined }} />
        </>
      );
    }
    return (
      <main className={`page-center ${styles.noClient}`} data-testid="client-view">
        {failed && <div className={styles.toast} role="alert" data-testid="did-not-take">{failed}</div>}
        <div className="panel" style={{ alignItems: "center", textAlign: "center" }}>
          <Mark size={48} />
          <h1>No client is at this table yet</h1>
          <div style={{ display: "flex", gap: 8 }}>
            {self.role === "owner" && <button className="btn" onClick={addTest} data-testid="add-test-client">Try it as a test client</button>}
            {self.role === "owner" && <button className="btn btn-quiet" onClick={() => { goHome(); setInviting(true); }}>Invite the client</button>}
            <button className="btn btn-quiet" onClick={goHome} data-testid="table-portal">Back to the table</button>
          </div>
        </div>
      </main>
    );
  }

  if (gone) {
    return (
      <main className="page-center">
        <div className="panel" style={{ alignItems: "center", textAlign: "center" }}>
          <Mark size={48} />
          <h1>You are no longer at this table</h1>
          <p className="note" style={{ margin: 0 }}>It may have been closed, or you were taken off it. <Link href="/">Back to the start</Link></p>
        </div>
      </main>
    );
  }

  return (
    <div className={`${styles.shell} ${noSide ? styles.shellWide : ""} ${sideAway ? styles.shellNoSide : ""}`} data-live={live || undefined}>
      <header className={styles.header}>
        <button className={styles.menuToggle} aria-label="Menu" aria-expanded={drawerOpen} data-note={wrote.length > 0 || undefined} onClick={() => { setDrawerOpen(!drawerOpen); setRightOpen(false); }}>
          <span /><span /><span />
        </button>
        <button className={`${styles.brand} ${view === "table" ? styles.brandOn : ""}`} onClick={goHome} aria-current={view === "table" ? "page" : undefined} data-testid="home"><Mark size={26} /> Longtable</button>
        <div className={styles.divider} />
        <TableMenu supabase={supabase} tableId={table.id} tableName={tableName} className={styles.project} />
        <div className={styles.spacer} />
        <div className={styles.faces} title={`${here.length} here now`}>
          {here.filter((m) => m.id !== me.id).map((m) => (
            <div key={m.id} className={styles.face} style={{ background: m.color }} title={m.display_name}><Face who={m} /></div>
          ))}
        </div>
        {/* One plain way to the client's side, there whenever a client is at the table. */}
        {view === "chat" && chat && (
          <div className={styles.searchAt}>
            <button type="button" className={styles.searchButton} onClick={() => setSearching((v) => !v)} aria-label={`Search #${chat.name}`} title="Search (Ctrl+F)" data-testid="search-button"><SearchIcon size={18} /></button>
            {searching && <ChatSearch supabase={supabase} tableId={table.id} chatId={chat.id} chatName={chat.name} chats={chats} members={members} onPick={showFound} onClose={() => setSearching(false)} />}
          </div>
        )}
        {(clients.length > 0 || self.role === "owner") && <button className={`btn btn-quiet ${styles.clientSide}`} onClick={() => go("client", `${base}?side=client`)} data-testid="client-portal">Client side</button>}
        {!noSide && <button className={`btn btn-quiet ${styles.rightToggle}`} onClick={() => { setRightOpen(!rightOpen); setDrawerOpen(false); }}>
          {view === "table" ? "Usage" : "Work"}
        </button>}
        <ProfileMenu me={self} onInvite={mayInvite ? () => setInviting(true) : undefined}
          onMe={() => openPerson(me.id, true)} onSettings={() => (myConnection ? setAiOf(me.id) : openPerson(me.id, true))}
          ai={myConnection?.kind ?? null} onConnect={() => setConnectOpen(true)} onDisconnect={() => myConnection && disconnect(myConnection.id)}
          tableWord={maySettings ? "Table settings" : "Logs"} onTable={() => { setDrawerOpen(false); if (maySettings) openSettings(); else go("logs", `${base}/activity`); }} />
      </header>

      <div className={`${styles.grid} ${noSide ? styles.gridWide : ""} ${sideAway ? styles.gridNoSide : ""}`}>
        {drawerOpen && <button className={styles.drawerBack} aria-label="Close the menu" onClick={() => setDrawerOpen(false)} />}
        <button type="button" className={styles.sideToggle} onClick={() => putSideAway(!sideAway)} aria-label={sideAway ? "Show the sidebar" : "Hide the sidebar"}
          title={sideAway ? "Show the sidebar" : "Hide the sidebar"} data-testid="side-toggle"><SidebarIcon size={18} /></button>
        {sideAway && <div className={styles.sideEdge} onMouseEnter={() => setSidePeek(true)} data-testid="side-edge" aria-hidden="true" />}
        <aside className={`${styles.aside} ${drawerOpen ? styles.asideOpen : ""} ${sideAway && sidePeek ? styles.asidePeek : ""}`} aria-label="Menu"
          onMouseLeave={() => { if (sideAway) setSidePeek(false); }} data-away={sideAway || undefined}>
          <TableMenu supabase={supabase} tableId={table.id} tableName={tableName} className={styles.drawerProject} />
          <ChatList chats={chats} activeId={view === "chat" ? chat?.id ?? null : null} unread={unread}
            canDelete={(c) => !c.is_general && (self.role === "owner" || c.created_by === me.id)}
            canSetUp={canSetUp} onNew={() => { setNewName(""); setSetupFor("new"); }} onSetUp={(c) => setSetupFor(c)}
            onOpen={openChat} onRename={renameChat} onDelete={deleteChat} />
          {/* Handouts: what the AIs made for the table to look at. Its own section, there only once there is one. */}
          {pages.length > 0 && (
            <div className={`${styles.section} ${styles.handouts}`} data-testid="handouts">
              <div className={styles.sectionHead}>
                <div className={styles.sectionTitle}>Handouts</div>
                {pages.length > 4 && <button className={styles.sectionMore} onClick={() => setPagesOpen(true)} data-testid="pages-link">All {pages.length}</button>}
              </div>
              {[...pages].sort((a, b) => Number(pins.has(b.id)) - Number(pins.has(a.id)) || b.touched_at.localeCompare(a.touched_at)).slice(0, 4).map((p, i) => (
                <button key={p.id} className={`${styles.chat} ${styles.handout} ${openPage === p.id ? styles.chatActive : ""}`} style={{ "--i": i } as React.CSSProperties}
                  onClick={() => { setOpenPage(p.id); setDrawerOpen(false); }} title={p.about || p.title}>
                  <span className={styles.handoutIcon}><PageIcon size={15} /></span>
                  <span className={styles.handoutName}>{p.title}</span>
                </button>
              ))}
            </div>
          )}
          <div className={styles.section}>
            <div className={styles.sectionTitle}>People</div>
            {joins.length > 0 && (
              <button className={styles.asking} onClick={() => { setDrawerOpen(false); openSettings("people"); }} data-testid="asking-badge">
                <i className={styles.askingDot} />
                {joins.length === 1 ? `${firstName(joins[0].name)} is asking to join` : `${joins.length} people asking to join`}
              </button>
            )}
            {toReview.map((x) => (
              <button key={`review-${x.m.id}`} className={styles.asking} onClick={() => openSandbox(x.m.id)} data-testid="work-review">
                <i className={styles.askingDot} />
                {firstName(x.m.display_name)} changed {x.n === 1 ? "something" : `${x.n} things`} in their copy
              </button>
            ))}
            {wrote.map((w) => {
              const who = clients.find((c) => c.id === w.client);
              return who ? (
                <button key={w.client} className={styles.asking} onClick={() => { setDrawerOpen(false); setClientId(w.client); go("client", `${base}?side=client`); }} data-testid="wrote-badge">
                  <i className={styles.askingDot} />
                  {who.test ? who.display_name : firstName(who.display_name)} wrote
                </button>
              ) : null;
            })}
            {/* The people working first, then a quiet line, then the clients. */}
            {[...members.filter((m) => m.role !== "client"), ...clients].map((m, i, all) => (
              <Fragment key={m.id}>
              {m.role === "client" && i > 0 && all[i - 1].role !== "client" && <div className={styles.peopleRule} role="separator" data-testid="people-rule" />}
              <button className={`${styles.person} ${styles.personButton} ${personId === m.id ? styles.personOn : ""}`}
                data-here={online.has(m.id)} data-member={m.display_name} onClick={() => openPerson(m.id)}>
                <div className={styles.avatar} style={{ background: m.color }}>
                  <Face who={m} />
                  {m.role === "owner" && <span className={styles.crown}><Crown size={16} /></span>}
                </div>
                <div className={styles.personText}>
                  {(() => {
                    const ai = m.role === "client" ? null : aiState(m.id);
                    const away = !online.has(m.id) && !m.test && seen.get(m.id);
                    const words = [ai ? `${ai.word} ${ai.on ? "connected" : "disconnected"}` : m.test ? "Not a real person" : m.role === "client" ? "Client" : "", m.status].filter(Boolean).join(" · ");
                    return <>
                      {/* When someone away was last here: short and quiet beside the name, so every line stays one line. */}
                      <div className={styles.personTop}>
                        <div className={styles.personName} style={{ color: m.name_color || undefined }}>{m.display_name}</div>
                        {away && <span className={styles.personSeen} title={`Seen ${formatAgo(away)}`} data-testid="seen-short">{shortAgo(away)}</span>}
                      </div>
                      {words && <div className={styles.personMeta} data-ai={ai ? (ai.on ? "on" : "off") : undefined}>{ai && <i className={`${styles.aiDot} ${ai.on ? styles.aiDotOn : ""}`} />}<span className={styles.personMetaWords}>{words}</span></div>}
                    </>;
                  })()}
                </div>
              </button>
              </Fragment>
            ))}
          </div>
          {/* On a phone the top bar has no room, so the same button lives in the menu. */}
          {(clients.length > 0 || self.role === "owner") && <button className={`btn btn-quiet ${styles.clientSideMenu}`} onClick={() => { setDrawerOpen(false); go("client", `${base}?side=client`); }}>Client side</button>}
                    <div className={styles.sideFoot}>
            <BugButton tableId={table.id} place={view} />
            <UsageBar mine={myConnection} href={`${base}/usage`} />
          </div>
        </aside>
        {/* Outside the sidebar, which a phone hides: a request from their Claude reaches them on any screen. */}
        <ApprovalCards items={approvals} ai={myConnection?.kind === "codex" ? "ChatGPT" : "Claude"}
            onAnswer={async (a, allow, always) => {
              setApprovals((prev) => prev.filter((x) => x.id !== a.id));
              const { error } = await supabase.rpc("decide_approval", { a: a.id, allow, always_allow: always });
              if (error) { didNotTake("That answer did not reach your Claude. Try again."); readApprovals(); }
            }}
            onReply={async (a, words) => {
              setApprovals((prev) => prev.filter((x) => x.id !== a.id));
              // In the chat at once, with its AI thinking under it; the table's own copy replaces this one.
              const at = new Date().toISOString();
              const mineNow = (j: Job) => ({ ...j, progress: "\"Thinking", said: [...(j.said ?? []), { at, who: "person" as const, asked: a.summary, text: words }],
                steps: (j.steps ?? []).map((s) => (s.kind === "ask" && s.state === "running" ? { ...s, state: "done" as const, end: at } : s)) });
              setJobs((prev) => prev.map((j) => (j.id === a.job_id ? mineNow(j) : j)));
              const { error } = await supabase.rpc("answer_question", { a: a.id, words });
              if (error) {
                setJobs((prev) => prev.map((j) => (j.id === a.job_id ? { ...j, said: (j.said ?? []).filter((x) => x.at !== at) } : j)));
                didNotTake("That answer did not reach your Claude. Try again."); readApprovals(); }
            }} />

        {view === "table" && (
          <main className={`${styles.main} ${styles.stage}`}>
            <TableView table={{ id: table.id, name: tableName, main_owner: mainOwnerId }} me={self} members={members} connections={connections} jobs={jobs} online={online} messages={messages}
              chats={chats} onOpenChat={openChat} onConnect={() => setConnectOpen(true)}
              onModel={(conn, model) => setModelKept(conn, model)} onSpeed={(conn, patch) => { setSpeed(conn, patch); }} onInvite={mayInvite ? () => setInviting(true) : undefined}
              onPerson={(id) => openPerson(id)} onAi={setAiOf} onTable={() => setTableOpen(true)} />
          </main>
        )}
        {view === "sandbox" && sandboxOf && byId.get(sandboxOf) && (
          <main className={styles.main}>
            <SandboxReview table={{ id: table.id, name: tableName }} me={self} client={byId.get(sandboxOf)!} box={boxes.current.get(sandboxOf) ?? null}
              aiOn={connections.some((c) => isOnline(c) && c.kind === "claude" && byId.get(c.member_id)?.role !== "client")}
              changes={changes} jobs={jobs} onStop={stopJob} links={links} onLinks={setLinks}
              onBox={(b) => { boxes.current.set(b.member_id, { ...(boxes.current.get(b.member_id) ?? { member_id: b.member_id, mode: "chat", branch: "", url: null }), ...b }); setMembers((prev) => [...prev]); }}
              onOpenTask={(taskId) => { const t = tasks.find((x) => x.id === taskId); if (t) openChat(t.chat_id); else goHome(); }} />
          </main>
        )}
        {(view === "settings" || view === "logs") && (
          <main className={styles.main}>
            <div className={styles.setPage} data-testid="settings-page">
              <div className={styles.setHead}>
                <h1 className={styles.setTitle}>{maySettings ? "Settings" : "Logs"}</h1>
                {maySettings && (
                  <div className={styles.seg} role="tablist">
                    {settingsTabs.map((t) => (
                      <button key={t} role="tab" aria-selected={view === "settings" && setTab === t} className={view === "settings" && setTab === t ? styles.segOn : ""}
                        onClick={() => openSettings(t)}>{t === "general" ? "General" : t === "people" ? "People" : "Clients"}</button>
                    ))}
                    <button role="tab" aria-selected={view === "logs"} className={view === "logs" ? styles.segOn : ""} onClick={() => go("logs", `${base}/activity`)}>Logs</button>
                  </div>
                )}
              </div>
              {view === "settings" && maySettings
                ? <SettingsForm part={settingsTabs.includes(setTab) ? setTab : settingsTabs[0]} table={{ id: table.id, name: tableName }} me={me.id} people={members} chats={chats} data={settings} onData={setSettings}
                    mainOwner={mainOwnerId} myRole={self.role} focus={settingsFocus}
                    joins={joins} onJoinAnswered={(id) => { setJoins((prev) => prev.filter((j) => j.id !== id)); refreshMembers(); }}
                    onChanged={(id, patch) => setMembers((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)))}
                    onRenamed={setTableName} onRemoved={(id) => setMembers((prev) => prev.filter((m) => m.id !== id))} />
                : <LogsPanel table={table} members={members} />}
            </div>
          </main>
        )}
        <main ref={chatMainRef} className={`${styles.main} ${styles.chatMain}`} hidden={view !== "chat"}>
          {/* A chat not set up yet: whoever may set it up is offered to; everyone else waits for them. */}
          {unset && chat && (
            <div className={styles.notSetUp} data-testid="not-set-up">
              {canSetUp(chat) ? (
                <>
                  <b>Set up {chat.name}</b>
                  <span>Choose who is in it, whether an AI takes notes, and how the AIs answer.</span>
                  <button className="btn" onClick={() => setSetupFor(chat)}>Set it up</button>
                </>
              ) : (
                <>
                  <b>{chat.name} is not set up yet</b>
                  <span>The owner hasn&apos;t set this chat up yet. It opens here once they have.</span>
                </>
              )}
            </div>
          )}
          <div ref={scrollRef} className={styles.scroll} onScroll={onScroll} data-testid="messages" hidden={unset}
            // Opening something inside a message is reading it: the chat stays where it is, not pulled to the newest line.
            onClickCapture={(e) => { if ((e.target as HTMLElement).closest("summary")) atBottom.current = false; }}>
            <div className={styles.list}>
              {items.length === 0 && (
                <div className={styles.empty}>
                  <div className={styles.emptyTitle}>{`Nothing in ${chat?.name ?? "this chat"} yet`}</div>
                  {chat && (chat.private || chat.notes || (chat.answers ?? "normal") !== "normal") && (
                    <div className={styles.emptyNote} data-testid="chat-setup-note">
                      {[chat.private ? "Only the people in it see this chat." : "",
                        chat.notes ? "An AI keeps notes of it as a handout." : "",
                        chat.answers === "off" ? "No AI hears this chat." : chat.answers === "silent" ? "The AIs only read here." : chat.answers === "named" ? "The AIs answer when someone names one." : ""].filter(Boolean).join(" ")}
                    </div>
                  )}
                </div>
              )}
              {items.map((it, at) => {
                const { follows, held } = runs[at] ?? { follows: false, held: false };
                // A new day starts with its own line, as in a phone's messages.
                const day = <DayRule iso={it.created_at} prev={items[at - 1]?.created_at} className={styles.dayRule} />;
                if (it.kind === "decision") return <Fragment key={`d-${it.d.id}`}>{day}{card(it.d)}</Fragment>;
                const m = it.m;
                return <Fragment key={m.local_key ?? m.id}>{day}<MessageRow m={m} who={byId.get(m.member_id)} mine={m.member_id === me.id} follows={follows} held={held} supabase={supabase} members={byId}
                  fresh={isFresh(m)} task={m.by_ai && m.meta?.task ? taskById.get(m.meta.task) : undefined} onKeep={keepTask}
                  onApprove={m.id === planToApprove ? approvePlan : undefined}
                  onBuild={m.kind === "client" && mayClients && myConnection && byId.get(m.member_id)?.client_mode === "sandbox" && ["asked", "answered"].includes(requestById.get(m.meta?.request ?? "")?.status ?? "")
                    && !building.includes(m.meta?.request ?? "") && !changes.some((c) => c.from_request === m.meta?.request && c.verdict !== "no" && c.undone !== "undone" && ["working", "ready"].includes(c.status)) ? buildInCopy : undefined}
                  views={m.meta?.round ? viewsByRound.get(m.meta.round) ?? NONE : NONE} pages={m.meta?.job ? pagesByJob.get(m.meta.job) ?? NONE : NONE}
                  onOpenPage={setOpenPage} repo={tableRepo ?? null} onRun={local && m.by_ai && m.member_id === me.id ? runLine : undefined} onOpenFile={local ? openFile : undefined}
                  changeable={m.member_id === me.id && !m.by_ai && (m.kind ?? "chat") === "chat" && !m.state && m.created_at > aiFrom} onEdit={editMessage} onTakeBack={takeBack}
                  onRewind={m.member_id === me.id && !m.by_ai && (m.kind ?? "chat") === "chat" && !m.state && m.created_at <= aiFrom && m.created_at > othersFrom ? setRewindAsk : undefined}
                  again={m.kind === "intro" && items.some((o) => o.kind !== "decision" && o.m.kind === "intro" && o.m.member_id === m.member_id && o.m.created_at < m.created_at)} /></Fragment>;
              })}
              {thinking && (
                <div className={`${styles.message} ${styles.aiMessage} ${styles.fresh}`} data-testid="thinking">
                  <div className={styles.aiAvatar} aria-hidden="true"><WorkingMark size={27} /></div>
                  <div className={styles.messageBody}>
                    <div className={styles.messageMeta}><span className={styles.messageName}>The table</span></div>
                    <div className={styles.formingLine}>Thinking<span className={styles.formingDots}><i /><i /><i /></span></div>
                  </div>
                </div>
              )}
              {backRoom.length > 0 && <BackRoom entries={backRoom} byId={byId} connections={connections} aiWord={aiWord} onStop={stopJob} thoughts={thoughts} loadSteps={loadSteps} me={self} />}
            </div>
          </div>

          <DropOverlay add={attach.add} off={unset} />
          <div ref={composerWrapRef} className={styles.composerWrap} {...dropHandlers(attach)} hidden={unset}>
            <AttachTray a={attach} />
            <TypingBars typers={typers.filter((t) => t.chat === chat?.id)} members={members} />
            <Composer draft={draft} setDraft={setDraft} inputRef={inputRef} grow={grow} attach={attach} myConnection={myConnection} myCommands={myCommands}
              members={members} me={me} chat={chat} aiWord={aiWord} send={send} askTable={askTable} doSlash={doSlash} pastedRef={pastedRef} onType={(text) => typed(text, chat?.id)}
              ais={[...new Set(connections.filter((c) => !c.revoked_at && members.some((p) => p.id === c.member_id && p.role !== "client")).map((c) => c.kind))]}
              history={sentHere} talk={talk} />
            <div className={styles.composerTools}>
              {chat?.answers !== "off" && myConnection?.kind === "claude" && myConnection.full_claude && (
                <ModePick value={myConnection.mode ?? "auto"} onPick={(m) => setMode(myConnection.id, m)} />
              )}
              {canComputer && local && (
                <button type="button" className={`${styles.toolIcon} ${shownPanes.includes("terminal") ? styles.toolIconOn : ""}`} onClick={() => computer.current?.press("terminal")}
                  aria-label="Terminal" title="Terminal" data-testid="open-terminal" data-computer-icon="terminal"><TerminalIcon size={18} /></button>
              )}
              {notice && <span className={styles.notice} role="status">{notice}</span>}
              {/* When this person's own AI cannot answer here, say why, with the one fix. */}
              {!notice && chat?.answers === "off" && <span className={styles.notice} data-testid="no-ai">No AI hears this chat.</span>}
              {!notice && chat?.answers !== "off" && self.role !== "client" && (() => {
                if (!myConnection) return <span className={styles.notice} data-testid="ai-status">Your AI is not connected. <button className={styles.toolLink} onClick={() => setConnectOpen(true)}>Connect your AI</button></span>;
                const quiet = !isOnline(myConnection);
                return quiet ? <span className={styles.notice} data-testid="ai-status">Your computer&apos;s connection is off. It rejoins by itself once your computer is awake.</span> : null;
              })()}
            </div>
          </div>
        </main>

        {canComputer && (
          <ComputerWindows api={computer} local={local} table={table.id} onLost={refreshLocal} onPanes={setShownPanes} />
        )}
        {view === "settings" || view === "logs" || view === "sandbox" ? null : view === "table" ? (
          <aside className={`${styles.right} ${rightOpen ? styles.rightOpen : ""}`} aria-label="Usage">
            <div className={styles.rightHead}><div className={styles.rightTitle}>Usage</div></div>
            <div className={styles.rightList}>
              <UsagePanel members={members} connections={connections} />
            </div>
          </aside>
        ) : null}
      </div>

      {personId && byId.get(personId) && (
        <PersonWindow table={{ id: table.id, name: tableName }} me={self} person={byId.get(personId)!} connections={connections} here={online.has(personId)} seen={seen.get(personId)} edit={editingMe && personId === me.id} members={members}
          onClose={() => setPersonId(null)}
          onSaved={(m) => setMembers((prev) => prev.map((x) => (x.id === m.id ? { ...x, ...m } : x)))}
          onGone={(id) => setMembers((prev) => prev.filter((x) => x.id !== id))} onSandbox={openSandbox} mainOwner={me.id === mainOwnerId}
          onSettings={(() => { const p = byId.get(personId); if (!p || p.id === me.id) return undefined; const tab = p.role === "client" ? "clients" : "people";
            return settingsTabs.includes(tab) ? () => { setPersonId(null); openSettings(tab, p.id); } : undefined; })()}
          waiting={changes.filter((c) => c.member_id === personId && c.status === "ready" && !c.verdict && !c.test).length} />
      )}
      {inviting && <Invite tableId={table.id} onClose={() => setInviting(false)} />}
      {setupFor && <ChatSetup tableId={table.id} me={me.id} people={members} chat={setupFor === "new" ? null : setupFor} name={newName}
        onDone={(id) => chatReady(id, setupFor === "new")} onClose={() => setSetupFor(null)} />}
      {pagesOpen && <PagesList pages={pages} pins={pins} members={byId} onClose={() => setPagesOpen(false)} onOpen={(id) => { setPagesOpen(false); setOpenPage(id); }} />}
      {openPage && pages.some((p) => p.id === openPage) && (
        <PageWindow supabase={supabase} page={pages.find((p) => p.id === openPage)!} me={self} owner={self.role === "owner"} members={byId}
          versions={pageVersions.filter((v) => v.page_id === openPage)} comments={pageComments.filter((c) => c.page_id === openPage).sort((a, b) => a.created_at.localeCompare(b.created_at))}
          values={pageValues.filter((v) => v.page_id === openPage)} pinned={pins.has(openPage)} viewers={viewing.get(openPage) ?? []}
          onClose={() => setOpenPage(null)} onFailed={(msg) => { didNotTake(msg); readPages(); }}
          onPinned={(on) => setPins((prev) => { const next = new Set(prev); if (on) next.add(openPage); else next.delete(openPage); return next; })} />
      )}
      {aiOf && byId.get(aiOf) && (() => {
        const all = connections.filter((c) => c.member_id === aiOf);
        const conn = all.find((c) => !c.revoked_at) ?? [...all].sort((a, b) => (b.revoked_at ?? "").localeCompare(a.revoked_at ?? ""))[0] ?? null;
        const on = !!conn && isOnline(conn);
        return (
          <AiWindow tableId={table.id} me={self} person={byId.get(aiOf)!} conn={conn} commands={aiOf === me.id ? myCommands : []} on={on} busy={on && jobs.some((j) => j.member_id === aiOf && (j.status === "running" || j.status === "queued"))}
            onClose={() => setAiOf(null)} onConnect={() => setConnectOpen(true)} onDisconnect={disconnect}
            onModel={(id, model) => setModelKept(id, model)}
            onSpeed={(id, patch) => { setSpeed(id, patch); }}
            onOptions={async (id, patch) => {
              const before = connections.find((c) => c.id === id);
              setConnections((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
              const { error } = patch.full_claude !== undefined
                ? await supabase.rpc("set_full_claude", { conn: id, full_on: patch.full_claude })
                : patch.in_folder !== undefined
                ? await supabase.rpc("set_work_in_folder", { conn: id, on_: patch.in_folder })
                : patch.push_anywhere !== undefined
                ? await supabase.rpc("set_push_anywhere", { conn: id, on_: patch.push_anywhere })
                : patch.use_repo !== undefined
                ? await supabase.rpc("set_use_repo", { conn: id, url: patch.use_repo })
                : patch.browser !== undefined
                ? await supabase.rpc("set_browser", { conn: id, on_: patch.browser })
                : await supabase.rpc("set_connection_options", { conn: id, open: patch.open_paths ?? null, share: patch.share_paths ?? null });
              if (error && before) {
                setConnections((prev) => prev.map((c) => (c.id === id ? { ...c, open_paths: before.open_paths, share_paths: before.share_paths, full_claude: before.full_claude, in_folder: before.in_folder, push_anywhere: before.push_anywhere, use_repo: before.use_repo, browser: before.browser } : c)));
                didNotTake("That switch was not changed. Try again.");
              }
            }} />
        );
      })()}
      {tableOpen && (() => {
        const onNow = connections.filter((c) => isOnline(c) && byId.get(c.member_id)?.role !== "client");
        return (
          <TableWindow tableName={tableName} people={members.filter((m) => m.role !== "client").length} aisOn={onNow.length}
            onSettings={maySettings ? () => openSettings() : undefined} onClose={() => setTableOpen(false)} />
        );
      })()}
      {failed && <div className={styles.toast} role="alert" data-testid="did-not-take">{failed}</div>}
      {scheduling !== null && chat && (
        <ScheduleWindow supabase={supabase} table={table.id} chat={chat.id} chatName={chat.name} said={scheduling}
          onClose={() => setScheduling(null)} onNotice={setNotice} />
      )}
      {rewindAsk && (
        <RewindWindow m={rewindAsk} chat={chat?.name ?? "this chat"} undoable={!!local && changedAfter(rewindAsk).length > 0}
          onRewind={rewind} onClose={() => setRewindAsk(null)} />
      )}
      {reconnecting && (
        <ReconnectWindow conn={reconnecting} onConnectAgain={() => setConnectOpen(true)}
          onClose={() => { setReconnecting(null); try { sessionStorage.setItem(shutKey, "1"); } catch {} }} />
      )}
      {connectOpen && !olderWay && (
        <WhereWindow tableId={table.id} mine={myConnection ? { id: myConnection.id, online: isOnline(myConnection) } : null}
          onClose={() => { setConnectOpen(false); try { sessionStorage.setItem(whereKey, "1"); } catch {} }} onOlderWay={() => setOlderWay(true)} />
      )}
      {connectOpen && olderWay && (
        <ConnectModal tableId={table.id} tableName={tableName} connected={myConnection?.kind ?? null} onClose={() => { setConnectOpen(false); setOlderWay(false); }} />
      )}
      {asking && chat && (
        <NewDecision
          chatId={chat.id}
          myName={me.display_name}
          clientName={clientName}
          hasClient={!!client}
          request={askingFor ? { id: askingFor.id, title: askingFor.title, body: askingFor.body, who: byId.get(askingFor.member_id)?.display_name ?? clientName } : null}
          requests={requests.filter((r) => r.status === "asked" || r.status === "answered").map((r) => ({ id: r.id, title: r.title, body: r.body, who: byId.get(r.member_id)?.display_name ?? clientName }))}
          onClose={() => { setAsking(false); setAskingFor(null); }}
        />
      )}
    </div>
  );
}
