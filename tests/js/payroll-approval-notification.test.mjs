import assert from "node:assert/strict";
import test from "node:test";
import {
  getPayrollApprovalNotificationAction,
  getPayrollApprovalSlipId,
  navigateToPayrollApprovalSlip,
} from "../../resources/ts/app/lib/payroll-approval-notification.ts";

const notification = (overrides = {}) => ({
  id: "notice-1",
  type: "App\\Notifications\\PayrollAwaitingApproval",
  data: {
    status: "Pending Manager Approval",
    payroll_slip_id: 37,
  },
  read_at: null,
  created_at: null,
  ...overrides,
});

test("pending payroll approval notifications are actionable only by Manager/Admin", () => {
  assert.equal(getPayrollApprovalSlipId(notification()), 37);
  assert.equal(getPayrollApprovalNotificationAction(notification(), "manager_admin"), "Review Payroll");
  assert.equal(getPayrollApprovalNotificationAction(notification(), "finance_officer"), null);
});

test("Review Payroll navigates to the slip ID carried by the notification", async () => {
  const opened = [];
  const navigated = await navigateToPayrollApprovalSlip(notification(), "manager_admin", async (slipId) => {
    opened.push(slipId);
    return true;
  });

  assert.equal(navigated, true);
  assert.deepEqual(opened, [37]);
});

test("resolved, unrelated, and malformed notifications cannot open approval slips", async () => {
  const opened = [];
  const openPayroll = (slipId) => {
    opened.push(slipId);
    return true;
  };

  assert.equal(getPayrollApprovalSlipId(notification({ data: { status: "Approved", payroll_slip_id: 37 } })), null);
  assert.equal(getPayrollApprovalSlipId(notification({ type: "App\\Notifications\\PayrollSubmittedForValidation" })), null);
  assert.equal(await navigateToPayrollApprovalSlip(notification({ data: { status: "Pending Manager Approval", payroll_slip_id: "invalid" } }), "manager_admin", openPayroll), false);
  assert.equal(await navigateToPayrollApprovalSlip(notification(), "finance_officer", openPayroll), false);
  assert.deepEqual(opened, []);
});
