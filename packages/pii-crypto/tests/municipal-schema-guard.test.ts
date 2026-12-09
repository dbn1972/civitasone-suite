/**
 * DEF-11 regression guard: every municipal citizen-PII column must stay an
 * `encryptedText` Drizzle column (ciphertext at rest), and each one must be
 * covered by the deploy backfill target list. Fails if someone reverts a column
 * to plain text/varchar, or adds a target without the matching schema change.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MUNICIPAL_PII_TARGETS } from "../src/index.js";

const SERVICES = join(dirname(fileURLToPath(import.meta.url)), "../../../services");

/** service -> table -> schema file that declares it. */
const SCHEMA_FILES: Record<string, Record<string, string>> = {
  market: {
    market_allotments: "market-service/src/modules/allotments/schema.ts",
    market_lifecycle_requests: "market-service/src/modules/lifecycle/schema.ts",
  },
  animal: { animal_registrations: "animal-service/src/modules/registration/schema.ts" },
  crematorium: {
    crematorium_bookings: "crematorium-service/src/modules/bookings/schema.ts",
    crematorium_facilities: "crematorium-service/src/modules/facilities/schema.ts",
  },
  event: { event_applications: "event-service/src/modules/applications/schema.ts" },
  roadcut: { roadcut_applications: "roadcut-service/src/modules/applications/schema.ts" },
  shop: { applications: "shop-service/src/modules/registrations/schema.ts" },
  trade: { trade_applications: "trade-service/src/modules/applications/schema.ts" },
};

describe("DEF-11 municipal PII columns are encryptedText", () => {
  for (const [svc, targets] of Object.entries(MUNICIPAL_PII_TARGETS)) {
    for (const target of targets) {
      it(`${svc}.${target.table}: ${target.columns.join(", ")}`, () => {
        const file = SCHEMA_FILES[svc]?.[target.table];
        expect(file, `no schema file mapped for ${svc}.${target.table}`).toBeTruthy();
        const src = readFileSync(join(SERVICES, file as string), "utf8");
        for (const col of target.columns) {
          expect(src, `${svc}.${target.table}.${col} must be encryptedText("${col}")`).toMatch(
            new RegExp(`encryptedText\\("${col}"\\)`),
          );
          expect(src).not.toMatch(new RegExp(`(?:varchar|text)\\("${col}"`));
        }
      });
    }
  }

  it("covers all seven municipal services", () => {
    expect(Object.keys(MUNICIPAL_PII_TARGETS).sort()).toEqual(
      ["animal", "crematorium", "event", "market", "roadcut", "shop", "trade"],
    );
  });
});
