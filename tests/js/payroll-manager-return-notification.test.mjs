import assert from "node:assert/strict";
import test from "node:test";
import {
  getPayrollManagerReturnNotificationAction,
  getPayrollManagerReturnSlipId,
  navigateToManagerReturnedPayrollSlip,
} from "../../resources/ts/app/lib/payroll-manager-return-notification.ts";

const notification = (overrides = {}) => ({
  id: "notice-1",
  type: "App\\Notifications\\PayrollReturnedByManager",
  data: {
    status: "Returned for Finance Review",
    payroll_slip_id: 37,
  },
  read_at: null,
  created_at: null,
  ...overrides,
});

test("Manager return notifications are actionable only by Finance Officers", () => {
  assert.equal(getPayrollManagerReturnSlipId(notification()), 37);
  assert.equal(getPayrollManagerReturnNotificationAction(notification(), "finance_officer"), "Review Payroll");
  assert.equal(getPayrollManagerReturnNotificationAction(notification(), "manager_admin"), null);
});

test("Review Payroll navigates to the returned slip ID", async () => {
  const opened = [];
  const navigated = await navigateToManagerReturnedPayrollSlip(notification(), "finance_officer", async (slipId) => {
    opened.push(slipId);
    return true;
  });

  assert.equal(navigated, true);
  assert.deepEqual(opened, [37]);
});

test("resolved, unrelated, and malformed notifications cannot reopen a payroll", async () => {
  const opened = [];
  const openPayroll = (slipId) => {
    opened.push(slipId);
    return true;
  };

  assert.equal(getPayrollManagerReturnSlipId(notification({ data: { status: "Validated", payroll_slip_id: 37 } })), null);
  assert.equal(getPayrollManagerReturnSlipId(notification({ type: "App\\Notifications\\PayrollAwaitingApproval" })), null);
  assert.equal(await navigateToManagerReturnedPayrollSlip(notification({ data: { status: "Returned for Finance Review", payroll_slip_id: "bad" } }), "finance_officer", openPayroll), false);
  assert.equal(await navigateToManagerReturnedPayrollSlip(notification(), "payroll_personnel", openPayroll), false);
  assert.deepEqual(opened, []);
});
