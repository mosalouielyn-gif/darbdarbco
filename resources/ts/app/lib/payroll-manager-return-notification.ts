import type { AppNotification } from "./api";

export function getPayrollManagerReturnSlipId(notification: AppNotification): number | null {
  if (
    !notification.type.endsWith("PayrollReturnedByManager")
    || notification.data.status !== "Returned for Finance Review"
  ) {
    return null;
  }

  const payrollSlipId = Number(notification.data.payroll_slip_id);
  return Number.isSafeInteger(payrollSlipId) && payrollSlipId > 0 ? payrollSlipId : null;
}

export function getPayrollManagerReturnNotificationAction(notification: AppNotification, role: string): string | null {
  return role === "finance_officer" && getPayrollManagerReturnSlipId(notification) !== null
    ? "Review Payroll"
    : null;
}

export async function navigateToManagerReturnedPayrollSlip(
  notification: AppNotification,
  role: string,
  openPayroll: (payrollSlipId: number) => boolean | Promise<boolean>,
): Promise<boolean> {
  const payrollSlipId = role === "finance_officer" ? getPayrollManagerReturnSlipId(notification) : null;
  return payrollSlipId === null ? false : openPayroll(payrollSlipId);
}
