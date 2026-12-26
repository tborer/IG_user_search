"use client";

import { useOptimistic, useState, useTransition } from "react";
import Link from "next/link";
import { moveStage } from "@/app/actions";
import Avatar from "@/components/Avatar";

type Card = {
  id: number;
  username: string;
  display_name: string | null;
  account_type: string;
  followers: number | null;
  tags: string[];
  source: string;
  image: string | null;
};

type Column = { id: string; label: string; hint: string };

export default function Board({ columns, cards }: { columns: Column[]; cards: (Card & { stage: string })[] }) {
  const [over, setOver] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const [optimistic, applyMove] = useOptimistic(cards, (state, move: { id: number; stage: string }) =>
    state.map((c) => (c.id === move.id ? { ...c, stage: move.stage } : c)),
  );

  function drop(stage: string, id: number) {
    setOver(null);
    const card = optimistic.find((c) => c.id === id);
    if (!card || card.stage === stage) return;
    setError(null);
    startTransition(async () => {
      applyMove({ id, stage });
      try {
        await moveStage(id, stage);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Couldn't move that lead.");
      }
    });
  }

  return (
    <>
      {error && <div className="flash err">{error}</div>}
      <div className="board">
        {columns.map((col) => {
          const list = optimistic.filter((c) => c.stage === col.id);
          return (
            <div
              key={col.id}
              className={`col${over === col.id ? " over" : ""}`}
              onDragOver={(e) => { e.preventDefault(); setOver(col.id); }}
              onDragLeave={() => setOver((o) => (o === col.id ? null : o))}
              onDrop={(e) => { e.preventDefault(); drop(col.id, Number(e.dataTransfer.getData("text/plain"))); }}
            >
              <div className="col-head" title={col.hint}>
                <span>{col.label}</span>
                <span className="muted">{list.length}</span>
              </div>
              {list.map((c) => (
                <div
                  key={c.id}
                  className="card"
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData("text/plain", String(c.id))}
                >
                  <div className="with-avatar">
                    <Avatar username={c.username} src={c.image} size={36} />
                    <div>
                      <Link href={`/leads/${c.id}`} className="u">@{c.username}</Link>
                      {c.display_name && <div className="meta">{c.display_name}</div>}
                    </div>
                  </div>
                  <div className="meta">
                    {c.source}
                    {c.account_type === "professional" && c.followers !== null ? ` · ${c.followers.toLocaleString()} followers` : ""}
                  </div>
                  {c.tags.length > 0 && (
                    <div className="tags">{c.tags.map((t) => <span key={t} className="pill">{t}</span>)}</div>
                  )}
                </div>
              ))}
            </div>
          );
        })}
      </div>
      <p className="small muted" style={{ marginTop: 8 }}>
        Drag cards between columns. Dropping in Not a fit / Closed records the reason as &quot;Not a fit&quot;; change it on the lead&apos;s page.
      </p>
    </>
  );
}
