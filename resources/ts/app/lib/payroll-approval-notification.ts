import type { AppNotification } from "./api";

export function getPayrollApprovalSlipId(notification: AppNotification): number | null {
  if (
    !notification.type.endsWith("PayrollAwaitingApproval")
    || notification.data.status !== "Pending Manager Approval"
  ) {
    return null;
  }

  const payrollSlipId = Number(notification.data.payroll_slip_id);
  return Number.isSafeInteger(payrollSlipId) && payrollSlipId > 0 ? payrollSlipId : null;
}

export function getPayrollApprovalNotificationAction(notification: AppNotification, role: string): string | null {
  return role === "manager_admin" && getPayrollApprovalSlipId(notification) !== null
    ? "Review Payroll"
    : null;
}

export async function navigateToPayrollApprovalSlip(
  notification: AppNotification,
  role: string,
  openPayroll: (payrollSlipId: number) => boolean | Promise<boolean>,
): Promise<boolean> {
  const payrollSlipId = role === "manager_admin" ? getPayrollApprovalSlipId(notification) : null;
  return payrollSlipId === null ? false : openPayroll(payrollSlipId);
}
