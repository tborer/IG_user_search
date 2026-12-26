"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { moveStage } from "@/app/actions";
import Avatar from "@/components/Avatar";

type Item = {
  id: number;
  username: string;
  display_name: string | null;
  account_type: string;
  followers: number | null;
  bio: string | null;
  found_on: string | null;
  sources: string[];
  image: string | null;
  image_source: string | null;
};

type Decision = "qualify" | "not_a_fit" | "under_18" | "skip";

const profile = (u: string) => `https://www.instagram.com/${encodeURIComponent(u)}/`;

/**
 * `leads` is the oldest slice of what's left to review. Every decision
 * refreshes it from the server, which brings in the next leads, so the queue is
 * derived from it: leads not seen yet first, then skipped ones in order.
 */
export default function Review({ leads, total }: { leads: Item[]; total: number }) {
  const [decided, setDecided] = useState<number[]>([]);
  const [skipped, setSkipped] = useState<number[]>([]);
  const open = leads.filter((l) => !decided.includes(l.id));
  const queue = open
    .filter((l) => !skipped.includes(l.id))
    .concat(skipped.flatMap((id) => open.find((l) => l.id === id) ?? []));
  const [done, setDone] = useState({ qualified: 0, closed: 0, skipped: 0 });
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const current = queue[0];

  const decide = useCallback(
    (d: Decision) => {
      if (!current || pending) return;
      setError(null);
      if (d === "skip") {
        setSkipped((s) => [...s.filter((id) => id !== current.id), current.id]);
        setDone((s) => ({ ...s, skipped: s.skipped + 1 }));
        return;
      }
      startTransition(async () => {
        try {
          if (d === "qualify") await moveStage(current.id, "qualified");
          else await moveStage(current.id, "closed", d);
          setDecided((ids) => [...ids, current.id]);
          setDone((s) => (d === "qualify" ? { ...s, qualified: s.qualified + 1 } : { ...s, closed: s.closed + 1 }));
        } catch (e) {
          setError(e instanceof Error ? e.message : "Couldn't save that decision.");
        }
      });
    },
    [current, pending],
  );

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT") return;
      const k = e.key.toLowerCase();
      if (k === "q") decide("qualify");
      else if (k === "x") decide("not_a_fit");
      else if (k === "u") decide("under_18");
      else if (k === "s") decide("skip");
      else if (k === "o" && current) window.open(profile(current.username), "_blank", "noopener,noreferrer");
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [decide, current]);

  const summary = `${done.qualified} qualified · ${done.closed} closed · ${done.skipped} skipped`;

  if (!current) {
    return (
      <div className="panel review">
        <h2>All caught up</h2>
        <p className="muted">No new leads to review. {summary}</p>
      </div>
    );
  }

  return (
    <div className="review">
      {error && <div className="flash err">{error}</div>}
      <div className="panel">
        <p className="small muted">{Math.max(total, queue.length)} left · {summary}</p>
        <div className="review-head">
          <Avatar key={current.id} username={current.username} src={current.image} size={128} />
          <div>
            <div className="who">@{current.username}</div>
            {current.display_name && <p className="muted">{current.display_name}</p>}
            {!current.image && <p className="small muted">No public image found</p>}
            {current.image_source === "google" && <p className="small muted">Image from Google, so it may not be the current profile photo</p>}
          </div>
        </div>
        <p className="small">
          Found via {current.sources.join(", ")}
          {current.account_type === "professional" && ` · Business or Creator account, ${current.followers?.toLocaleString() ?? "?"} followers`}
          {current.account_type === "personal" && " · Personal account"}
        </p>
        {current.bio && <p style={{ whiteSpace: "pre-wrap" }}>{current.bio}</p>}
        <div className="inline" style={{ marginTop: 8 }}>
          <a className="btn" href={profile(current.username)} target="_blank" rel="noopener noreferrer">Open profile ↗ <kbd>O</kbd></a>
          {current.found_on && /^https?:\/\//i.test(current.found_on) && <a className="btn" href={current.found_on} target="_blank" rel="noopener noreferrer">Where found ↗</a>}
        </div>
        <div className="keys">
          <button className="primary" onClick={() => decide("qualify")} disabled={pending}>Qualified <kbd>Q</kbd></button>
          <button onClick={() => decide("not_a_fit")} disabled={pending}>Not a fit <kbd>X</kbd></button>
          <button className="danger" onClick={() => decide("under_18")} disabled={pending}>Appears under 18 <kbd>U</kbd></button>
          <button onClick={() => decide("skip")} disabled={pending}>Skip for now <kbd>S</kbd></button>
        </div>
        <p className="small muted" style={{ marginTop: 14 }}>
          &quot;Appears under 18&quot; hides the account permanently and keeps it from being added again.
        </p>
      </div>
    </div>
  );
}
