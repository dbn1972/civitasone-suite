"use client";

import { useState } from "react";
import { AcceptedNotice, Button, Card, DataTable, Field, Input, Select, StatusPill } from "@/app/_components/ds";
import { useAcceptedWrite } from "@/lib/useAcceptedWrite";
import { createRoster } from "./_data/client";
import { ROSTER_MODEL_LABEL, ROSTER_MODELS, ROSTER_SIZE, type Cadre, type Roster, type RosterModel } from "./_data/types";

type RosterRow = Roster & Record<string, unknown>;

export function validateRoster(cadreId: string, name: string): Record<string, string> {
  const e: Record<string, string> = {};
  if (!cadreId) e.cadreId = "Choose a cadre.";
  if (name.trim().length < 3 || name.trim().length > 120) e.name = "Roster name must be 3 to 120 characters.";
  return e;
}

export function RostersTab({ rosters, cadres, canWrite }: { rosters: Roster[]; cadres: Cadre[]; canWrite: boolean }) {
  const [cadreId, setCadreId] = useState("");
  const [name, setName] = useState("");
  const [model, setModel] = useState<RosterModel>("100_point");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const accepted = useAcceptedWrite();
  const cadreName = new Map(cadres.map((c) => [c.id, c.name]));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const found = validateRoster(cadreId, name);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    await accepted.run(async () => {
      await createRoster({ cadreId, name: name.trim(), model });
      setName("");
    });
  }

  return (
    <>
      {canWrite && (
        <Card title="Create a reservation roster" padding>
          <p style={{ fontSize: 12.5, color: "var(--ink2)", margin: "0 0 10px" }}>
            The service lays out the reserved points using default quotas. If the notified roster for your cadre differs,
            confirm the point sequence before relying on it.
          </p>
          <form onSubmit={submit} noValidate style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-start" }}>
            <Field label="Cadre" required error={errors.cadreId}>
              <Select value={cadreId} onChange={(e) => setCadreId(e.target.value)}>
                <option value="">Choose a cadre</option>
                {cadres.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Roster name" required error={errors.name}>
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
            </Field>
            <Field label="Roster model" required>
              <Select value={model} onChange={(e) => setModel(e.target.value as RosterModel)}>
                {ROSTER_MODELS.map((m) => (
                  <option key={m} value={m}>
                    {ROSTER_MODEL_LABEL[m]} ({ROSTER_SIZE[m]} points)
                  </option>
                ))}
              </Select>
            </Field>
            <div style={{ alignSelf: "flex-end" }}>
              <Button type="submit" loading={accepted.isBusy}>
                Create roster
              </Button>
            </div>
          </form>
          <AcceptedNotice {...accepted.noticeProps} message="The roster was received and will appear in the list shortly." />
        </Card>
      )}
      <Card title={`Rosters (${rosters.length})`} padding>
        <DataTable<RosterRow>
          caption="Reservation rosters"
          rows={rosters as RosterRow[]}
          rowHref={(r) => `/estab/post-register/rosters/${r.id}`}
          identifyingColumnKey="name"
          sortable
          pageSize={25}
          emptyIcon="📋"
          emptyTitle="No rosters yet"
          emptyMessage={canWrite ? "Create the first roster above." : "No reservation rosters have been set up."}
          columns={[
            { key: "name", label: "Roster" },
            { key: "cadreId", label: "Cadre", render: (r) => cadreName.get(r.cadreId) ?? "Unknown cadre" },
            { key: "model", label: "Model", render: (r) => ROSTER_MODEL_LABEL[r.model] ?? r.model },
            { key: "totalPoints", label: "Points", align: "right" },
            { key: "status", label: "Status", render: (r) => <StatusPill status={r.status} /> },
          ]}
        />
      </Card>
    </>
  );
}
