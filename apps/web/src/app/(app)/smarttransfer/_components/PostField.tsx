"use client";

import { useEffect, useState } from "react";
import { Input, Select } from "@/app/_components/ds";
import { fetchPosts } from "../_data/client";

/**
 * Post chooser: a select fed by the sanctioned post register (estab); when the register can't be read, a typed-id
 * input so the form stays usable. Must sit inside a <Field> (it picks up the id/aria wiring from it).
 */
export function PostField({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const [posts, setPosts] = useState<Array<{ id: string; label: string }> | null>(null);

  useEffect(() => {
    let live = true;
    fetchPosts()
      .then((p) => live && setPosts(p))
      .catch(() => live && setPosts([]));
    return () => {
      live = false;
    };
  }, []);

  if (posts && posts.length > 0) {
    return (
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose a post</option>
        {posts.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
          </option>
        ))}
      </Select>
    );
  }
  return <Input value={value} onChange={(e) => onChange(e.target.value.trim())} placeholder="Post id (UUID)" autoComplete="off" />;
}
