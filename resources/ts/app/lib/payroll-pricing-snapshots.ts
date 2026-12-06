import { formatPayrollPricingAmount } from "./payroll-pricing-display";

export const PAYROLL_PRICING_CATEGORIES = [
  { key: "class_a_big_hands", label: "Class A — Big Hands", snapshotKey: "class_a_big_hands" },
  { key: "class_a_small_hands", label: "Class A — Small Hands", snapshotKey: "class_a_small_hands" },
  { key: "class_a_cps", label: "Class A — CPs", snapshotKey: "class_a_cps" },
  { key: "class_b_big_hands", label: "Class B — Big Hands", snapshotKey: "class_b_big_hands" },
  { key: "class_b_small_hands", label: "Class B — Small Hands", snapshotKey: "class_b_small_hands" },
  { key: "class_b_cps", label: "Class B — CPs", snapshotKey: "class_b_cps" },
  { key: "special_product", label: "Special Product", snapshotKey: "special" },
] as const;

export type PayrollPricingCategoryKey = typeof PAYROLL_PRICING_CATEGORIES[number]["key"];

export interface PayrollPricingSnapshotCategory {
  quantity: number;
  usdPrice: string | null;
  phpUnitRate: string | null;
  phpEarnings: string | null;
}

export interface PayrollPricingSourceSnapshot {
  sourceTable: string | null;
  sourceRecordId: number | null;
  sourceReference: string | null;
  productionDate: string | null;
  rateVersionId: string | null;
  rateEffectiveDate: string | null;
  usdToPhpRate: string | null;
  categories: Record<PayrollPricingCategoryKey, PayrollPricingSnapshotCategory>;
  sourceGrossExact: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readExactString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim() !== "") return value;
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return null;
}

function readQuantity(value: unknown): number {
  const quantity = typeof value === "number" ? value : Number(value);
  return Number.isSafeInteger(quantity) && quantity >= 0 ? quantity : 0;
}

export function mapPayrollPricingSources(
  rows: unknown,
  productionSources: unknown = [],
): PayrollPricingSourceSnapshot[] {
  if (!Array.isArray(rows)) return [];
  const references = new Map<string, string>();
  if (Array.isArray(productionSources)) {
    productionSources.filter(isRecord).forEach((source) => {
      const key = `${String(source.source_table ?? "")}:${String(source.id ?? "")}`;
      const reference = readExactString(source.record_no, source.source_reference);
      if (reference) references.set(key, reference);
    });
  }

  return rows.filter(isRecord).map((row) => {
    const pricing = isRecord(row.pricing) ? row.pricing : row;
    const sourceTable = readExactString(row.source_table, pricing.source_table);
    const sourceRecordId = readQuantity(row.source_record_id ?? row.id ?? pricing.source_record_id);
    const identity = `${sourceTable ?? ""}:${sourceRecordId}`;
    const nestedCategories = isRecord(pricing.categories) ? pricing.categories : {};
    const categories = Object.fromEntries(PAYROLL_PRICING_CATEGORIES.map(({ key, snapshotKey }) => {
      const nested = isRecord(nestedCategories[key]) ? nestedCategories[key] as Record<string, unknown> : {};
      const databaseKey = snapshotKey === "special" ? "special" : snapshotKey;
      return [key, {
        quantity: readQuantity(nested.quantity ?? row[`${databaseKey}_quantity`]),
        usdPrice: readExactString(nested.usd_price, pricing[`${databaseKey}_usd_price_snapshot`]),
        phpUnitRate: readExactString(nested.php_unit_rate_exact, pricing[`${databaseKey}_php_unit_rate_snapshot`]),
        phpEarnings: readExactString(nested.php_earnings_exact, pricing[`${databaseKey}_php_earnings`]),
      }];
    })) as Record<PayrollPricingCategoryKey, PayrollPricingSnapshotCategory>;

    return {
      sourceTable,
      sourceRecordId: sourceRecordId > 0 ? sourceRecordId : null,
      sourceReference: readExactString(row.source_reference, row.record_no, pricing.source_reference) ?? references.get(identity) ?? null,
      productionDate: readExactString(row.production_date, row.source_production_date, pricing.production_date)?.slice(0, 10) ?? null,
      rateVersionId: readExactString(pricing.applied_rate_version_id, pricing.rate_version_id, pricing.version_id),
      rateEffectiveDate: readExactString(pricing.rate_effective_date, pricing.effective_date)?.slice(0, 10) ?? null,
      usdToPhpRate: readExactString(pricing.usd_to_php_rate, pricing.usd_to_php_rate_snapshot),
      categories,
      sourceGrossExact: readExactString(pricing.source_gross_php_exact, pricing.source_gross_php),
    };
  });
}

export function formatExactPricingAmount(value: string | null, currency: "PHP" | "USD"): string {
  return formatPayrollPricingAmount(value, currency);
}
