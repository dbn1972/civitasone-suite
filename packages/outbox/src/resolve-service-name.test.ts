import { describe, it, expect, afterEach } from "vitest";
import { resolveServiceName } from "./index.js";

describe("resolveServiceName", () => {
  const origEnv = { ...process.env };
  const origArgv = process.argv.slice();
  afterEach(() => {
    process.env = { ...origEnv };
    process.argv = origArgv.slice();
  });

  it("prefers an explicit SERVICE_NAME", () => {
    process.env.SERVICE_NAME = "crm-service";
    expect(resolveServiceName()).toBe("crm-service");
  });

  it("derives <name>-service from pm_exec_path when SERVICE_NAME is unset", () => {
    delete process.env.SERVICE_NAME;
    process.env.pm_exec_path =
      "/home/ec2-user/CivitasOne/civitasone-suite/services/finance-service/dist/index.js";
    expect(resolveServiceName()).toBe("finance-service");
  });

  it("falls back to the process.argv[1] path when pm_exec_path is unset", () => {
    delete process.env.SERVICE_NAME;
    delete process.env.pm_exec_path;
    process.argv = ["node", "/app/services/helpdesk-service/dist/index.js"];
    expect(resolveServiceName()).toBe("helpdesk-service");
  });

  it("falls back to the literal 'service' when nothing else resolves", () => {
    delete process.env.SERVICE_NAME;
    delete process.env.pm_exec_path;
    process.argv = ["node", "/tmp/repl.js"];
    expect(resolveServiceName()).toBe("service");
  });
});
