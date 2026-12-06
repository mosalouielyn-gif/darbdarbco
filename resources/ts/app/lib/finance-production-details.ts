type ProductionReconciliationStatus = "matched" | "mismatch";

export const FINANCE_PRODUCTION_CATEGORIES = [
  { key: "class_a_big_hands", group: "Class A", label: "Big Hands" },
  { key: "class_a_small_hands", group: "Class A", label: "Small Hands" },
  { key: "class_a_cps", group: "Class A", label: "CPs" },
  { key: "class_b_big_hands", group: "Class B", label: "Big Hands" },
  { key: "class_b_small_hands", group: "Class B", label: "Small Hands" },
  { key: "class_b_cps", group: "Class B", label: "CPs" },
] as const;

export type FinanceProductionCategoryKey = typeof FINANCE_PRODUCTION_CATEGORIES[number]["key"];

export interface FinanceProductionSourceDetail {
  sourceTable: string | null;
  id: number | null;
  recordNo: string | null;
  beneficiaryId: number | null;
  productionDate: string | null;
  classA: number | null;
  classB: number | null;
  categories: Record<FinanceProductionCategoryKey, number | null>;
  special: number | null;
  matched: boolean | null;
  errors: string[];
  pricing: PayrollPricingSourceSnapshot | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function readPositiveInteger(value: unknown): number | null {
  const number = readNumber(value);
  return number !== null && Number.isInteger(number) && number > 0 ? number : null;
}

function readOptionalText(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") {
    return null;
  }

  const text = String(value).trim();
  return text || null;
}

export function mapFinanceProductionSourceDetails(sourceRecords: unknown): FinanceProductionSourceDetail[] {
  if (!Array.isArray(sourceRecords)) {
    return [];
  }

  return sourceRecords.filter(isRecord).map((source) => ({
    sourceTable: readOptionalText(source.source_table),
    id: readPositiveInteger(source.id),
    recordNo: readOptionalText(source.record_no),
    beneficiaryId: readPositiveInteger(source.beneficiary_id),
    productionDate: readOptionalText(source.production_date)?.slice(0, 10) ?? null,
    classA: readNumber(source.class_a_boxes),
    classB: readNumber(source.class_b_boxes),
    categories: Object.fromEntries(FINANCE_PRODUCTION_CATEGORIES.map(({ key }) => [key, readNumber(source[key])])) as Record<FinanceProductionCategoryKey, number | null>,
    special: readNumber(source.special_boxes),
    matched: typeof source.matched === "boolean" ? source.matched : null,
    errors: Array.isArray(source.errors)
      ? source.errors.filter((error): error is string => typeof error === "string" && error.trim() !== "").map((error) => error.trim())
      : [],
    pricing: mapPayrollPricingSources([source])[0] ?? null,
  }));
}

export function formatFinanceProductionSourceIdentity(source: FinanceProductionSourceDetail): string {
  const sourceType = source.sourceTable === "production_records"
    ? "Harvest Record"
    : source.sourceTable === "production_box_records"
      ? "Production Boxes Record"
      : source.sourceTable
        ? `Production Source (${source.sourceTable})`
        : "Production Source";
  const recordReference = source.recordNo ? ` ${source.recordNo}` : "";
  const sourceId = source.id === null ? "" : ` · ID ${source.id}`;

  if (!recordReference && !sourceId) {
    return `${sourceType} reference unavailable`;
  }

  return `${sourceType}${recordReference}${sourceId}`;
}

export function getFinanceProductionTotal(sourceRecords: FinanceProductionSourceDetail[]): number | null {
  if (sourceRecords.length === 0 || sourceRecords.some((source) =>
    source.matched !== true || source.classA === null || source.classB === null || source.special === null,
  )) {
    return null;
  }

  return sourceRecords.reduce((total, source) => total + source.classA! + source.classB! + source.special!, 0);
}

export function getFinanceProductionCheckLabel(
  reconciliationStatus: ProductionReconciliationStatus,
  hasLinkedProductionRecords: boolean,
): "System Check: Passed" | "System Check: Mismatch" | "System Check: Unavailable" {
  if (!hasLinkedProductionRecords) {
    return "System Check: Unavailable";
  }

  return reconciliationStatus === "matched" ? "System Check: Passed" : "System Check: Mismatch";
}
import { mapPayrollPricingSources, type PayrollPricingSourceSnapshot } from "./payroll-pricing-snapshots";

