"use client";

import { useState } from "react";
import { Button, Field } from "@/app/_components/ds";
import { formatShortId } from "@/lib/formatters";
import { MAX_PREFERENCES } from "../_data/schemas";
import { PostField } from "./PostField";

/**
 * Ordered post list. Rank is the position (1 = most wanted), so the ranks are gapless and the posts distinct by
 * construction (the service requires both). Reorder with Up/Down, remove with Remove.
 */
export function RankEditor({ postIds, onChange, error }: { postIds: string[]; onChange: (ids: string[]) => void; error?: string | undefined }) {
  const [draft, setDraft] = useState("");
  const [dup, setDup] = useState(false);
  const [full, setFull] = useState(false);

  function add() {
    const id = draft.trim();
    if (!id) return;
    if (postIds.length >= MAX_PREFERENCES) {
      setFull(true);
      return;
    }
    if (postIds.includes(id)) {
      setDup(true);
      return;
    }
    setDup(false);
    setFull(false);
    onChange([...postIds, id]);
    setDraft("");
  }
  function move(i: number, d: -1 | 1) {
    const j = i + d;
    if (j < 0 || j >= postIds.length) return;
    const next = [...postIds];
    [next[i], next[j]] = [next[j] as string, next[i] as string];
    onChange(next);
  }

  return (
    <div style={{ display: "grid", gap: 10 }}>
      <Field label="Add a post" {...(dup ? { error: "That post is already on the list." } : (full || postIds.length >= MAX_PREFERENCES) ? { error: `You can list at most ${MAX_PREFERENCES} posts.` } : {})}>
        <PostField value={draft} onChange={setDraft} />
      </Field>
      <div>
        <Button type="button" variant="secondary" size="sm" onClick={add} disabled={!draft.trim() || postIds.length >= MAX_PREFERENCES}>
          Add to list
        </Button>
      </div>
      {postIds.length === 0 ? (
        <p style={{ fontSize: 13, color: "var(--ink2)", margin: 0 }}>No posts yet. Add the posts in order of preference.</p>
      ) : (
        <ol aria-label="Posts in order of preference" style={{ margin: 0, paddingInlineStart: 20, display: "grid", gap: 6 }}>
          {postIds.map((id, i) => (
            <li key={id} style={{ fontSize: 13 }}>
              <span>Choice {i + 1}: post {formatShortId(id)}</span>{" "}
              <Button type="button" variant="ghost" size="sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move choice ${i + 1} up`}>
                Up
              </Button>
              <Button type="button" variant="ghost" size="sm" disabled={i === postIds.length - 1} onClick={() => move(i, 1)} aria-label={`Move choice ${i + 1} down`}>
                Down
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => { setFull(false); onChange(postIds.filter((p) => p !== id)); }} aria-label={`Remove choice ${i + 1}`}>
                Remove
              </Button>
            </li>
          ))}
        </ol>
      )}
      {error && (
        <p role="alert" style={{ fontSize: 12.5, margin: 0 }}>
          {error}
        </p>
      )}
    </div>
  );
}

export const toItems = (ids: string[]) => ids.map((postId, i) => ({ postId, rank: i + 1 }));
