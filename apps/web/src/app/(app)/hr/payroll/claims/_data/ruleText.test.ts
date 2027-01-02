import { describe, it, expect } from "vitest";
import { humanRule } from "./ruleText";

describe("humanRule", () => {
  it("shows the cap in rupees, never raw paise", () => {
    const out = humanRule("LTC_FARE_CAP_HOMETOWN 1500000/person (level 6)");
    expect(out).toBe("LTC fare cap — home town: ₹15,000.00/person (level 6)");
    expect(out).not.toMatch(/1500000/);
  });
  it("handles per-child and per-day caps", () => {
    expect(humanRule("CEA_PER_CHILD_ANNUAL 240000")).toBe("Children's education allowance — per child a year: ₹2,400.00");
    expect(humanRule("TADA_LODGING_CAP_PER_NIGHT 450000/night (level 9)")).toContain("₹4,500.00/night");
  });
  it("passes free text through", () => {
    expect(humanRule("actual fare on verification")).toBe("actual fare on verification");
  });
});
