export type RestockHistoryStatus = "Delivered" | "Declined" | "Cancelled";
export type RestockManagementTab = "pending-approval" | "awaiting-delivery" | "history";

export function getRestockStatusDisplayLabel(status: string): string {
  switch (status) {
    case "Pending":
    case "Pending Review":
      return "Pending Approval";
    case "Approved":
      return "Awaiting Delivery";
    case "Completed":
      return "Delivered";
    case "Rejected":
    case "Returned":
      return "Declined";
    case "Cancelled":
      return "Cancelled";
    default:
      return status;
  }
}

export function isActiveRestockRequestStatus(status: string): boolean {
  return status === "Pending" || status === "Approved";
}

export function getRestockRequestsForManagementTab<T extends { status: string }>(
  requests: readonly T[],
  tab: RestockManagementTab,
): T[] {
  switch (tab) {
    case "pending-approval":
      return requests.filter((request) => request.status === "Pending");
    case "awaiting-delivery":
      return requests.filter((request) => request.status === "Approved");
    case "history":
      return requests.filter((request) => getRestockHistoryStatus(request.status) !== null);
  }
}

export function getRestockHistoryStatus(status: string): RestockHistoryStatus | null {
  switch (status) {
    case "Completed":
      return "Delivered";
    case "Rejected":
    case "Returned":
      return "Declined";
    case "Cancelled":
      return "Cancelled";
    default:
      return null;
  }
}
