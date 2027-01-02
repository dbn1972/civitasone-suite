"use client";

import { useState } from "react";
import { AcceptedNotice, Button, Card, DataTable, Field, Input, Select, StatusPill } from "@/app/_components/ds";
import { useAcceptedWrite } from "@/lib/useAcceptedWrite";
import { createCadre } from "./_data/client";
import { SERVICE_GROUPS, type Cadre } from "./_data/types";

type CadreRow = Cadre & Record<string, unknown>;

export function validateCadre(code: string, name: string): Record<string, string> {
  const e: Record<string, string> = {};
  if (code.trim().length < 2 || code.trim().length > 32) e.code = "Cadre code must be 2 to 32 characters.";
  if (name.trim().length < 2) e.name = "Enter the cadre name (at least 2 characters).";
  return e;
}

export function CadresTab({ cadres, canWrite }: { cadres: Cadre[]; canWrite: boolean }) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [serviceGroup, setServiceGroup] = useState<string>(SERVICE_GROUPS[0]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const accepted = useAcceptedWrite();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const found = validateCadre(code, name);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    await accepted.run(async () => {
      await createCadre({ code: code.trim(), name: name.trim(), serviceGroup });
      setCode("");
      setName("");
    });
  }

  return (
    <>
      {canWrite && (
        <Card title="Add a cadre" padding>
          <form onSubmit={submit} noValidate style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-start" }}>
            <Field label="Cadre code" required error={errors.code} hint="A short unique code, for example IAS-UP">
              <Input value={code} onChange={(e) => setCode(e.target.value)} maxLength={32} />
            </Field>
            <Field label="Cadre name" required error={errors.name}>
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Service group" required>
              <Select value={serviceGroup} onChange={(e) => setServiceGroup(e.target.value)}>
                {SERVICE_GROUPS.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </Select>
            </Field>
            <div style={{ alignSelf: "flex-end" }}>
              <Button type="submit" loading={accepted.isBusy}>
                Add cadre
              </Button>
            </div>
          </form>
          <AcceptedNotice {...accepted.noticeProps} message="The cadre was received and will appear in the list shortly." />
        </Card>
      )}
      <Card title={`Cadres (${cadres.length})`} padding>
        <DataTable<CadreRow>
          caption="Cadres"
          rows={cadres as CadreRow[]}
          sortable
          filterable
          filterPlaceholder="Search cadres"
          pageSize={25}
          emptyIcon="👥"
          emptyTitle="No cadres yet"
          emptyMessage={canWrite ? "Add the first cadre above." : "No cadres have been set up."}
          columns={[
            { key: "code", label: "Code" },
            { key: "name", label: "Name" },
            { key: "serviceGroup", label: "Service group" },
            { key: "status", label: "Status", render: (r) => <StatusPill status={r.status} /> },
          ]}
        />
      </Card>
    </>
  );
}
