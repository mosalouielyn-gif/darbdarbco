import assert from "node:assert/strict";
import test from "node:test";
import { getProductionSourceCorrectionAction, getProductionSourceCorrectionRequestId } from "./payroll-production-correction-notification.ts";

const correctionNotification = (overrides = {}) => ({
  id: "notice-1",
  type: "App\\Notifications\\PayrollProductionCorrectionRequested",
  data: { correction_request_id: 37, status: "awaiting_correction", ...overrides },
  read_at: null,
  created_at: null,
});

test("routes the targeted correction action only to the Production Clerk", () => {
  assert.equal(getProductionSourceCorrectionRequestId(correctionNotification(), "production_clerk"), 37);
  assert.equal(getProductionSourceCorrectionAction(correctionNotification(), "production_clerk"), "Correct Production Record");
  assert.equal(getProductionSourceCorrectionRequestId(correctionNotification(), "payroll_personnel"), null);
});

test("ignores stale, malformed, and already closed source correction notifications", () => {
  assert.equal(getProductionSourceCorrectionRequestId(correctionNotification({ correction_request_id: "bad" }), "production_clerk"), null);
  assert.equal(getProductionSourceCorrectionRequestId(correctionNotification({ status: "verified" }), "production_clerk"), null);
});
