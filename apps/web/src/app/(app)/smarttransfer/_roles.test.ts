import { describe, expect, it } from "vitest";
import { canActOnOrder, canDecideAppeal } from "./_roles";

describe("authority ladder (display hints)", () => {
  it("an approver may act on an appointing-authority order but not a cadre-controlling one", () => {
    expect(canActOnOrder(["smarttransfer_approver"], "appointing_authority")).toBe(true);
    expect(canActOnOrder(["smarttransfer_approver"], "cadre_controlling_authority")).toBe(false);
  });
  it("only the head or super admin may act on a state-government order", () => {
    expect(canActOnOrder(["dept_head"], "state_government")).toBe(false);
    expect(canActOnOrder(["smarttransfer_head"], "state_government")).toBe(true);
  });
  it("an appeal needs a rung above the approving authority", () => {
    expect(canDecideAppeal(["smarttransfer_approver"], "appointing_authority")).toBe(false);
    expect(canDecideAppeal(["dept_head"], "appointing_authority")).toBe(true);
    expect(canDecideAppeal(["smarttransfer_head"], "state_government")).toBe(false);
    expect(canDecideAppeal(["super_admin"], "state_government")).toBe(true);
  });
});
