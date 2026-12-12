export const COMMANDS = {
  itemCreate:           "stock.item.create",
  warehouseCreate:      "stock.warehouse.create",
  entryCreate:          "stock.entry.create",
  physicalCreate:       "stock.physical.create",
  physicalApprove:      "stock.physical.approve",
  physicalReject:       "stock.physical.reject",
  ewbGenerate:          "stock.ewb.generate",
  ewbCancel:            "stock.ewb.cancel",
  ewbUpdateVehicle:     "stock.ewb.update_vehicle",
} as const;

export const EVENTS = {
  entryCreated:  "stock.entry.created",
  stockNegative: "stock.stock.negative_rejected",
  physicalPending:  "stock.physical.pending_approval",
  physicalApproved: "stock.physical.approved",
  physicalRejected: "stock.physical.rejected",
} as const;

export const CONSUMED = {
  grnAccepted: "procurement.grn.accepted",
} as const;

export const SERVICE = "stock";
