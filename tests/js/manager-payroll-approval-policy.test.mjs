import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const testDirectory = dirname(fileURLToPath(import.meta.url));
const componentPath = resolve(testDirectory, "../../resources/ts/app/components/manager-payroll-slip-details.tsx");

test("Manager approval gate restricts provisional and negative-net approvals to the authorized demo environment", async () => {
  const bundleDirectory = await mkdtemp(join(testDirectory, ".manager-payroll-approval-policy-"));
  const bundlePath = join(bundleDirectory, "manager-payroll-slip-details.mjs");

  try {
    await build({
      entryPoints: [componentPath],
      outfile: bundlePath,
      bundle: true,
      format: "esm",
      platform: "browser",
      target: "es2022",
      jsx: "automatic",
      external: ["react", "react-dom", "react-dom/*"],
      logLevel: "silent",
    });

    const { getManagerPayrollApprovalBlockReason } = await import(pathToFileURL(bundlePath).href);
    const awaitingApprovalSlip = {
      status: "Awaiting Manager Approval",
      pricingRuleId: "usd_per_harvest_half_up_v1_provisional",
      savedNet: "500.00",
    };

    assert.equal(getManagerPayrollApprovalBlockReason(awaitingApprovalSlip, false), "Settlement policy approval is required.");
    assert.equal(getManagerPayrollApprovalBlockReason(awaitingApprovalSlip, true), null);
    assert.equal(getManagerPayrollApprovalBlockReason({ ...awaitingApprovalSlip, savedNet: "0.00" }, true), null);
    assert.equal(
      getManagerPayrollApprovalBlockReason({ ...awaitingApprovalSlip, savedNet: "-2000.00" }, true),
      null,
    );
    assert.equal(
      getManagerPayrollApprovalBlockReason({ ...awaitingApprovalSlip, savedNet: "-2000.00" }, false),
      "Negative-net payroll approval is available only for calculation review in the authorized test environment.",
    );
    assert.equal(
      getManagerPayrollApprovalBlockReason({ ...awaitingApprovalSlip, pricingRuleId: "historical_php_rate", savedNet: "-1.00" }, true),
      null,
    );
    assert.equal(
      getManagerPayrollApprovalBlockReason({ ...awaitingApprovalSlip, pricingRuleId: "historical_php_rate", savedNet: "-1.00" }, false),
      "Negative-net payroll approval is available only for calculation review in the authorized test environment.",
    );
    assert.equal(getManagerPayrollApprovalBlockReason({ ...awaitingApprovalSlip, status: "Approved", savedNet: "-2000.00" }, true), null);
  } finally {
    await rm(bundleDirectory, { recursive: true, force: true });
  }
});
