type Row = { id: string; kind: string; member_id: string; chat_id: string | null; status: string; created_at: string };
export function stillFailed(job: Row, jobs: Row[], messages: { member_id: string | null; chat_id?: string | null; created_at: string }[]): boolean;
