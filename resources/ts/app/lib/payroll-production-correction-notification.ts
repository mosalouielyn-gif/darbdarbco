import type { AppNotification } from "./api";

export function getProductionSourceCorrectionRequestId(notification: AppNotification, role: string): number | null {
  if (
    role !== "production_clerk"
    || !notification.type.endsWith("PayrollProductionCorrectionRequested")
    || notification.data.status !== "awaiting_correction"
  ) {
    return null;
  }

  const requestId = Number(notification.data.correction_request_id);
  return Number.isSafeInteger(requestId) && requestId > 0 ? requestId : null;
}

export function getProductionSourceCorrectionAction(notification: AppNotification, role: string): string | null {
  return getProductionSourceCorrectionRequestId(notification, role) === null
    ? null
    : "Correct Production Record";
}
