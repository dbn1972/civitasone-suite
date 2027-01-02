import { formatShortId } from "@/lib/formatters";
import { humanize, movementLabel } from "./format";
import type { Cycle, Scenario, TransferOrder, TransferRequest } from "./types";

export type Opt = { id: string; label: string };

export const cycleOptions = (rows: Cycle[]): Opt[] => rows.map((c) => ({ id: c.id, label: `${c.name} (${humanize(c.status)})` }));

export const scenarioOptions = (rows: Scenario[]): Opt[] => rows.map((s) => ({ id: s.id, label: `${s.name} (${humanize(s.status)})` }));

export const orderOptions = (rows: TransferOrder[]): Opt[] =>
  rows.map((o) => ({ id: o.id, label: `${o.orderNumber ?? formatShortId(o.id)} · employee ${formatShortId(o.employeeId)} · ${humanize(o.status)}` }));

export const requestOptions = (rows: TransferRequest[]): Opt[] =>
  rows.map((r) => ({ id: r.id, label: `${formatShortId(r.id)} · employee ${formatShortId(r.employeeId)} · ${movementLabel(r.movementKind)} · ${humanize(r.status)}` }));
