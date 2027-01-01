"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button, Field, Input, PageHeader, Select } from "@/app/_components/ds";
import { useFormError } from "@/lib/useFormError";

// DB CHECK estab_rooms_type_check (migration 0034): standard | suite | meeting.
const ROOM_TYPES = [
  { value: "standard", label: "Standard" },
  { value: "suite", label: "Suite" },
  { value: "meeting", label: "Meeting room" },
] as const;

type Guesthouse = { id: string; name: string; location?: string };
type FieldKey = "guesthouseId" | "roomNo" | "capacity";

/**
 * GAP-ESTAB-GUESTHOUSE-ROOM-NEW-01: register a guest-house room.
 *
 * The booking form (/estab/guesthouse/new) can only pick from rooms that already
 * exist; with none registered it is a dead end ("No rooms are registered yet").
 * The service has always exposed POST /v1/estab/rooms (addRoom), but there was no
 * screen to call it, so rooms could only be seeded by SQL. This screen closes that
 * gap: an establishment officer registers a room, it is created with status
 * "available", and booking becomes possible immediately.
 */
export default function NewGuesthouseRoomPage() {
  const router = useRouter();
  const [guesthouses, setGuesthouses] = useState<Guesthouse[]>([]);
  // "loading" until the directory answers; "error" on a non-OK/network failure
  // (never read as "no guest houses"); "api" once a real list is in hand.
  const [ghSource, setGhSource] = useState<"loading" | "api" | "error">("loading");
  const [guesthouseId, setGuesthouseId] = useState("");
  const [roomNo, setRoomNo] = useState("");
  const [type, setType] = useState<(typeof ROOM_TYPES)[number]["value"]>("standard");
  const [capacity, setCapacity] = useState("1");
  const [submitting, setSubmitting] = useState(false);
  // `done` stays true after a successful accept so the button never re-enables
  // during the redirect window (double-submit guard).
  const [done, setDone] = useState(false);
  // A persistent error banner — NOT auto-dismissed (WCAG 2.2.1): it clears on the
  // next submit, never on a timer.
  const [submitError, setSubmitError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const formError = useFormError("room");

  const fieldRefs = useRef<Partial<Record<FieldKey, HTMLInputElement | HTMLSelectElement | null>>>({});
  const setRef = (key: FieldKey) => (el: HTMLInputElement | HTMLSelectElement | null) => {
    fieldRefs.current[key] = el;
  };

  // Load the guest-house directory for the picker (a room always belongs to one).
  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch("/api/proxy/v1/estab/guesthouses?limit=500", { signal: controller.signal });
        if (!res.ok) { setGhSource("error"); return; }
        const body = (await res.json()) as { data?: Guesthouse[] };
        const list = body.data ?? [];
        setGuesthouses(list);
        setGhSource("api");
        // Pre-select when there is exactly one guest house — the common case.
        if (list.length === 1) setGuesthouseId(list[0].id);
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
        setGhSource("error");
      }
    })();
    return () => controller.abort();
  }, []);

  function validate(): Partial<Record<FieldKey, string>> {
    const errs: Partial<Record<FieldKey, string>> = {};
    if (!guesthouseId.trim()) errs.guesthouseId = "Select a guest house.";
    const no = roomNo.trim();
    if (!no) errs.roomNo = "Room number is required.";
    else if (no.length > 20) errs.roomNo = "Room number must be 20 characters or fewer.";
    const cap = Number(capacity);
    if (!Number.isInteger(cap) || cap < 1 || cap > 20) errs.capacity = "Capacity must be a whole number from 1 to 20.";
    return errs;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || done) return; // hard double-submit guard
    const errs = validate();
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) {
      const order: FieldKey[] = ["guesthouseId", "roomNo", "capacity"];
      const first = order.find((k) => errs[k]);
      if (first) fieldRefs.current[first]?.focus();
      return;
    }
    setSubmitting(true);
    setSubmitError("");
    formError.clear();
    try {
      const payload = {
        guesthouseId: guesthouseId.trim(),
        roomNo: roomNo.trim(),
        type,
        capacity: Number(capacity),
      };
      const res = await fetch("/api/proxy/v1/estab/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.status === 202 || res.ok) {
        setDone(true);
        // Straight to the booking form, where the new room is now available.
        router.push(`/estab/guesthouse/new?roomAdded=${encodeURIComponent(roomNo.trim())}`);
        router.refresh();
        return;
      }
      const result = await formError.fromResponse(res, "save");
      setSubmitError(result.message);
      setFieldErrors((prev) => ({
        ...prev,
        ...(result.fieldErrors.roomNo ? { roomNo: result.fieldErrors.roomNo } : {}),
        ...(result.fieldErrors.capacity ? { capacity: result.fieldErrors.capacity } : {}),
        ...(result.fieldErrors.guesthouseId ? { guesthouseId: result.fieldErrors.guesthouseId } : {}),
      }));
      setSubmitting(false);
    } catch (caught) {
      setSubmitError(formError.fromException("save", caught).message);
      setSubmitting(false);
    }
  };

  // A failed directory load has its own alert; only a successful, empty list reads as "none".
  const ghNote =
    ghSource === "error"
      ? "The guest-house directory could not be loaded. Refresh to try again."
      : ghSource === "api" && guesthouses.length === 0
        ? "No guest house is registered yet. A guest house must exist before a room can be added to it."
        : "";
  const pickerDisabled = ghSource !== "api" || ghNote !== "";

  return (
    <div className="page-main wrap">
      <PageHeader
        title="Register Guest House Room"
        subtitle="Add a room so it can be booked from the guest-house register."
        back="/estab/guesthouse"
        help="estab"
      />

      {submitError && (
        <div
          className="alert"
          role="alert"
          aria-live="assertive"
          style={{
            background: "var(--badbg)",
            border: "1px solid var(--badbd)",
            color: "var(--bad)",
            borderRadius: 12,
            padding: "13px 16px",
            marginBottom: 18,
            fontSize: 13,
          }}
        >
          {submitError}
        </div>
      )}

      <div className="card">
        <div className="card-h">
          <h3>Room details</h3>
        </div>
        {/* noValidate: our own per-field messages replace the browser's native bubbles. */}
        <form onSubmit={handleSubmit} noValidate>
          <div className="fields" style={{ display: "grid", gap: 14, padding: 16 }}>
            <Field label="Guest house" required error={fieldErrors.guesthouseId} hint={ghNote || undefined}>
              <Select
                ref={setRef("guesthouseId")}
                value={guesthouseId}
                onChange={(e) => setGuesthouseId(e.target.value)}
                disabled={pickerDisabled}
              >
                <option value="">{ghSource === "loading" ? "Loading guest houses…" : "Select a guest house"}</option>
                {guesthouses.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.location ? `${g.name} · ${g.location}` : g.name}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="Room number" required error={fieldErrors.roomNo}>
              <Input
                ref={setRef("roomNo")}
                value={roomNo}
                onChange={(e) => setRoomNo(e.target.value)}
                maxLength={20}
                placeholder="e.g. 101"
              />
            </Field>

            <Field label="Room type">
              <Select value={type} onChange={(e) => setType(e.target.value as typeof type)}>
                {ROOM_TYPES.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="Capacity" required error={fieldErrors.capacity} hint="Number of guests the room sleeps (1–20).">
              <Input
                ref={setRef("capacity")}
                type="number"
                min={1}
                max={20}
                step={1}
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
              />
            </Field>

            <div style={{ display: "flex", gap: 10 }}>
              <Button type="submit" disabled={submitting || done || pickerDisabled}>
                {submitting || done ? "Registering…" : "Register room"}
              </Button>
              <Button type="button" variant="ghost" onClick={() => router.push("/estab/guesthouse")}>
                Cancel
              </Button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
