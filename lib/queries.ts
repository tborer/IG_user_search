import { currentMonth, db } from "./db";

export async function navCounts() {
  const [r] = await db()<{ new: number }[]>`
    SELECT count(*) FILTER (WHERE stage = 'new' AND NOT do_not_contact)::int AS new FROM leads`;
  return { review: r?.new ?? 0 };
}

export type KeywordStats = {
  id: number;
  term: string;
  kind: string;
  city: string | null;
  web_query: string | null;
  enabled: boolean;
  post_count: number | null;
  post_count_checked: Date | null;
  origin: string;
  notes: string;
  last_run_at: Date | null;
  found: number;
  qualified: number;
  replied: number;
};

/** Keyword library with results per term. "Qualified" counts any lead you moved past New (except closed). */
export async function keywordStats(): Promise<KeywordStats[]> {
  return db()<KeywordStats[]>`
    SELECT k.id, k.term, k.kind, k.city, k.web_query, k.enabled, k.post_count, k.post_count_checked,
           k.origin, k.notes, k.last_run_at,
           count(l.id)::int AS found,
           count(l.id) FILTER (WHERE l.stage IN ('qualified','contacted','follow_up','replied','won'))::int AS qualified,
           count(l.id) FILTER (WHERE l.stage IN ('replied','won'))::int AS replied
    FROM keywords k
    LEFT JOIN lead_keywords lk ON lk.keyword_id = k.id
    LEFT JOIN leads l ON l.id = lk.lead_id
    GROUP BY k.id
    ORDER BY k.enabled DESC, replied DESC, found DESC, k.term`;
}

export async function usageThisMonth() {
  const [u] = await db()<{ brave_queries: number; graph_calls: number }[]>`
    SELECT brave_queries, graph_calls FROM usage WHERE month = ${currentMonth()}`;
  return { brave: u?.brave_queries ?? 0, graph: u?.graph_calls ?? 0 };
}
