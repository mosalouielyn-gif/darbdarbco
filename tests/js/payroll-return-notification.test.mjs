import assert from "node:assert/strict";
import test from "node:test";
import {
  getReturnedPayrollNotificationAction,
  getReturnedPayrollSlipId,
  navigateToReturnedPayrollSlip,
} from "../../resources/ts/app/lib/payroll-return-notification.ts";

const notification = (overrides = {}) => ({
  id: "notice-1",
  type: "App\\Notifications\\PayrollReturnedForCorrection",
  data: {
    status: "Returned for Correction",
    payroll_slip_id: 37,
  },
  read_at: null,
  created_at: null,
  ...overrides,
});

test("returned payroll notification resolves to its saved slip id", () => {
  assert.equal(getReturnedPayrollSlipId(notification()), 37);
  assert.equal(getReturnedPayrollNotificationAction(notification(), "payroll_personnel"), "Review Corrections");
  assert.equal(getReturnedPayrollNotificationAction(notification(), "finance_officer"), null);
});

test("returned payroll navigation opens the returned slip for editing", async () => {
  const opened = [];
  const navigated = await navigateToReturnedPayrollSlip(notification(), async (slipId) => {
    opened.push(slipId);
    return true;
  });

  assert.equal(navigated, true);
  assert.deepEqual(opened, [37]);
});

test("source-correction completion notification returns Payroll Personnel to the same returned slip", () => {
  const correctedSourceNotification = notification({
    type: "App\\Notifications\\PayrollProductionSourceCorrected",
    data: { status: "Returned for Correction", payroll_slip_id: 42 },
  });

  assert.equal(getReturnedPayrollSlipId(correctedSourceNotification), 42);
  assert.equal(getReturnedPayrollNotificationAction(correctedSourceNotification, "payroll_personnel"), "Review Corrections");
  assert.equal(getReturnedPayrollNotificationAction(correctedSourceNotification, "production_clerk"), null);
});

test("unrelated, stale, and malformed notifications do not open a payroll slip", async () => {
  const opened = [];
  const openPayroll = (slipId) => {
    opened.push(slipId);
    return true;
  };

  assert.equal(getReturnedPayrollSlipId(notification({ type: "App\\Notifications\\PayrollSubmittedForValidation" })), null);
  assert.equal(getReturnedPayrollSlipId(notification({ data: { status: "Submitted for Validation", payroll_slip_id: 37 } })), null);
  assert.equal(getReturnedPayrollSlipId(notification({ data: { status: "Returned for Correction", payroll_slip_id: "not-a-number" } })), null);
  assert.equal(await navigateToReturnedPayrollSlip(notification({ data: { status: "Returned for Correction", payroll_slip_id: 0 } }), openPayroll), false);
  assert.deepEqual(opened, []);
});
