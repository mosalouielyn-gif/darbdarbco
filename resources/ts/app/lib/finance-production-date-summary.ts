export interface FinanceProductionDateSummary {
  label: "Harvest Date" | "Production Date Range";
  startDate: string;
  endDate: string | null;
}

export function getFinanceProductionDateSummary(
  sourceDates: readonly (string | null)[],
  fallbackDate: string,
): FinanceProductionDateSummary {
  const dates = [...new Set(sourceDates
    .map((date) => date?.trim() ?? "")
    .filter((date) => date !== ""))].sort();

  if (dates.length > 1) {
    return {
      label: "Production Date Range",
      startDate: dates[0],
      endDate: dates[dates.length - 1],
    };
  }

  return {
    label: "Harvest Date",
    startDate: dates[0] ?? fallbackDate,
    endDate: null,
  };
}
