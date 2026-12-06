import type { AppNotification } from "./api";

export function getReturnedPayrollSlipId(notification: AppNotification): number | null {
  const returnedPayroll = notification.type.endsWith("PayrollReturnedForCorrection")
    && notification.data.status === "Returned for Correction";
  const correctedSource = notification.type.endsWith("PayrollProductionSourceCorrected")
    && notification.data.status === "Returned for Correction";
  if (!returnedPayroll && !correctedSource) {
    return null;
  }

  const payrollSlipId = Number(notification.data.payroll_slip_id);
  return Number.isSafeInteger(payrollSlipId) && payrollSlipId > 0 ? payrollSlipId : null;
}

export function getReturnedPayrollNotificationAction(notification: AppNotification, role: string): string | null {
  return role === "payroll_personnel" && getReturnedPayrollSlipId(notification) !== null
    ? "Review Corrections"
    : null;
}

export async function navigateToReturnedPayrollSlip(
  notification: AppNotification,
  openPayroll: (payrollSlipId: number) => boolean | Promise<boolean>,
): Promise<boolean> {
  const payrollSlipId = getReturnedPayrollSlipId(notification);
  return payrollSlipId === null ? false : openPayroll(payrollSlipId);
}
