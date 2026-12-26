import { describe, expect, it } from "vitest";
import { isValidCron } from "../src/modules/backup/validators.js";
import { cronExpressionSchema } from "../src/modules/scheduled-jobs/validators.js";
import { DEFAULT_SERVICES } from "../src/modules/health/domain.js";

describe("cron validation (scheduled-jobs + backup shared)", () => {
  it.each(["0 0 * * *", "*/15 * * * *", "0 2 1 1 *", "30 9 29 2 *", "0 0 31 1,3 *", "0 0 31 2 1", "5-10/5 0-23 * * 0-7", "0 0 1,15 * *"])(
    "accepts %s",
    (c) => {
      expect(isValidCron(c)).toBe(true);
      expect(cronExpressionSchema.safeParse(c).success).toBe(true);
    },
  );

  it.each([
    "0 0 31 2 *",
    "0 0 30 2 *",
    "0 0 31 4 *",
    "0 0 31 4,6,9,11 *",
    "*/0 * * * *",
    "99 99 99 99 99",
    "60 0 * * *",
    "0 24 * * *",
    "0 0 0 * *",
    "0 0 * 13 *",
    "0 0 * * 8",
    "30-10 * * * *",
    "0 0 * *",
    "0 0 * * * *",
  ])("rejects %s", (c) => {
    expect(isValidCron(c)).toBe(false);
    expect(cronExpressionSchema.safeParse(c).success).toBe(false);
  });
});

describe("health DEFAULT_SERVICES", () => {
  it("has unique ports and names", () => {
    const ports = DEFAULT_SERVICES.map((s) => s.port);
    expect(new Set(ports).size).toBe(ports.length);
    const names = DEFAULT_SERVICES.map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
  });
  it("matches real service ports for asset and project", () => {
    const p = (n: string) => DEFAULT_SERVICES.find((s) => s.name === n)?.port;
    expect(p("asset-service")).toBe(3015);
    expect(p("project-service")).toBe(3014);
  });
});
