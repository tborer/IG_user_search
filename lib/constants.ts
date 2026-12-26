export const STAGES = [
  { id: "new", label: "New", hint: "Found, not reviewed yet" },
  { id: "qualified", label: "Qualified", hint: "Good fit, ready to contact" },
  { id: "contacted", label: "Contacted", hint: "First DM sent" },
  { id: "follow_up", label: "Follow-up due", hint: "You want to message again" },
  { id: "replied", label: "Replied", hint: "They responded" },
  { id: "won", label: "Won", hint: "Became a customer" },
  { id: "closed", label: "Not a fit / Closed", hint: "End state" },
] as const;

export type Stage = (typeof STAGES)[number]["id"];
export const STAGE_IDS = STAGES.map((s) => s.id) as readonly string[];

export const CLOSE_REASONS = [
  { id: "not_a_fit", label: "Not a fit" },
  { id: "no_reply", label: "No reply" },
  { id: "under_18", label: "Appears under 18" },
  { id: "do_not_contact", label: "Asked not to be contacted" },
  { id: "other", label: "Other" },
] as const;

export type CloseReason = (typeof CLOSE_REASONS)[number]["id"];
export const CLOSE_REASON_IDS = CLOSE_REASONS.map((r) => r.id) as readonly string[];

/** Reasons that permanently hide a lead and block it from being re-added. */
export const PERMANENT_REASONS: readonly string[] = ["under_18", "do_not_contact"];

export function stageLabel(id: string) {
  return STAGES.find((s) => s.id === id)?.label ?? id;
}

export function reasonLabel(id: string | null) {
  return CLOSE_REASONS.find((r) => r.id === id)?.label ?? "";
}

/** Brave's $5 monthly credit covers roughly this many searches. */
export const BRAVE_MONTHLY_CREDIT_QUERIES = 1000;
export const HASHTAG_WEEKLY_LIMIT = 30;

/** Vercel rejects request bodies over 4.5 MB, so uploads stop a little below that. */
export const CSV_MAX_BYTES = 4_000_000;
