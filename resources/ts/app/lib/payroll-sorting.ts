import { parseDatabaseTimestamp } from "./date-time.ts";

export type PayrollSortKey = "date-desc" | "date-asc" | "name" | "net-desc" | "net-asc" | "period-desc";

export interface PayrollSortableRow {
  name: string;
  sortDateValue: string | null;
  period: string;
  net: number;
}

interface PayrollPeriodRange {
  start: number;
  end: number;
}

export function sortPayrollRows<T extends PayrollSortableRow>(rows: T[], sortBy: PayrollSortKey): T[] {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((left, right) => comparePayrollRows(left.row, right.row, sortBy) || left.index - right.index)
    .map(({ row }) => row);
}

function comparePayrollRows(left: PayrollSortableRow, right: PayrollSortableRow, sortBy: PayrollSortKey): number {
  if (sortBy === "name") {
    return left.name.localeCompare(right.name, undefined, { sensitivity: "base" });
  }

  if (sortBy === "net-desc") {
    return finiteAmount(right.net) - finiteAmount(left.net);
  }

  if (sortBy === "net-asc") {
    return finiteAmount(left.net) - finiteAmount(right.net);
  }

  if (sortBy === "period-desc") {
    return comparePayrollPeriods(parsePayrollPeriod(left.period), parsePayrollPeriod(right.period));
  }

  return compareOptionalDates(
    parseSavedDate(left.sortDateValue),
    parseSavedDate(right.sortDateValue),
    sortBy === "date-desc" ? "desc" : "asc",
  );
}

function finiteAmount(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function parseSavedDate(value: string | null | undefined): number | null {
  if (!value?.trim()) return null;

  const timestamp = parseDatabaseTimestamp(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
}

function compareOptionalDates(left: number | null, right: number | null, direction: "asc" | "desc"): number {
  if (left === null && right === null) return 0;
  if (left === null) return 1;
  if (right === null) return -1;

  return direction === "desc" ? right - left : left - right;
}

function parsePayrollPeriod(value: string): PayrollPeriodRange | null {
  const match = value.trim().match(/^([A-Za-z]+)\s+(\d{1,2})-(\d{1,2}),\s*(\d{4})$/);
  if (!match) return null;

  const month = monthNumber(match[1]);
  const startDay = Number(match[2]);
  const endDay = Number(match[3]);
  const year = Number(match[4]);
  if (month === null || startDay < 1 || endDay < startDay || endDay > daysInMonth(year, month)) return null;

  return {
    start: Date.UTC(year, month - 1, startDay),
    end: Date.UTC(year, month - 1, endDay),
  };
}

function comparePayrollPeriods(left: PayrollPeriodRange | null, right: PayrollPeriodRange | null): number {
  if (left === null && right === null) return 0;
  if (left === null) return 1;
  if (right === null) return -1;

  return right.end - left.end || right.start - left.start;
}

function monthNumber(value: string): number | null {
  const month = value.toLowerCase();
  const months = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
  const index = months.findIndex((name) => name === month || name.slice(0, 3) === month);

  return index < 0 ? null : index + 1;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
