/**
 * DEF-19: e-Invoice must fail closed outside live mode and never present a real-looking IRN.
 * No DB, no secrets, no network.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const payload = {
  version: "1.1",
  docDtls: { typ: "INV", no: "INV/2026/0001", dt: "01/01/2026" },
} as never;

async function load(env: Record<string, string | undefined>) {
  vi.resetModules();
  for (const k of ["EINVOICE_MODE", "NODE_ENV", "EINVOICE_CLIENT_ID", "EINVOICE_CLIENT_SECRET", "EINVOICE_GSTIN"]) {
    vi.stubEnv(k, env[k] as string);
    if (env[k] === undefined) delete process.env[k];
  }
  return import("../src/modules/einvoice/nic-client.js");
}

afterEach(() => vi.unstubAllEnvs());

describe("DEF-19 e-invoice fail-closed", () => {
  it("unset EINVOICE_MODE (the old mock default) does NOT yield an IRN", async () => {
    const nic = await load({});
    expect(nic.getEInvoiceMode()).toBe("disabled");
    await expect(nic.generateIrn(payload)).rejects.toThrow(/not live/);
    await expect(nic.cancelIrn("x", "r")).rejects.toThrow(/not live/);
    await expect(nic.getIrnByDocNo("g", "INV1", "2025-26")).rejects.toThrow(/not live/);
  });

  it("an unknown mode value also fails closed", async () => {
    const nic = await load({ EINVOICE_MODE: "sandbox" });
    await expect(nic.generateIrn(payload)).rejects.toMatchObject({ code: "EINVOICE_NOT_LIVE" });
  });

  it("explicit mock mode returns clearly watermarked, non-GSTN output (no 64-hex IRN)", async () => {
    const nic = await load({ EINVOICE_MODE: "mock", NODE_ENV: "development" });
    const r = await nic.generateIrn(payload);
    expect(r.irn).toContain(nic.MOCK_WATERMARK);
    expect(r.irn).not.toMatch(/^[0-9a-f]{64}$/i);
    expect(r.ackNo).toContain(nic.MOCK_WATERMARK);
    expect(r.signedQrCode).toContain(nic.MOCK_WATERMARK);
    expect(JSON.parse(r.signedInvoice)._mock).toBe(true);
    expect((await nic.getIrnByDocNo("g", "INV1", "2025-26")).irn).toContain(nic.MOCK_WATERMARK);
  });

  it("mock mode is refused in production even if startup is bypassed", async () => {
    const nic = await load({ EINVOICE_MODE: "mock", NODE_ENV: "production" });
    await expect(nic.generateIrn(payload)).rejects.toThrow(/not live/);
  });

  it("startup assertion: mock in production throws", async () => {
    const nic = await load({});
    expect(() => nic.assertEInvoiceMode({ EINVOICE_MODE: "mock", NODE_ENV: "production" })).toThrow(/forbidden/);
  });

  it("startup assertion: live without NIC credentials throws, with credentials passes", async () => {
    const nic = await load({});
    expect(() => nic.assertEInvoiceMode({ EINVOICE_MODE: "live", NODE_ENV: "production" })).toThrow(/EINVOICE_CLIENT_ID/);
    expect(
      nic.assertEInvoiceMode({
        EINVOICE_MODE: "live", NODE_ENV: "production",
        EINVOICE_CLIENT_ID: "a", EINVOICE_CLIENT_SECRET: "b", EINVOICE_GSTIN: "07AAAAA0000A1Z5",
      }),
    ).toBe("live");
  });

  it("startup assertion: disabled is allowed but warns; mock in dev warns", async () => {
    const nic = await load({});
    const warn = vi.fn();
    expect(nic.assertEInvoiceMode({ NODE_ENV: "production" }, { warn })).toBe("disabled");
    expect(nic.assertEInvoiceMode({ EINVOICE_MODE: "mock" }, { warn })).toBe("mock");
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("both entrypoints call the startup assertion", async () => {
    const { readFileSync } = await import("node:fs");
    for (const f of ["../src/index.ts", "../src/worker.ts"]) {
      expect(readFileSync(new URL(f, import.meta.url), "utf8")).toContain("assertEInvoiceMode(");
    }
  });
});
