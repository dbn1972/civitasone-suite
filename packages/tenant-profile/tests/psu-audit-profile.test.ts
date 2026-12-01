/**
 * PSU audit_profile consistency: the value the admin composition migrations leave on the `psu` org_profile must be a
 * member of the code enum (AUDIT_PROFILES), and equal the catalogue PSU profile setting. Pure filesystem scan, no DB.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AUDIT_PROFILES, getProfile } from "../src/index.js";

const dir = join(fileURLToPath(new URL(".", import.meta.url)), "../../../services/admin-service/migrations");

/** Replays every admin migration in order, tracking the last audit_profile written for the psu org_profile row. */
function finalSeededPsuAuditProfile(): string | undefined {
  let value: string | undefined;
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
    const sql = readFileSync(join(dir, f), "utf8").replace(/--[^\n]*/g, "");
    for (const stmt of sql.split(";")) {
      if (!/org_profile/.test(stmt) || !/code\s*=\s*'psu'/.test(stmt)) continue;
      const m = /"audit_profile"\s*:\s*"([a-z_]+)"/.exec(stmt) ?? /\{audit_profile\}'\s*,\s*'"([a-z_]+)"'/.exec(stmt);
      if (m) value = m[1];
    }
  }
  return value;
}

describe("PSU audit_profile: migration seed vs code enum", () => {
  it("catalogue PSU auditProfile is an AUDIT_PROFILES member", () => {
    expect(AUDIT_PROFILES).toContain(getProfile("psu")!.settings!.auditProfile);
  });
  it("final migration-seeded psu rule_packs.audit_profile is a valid member and equals the code value", () => {
    const seeded = finalSeededPsuAuditProfile();
    expect(seeded).toBeDefined();
    expect(AUDIT_PROFILES as readonly string[]).toContain(seeded);
    expect(seeded).toBe(getProfile("psu")!.settings!.auditProfile);
  });
  it("cag_dpe is not a valid audit profile", () => {
    expect(AUDIT_PROFILES as readonly string[]).not.toContain("cag_dpe");
  });
});
