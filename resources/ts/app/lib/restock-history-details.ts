export type RestockHistoryDetailsStatus = "Delivered" | "Declined" | "Cancelled";

export interface RestockHistoryDetailsRecord {
  id: string;
  materialName: string;
  category: string;
  requestedQuantity: number;
  actualQuantityReceived?: number | null;
  dateRequested: string;
  dateFinalized: string;
  finalStatus: RestockHistoryDetailsStatus;
  reason: string;
  decisionNotes: string;
  managerDecision?: { reason: string };
  deliveryReference: string;
}

export interface RestockHistoryDetailsView {
  requestId: string;
  finalStatus: RestockHistoryDetailsStatus;
  materialName?: string;
  category?: string;
  requestedQuantity?: number;
  quantityReceived?: number;
  dateRequested?: string;
  finalDateLabel?: string;
  finalDate?: string;
  deliveryReference?: string;
  reasonForRestock?: string;
  declineReason?: string;
  cancellationReason?: string;
}

function recordedText(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmedValue = value.trim();
  if (!trimmedValue || ["n/a", "na", "not available", "null", "undefined"].includes(trimmedValue.toLowerCase())) {
    return undefined;
  }

  return trimmedValue;
}

function recordedQuantity(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function recordedDecisionReason(value: unknown): string | undefined {
  const reason = recordedText(value);
  if (!reason || /^delivery confirmed(?:\s*\([^)]*\))?\.?$/i.test(reason)) {
    return undefined;
  }

  return reason;
}

export function getRestockHistoryDetails(record: RestockHistoryDetailsRecord): RestockHistoryDetailsView {
  const details: RestockHistoryDetailsView = {
    requestId: record.id,
    finalStatus: record.finalStatus,
    materialName: recordedText(record.materialName),
    category: recordedText(record.category),
    requestedQuantity: recordedQuantity(record.requestedQuantity),
    quantityReceived: recordedQuantity(record.actualQuantityReceived),
    dateRequested: recordedText(record.dateRequested),
    finalDate: recordedText(record.dateFinalized),
    reasonForRestock: recordedText(record.reason),
  };

  if (details.finalDate) {
    details.finalDateLabel = record.finalStatus === "Delivered"
      ? "Date Delivered"
      : record.finalStatus === "Declined"
        ? "Date Declined"
        : "Date Cancelled";
  }

  if (record.finalStatus === "Delivered") {
    details.deliveryReference = recordedText(record.deliveryReference);
  } else if (record.finalStatus === "Declined") {
    details.declineReason = recordedDecisionReason(record.managerDecision?.reason)
      ?? recordedDecisionReason(record.decisionNotes);
  } else {
    details.cancellationReason = recordedDecisionReason(record.decisionNotes);
  }

  return details;
}
