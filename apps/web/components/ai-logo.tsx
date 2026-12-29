// The two AIs a person can bring share one plain mark, a small face, told apart by the name beside it. Their makers'
// logos are not used: that needs written permission, and a name in plain words does not.
export type AiKind = "claude" | "codex";
export const AI_NAME: Record<AiKind, string> = { claude: "Claude", codex: "ChatGPT" };
export const AI_TOOL: Record<AiKind, string> = { claude: "Claude Code", codex: "Codex" };

export function AiLogo({ kind, size = 24 }: { kind: AiKind; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" role="img" aria-label={AI_NAME[kind]} style={{ flexShrink: 0, display: "block" }}>
      <rect x="3.5" y="6.5" width="17" height="13" rx="5" />
      <path d="M12 6.5V3.5M9 12v2M15 12v2" />
    </svg>
  );
}
