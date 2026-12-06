import { parseDatabaseTimestamp } from "./date-time.ts";

export function formatProductionRecordCreatedAt(value: string | null): string {
  if (!value) {
    return "N/A";
  }

  const recordedAt = parseDatabaseTimestamp(value);
  if (Number.isNaN(recordedAt.getTime())) {
    return "N/A";
  }

  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Manila",
  }).format(recordedAt).replace(" at ", " · ");
}
