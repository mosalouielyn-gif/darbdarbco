import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { formatSystemDate } from "../lib/date-time";
import {
  formatFinanceProductionSourceIdentity,
  type FinanceProductionSourceDetail,
} from "../lib/finance-production-details";
import { Badge } from "./ui/badge";
import { formatPayrollQuantity } from "../lib/payroll-pricing-display";
import { getNegativeNumericTextClass } from "../lib/numeric-value-display";

interface FinanceProductionRecordsSectionProps {
  sourceRecords: FinanceProductionSourceDetail[];
  classATotal: number;
  classBTotal: number;
  specialProductTotal: number;
  totalProduction: number | null;
  productionCheckLabel: string;
  productionCheckClass: string;
  reconciliationStatus: "matched" | "mismatch";
  reconciliationMessage: string;
  hasLinkedProductionReference: boolean;
}

const comparisonRows = [
  { label: "Big Hands", classAKey: "class_a_big_hands", classBKey: "class_b_big_hands" },
  { label: "Small Hands", classAKey: "class_a_small_hands", classBKey: "class_b_small_hands" },
  { label: "CPs", classAKey: "class_a_cps", classBKey: "class_b_cps" },
] as const;

function formatQuantity(value: number | null): ReactNode {
  const formattedValue = formatPayrollQuantity(value);

  return <span className={getNegativeNumericTextClass(formattedValue)}>{formattedValue}</span>;
}

function getSourceProductionTotal(source: FinanceProductionSourceDetail): number | null {
  if (source.classA === null || source.classB === null || source.special === null) {
    return null;
  }

  return source.classA + source.classB + source.special;
}

export function FinanceProductionRecordsSection({
  sourceRecords,
  classATotal,
  classBTotal,
  specialProductTotal,
  totalProduction,
  productionCheckLabel,
  productionCheckClass,
  reconciliationStatus,
  reconciliationMessage,
  hasLinkedProductionReference,
}: FinanceProductionRecordsSectionProps) {
  return (
    <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-3 sm:p-4" aria-label="B. Production Records">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-slate-900">Production Records</h2>
        {productionCheckLabel !== "System Check: Passed" && (
          <Badge className={`shrink-0 ${productionCheckClass}`}>{productionCheckLabel}</Badge>
        )}
      </div>

      {reconciliationStatus !== "matched" && (
        <div className="rounded-md border border-red-100 bg-red-50/50 px-3 py-2 text-sm text-red-900" role="status">
          {reconciliationMessage}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 xl:grid-cols-4" aria-label="Consolidated production totals">
        <SummaryCard label="Class A Total" value={classATotal} />
        <SummaryCard label="Class B Total" value={classBTotal} />
        <SummaryCard label="Special Product Total" value={specialProductTotal} />
        <SummaryCard label="Total Production" value={totalProduction} prominent />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <h3 className="text-sm font-semibold text-slate-900">Included Production Records</h3>
        <span className="text-xs text-slate-500">
          {sourceRecords.length} {sourceRecords.length === 1 ? "record" : "records"}
        </span>
      </div>

      {sourceRecords.length > 0 ? (
        <>
          <div className="space-y-2">
            {sourceRecords.map((source, index) => {
              const sourceCheckLabel = source.matched === true
                ? "Matched"
                : source.matched === false
                  ? "Not Matched"
                  : "Check unavailable";
              const sourceCheckClass = source.matched === true
                ? "bg-emerald-100 text-emerald-800"
                : source.matched === false
                  ? "bg-red-100 text-red-800"
                  : "bg-amber-100 text-amber-800";
              const sourceTotal = getSourceProductionTotal(source);

              return (
                <details
                  key={`${source.sourceTable ?? "source"}-${source.id ?? "unknown"}-${index}`}
                  className="group rounded-md border border-slate-200 bg-white"
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-md px-3 py-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500">
                    <span className="min-w-0">
                      <span className="block break-words text-sm font-medium text-slate-900">
                        {formatFinanceProductionSourceIdentity(source)}
                      </span>
                      <span className="block text-xs text-slate-500">
                        {source.productionDate ? formatSystemDate(source.productionDate) : "Production date unavailable"}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      {source.matched !== true && <Badge className={sourceCheckClass}>{sourceCheckLabel}</Badge>}
                      <ChevronDown aria-hidden="true" className="h-4 w-4 text-slate-500 transition-transform group-open:rotate-180" />
                    </span>
                  </summary>

                  <div className="space-y-2 border-t border-slate-100 px-3 py-3">
                    <div className="w-full">
                      <table className="w-full table-fixed border-collapse text-sm" aria-label={`Quantities for ${formatFinanceProductionSourceIdentity(source)}`}>
                        <thead>
                          <tr className="border-b border-slate-200 text-xs text-slate-500">
                            <th scope="col" className="w-[46%] px-1 py-1.5 text-left font-medium sm:px-2">Classification</th>
                            <th scope="col" className="w-[27%] px-1 py-1.5 text-right font-medium sm:px-2">Class A</th>
                            <th scope="col" className="w-[27%] px-1 py-1.5 text-right font-medium sm:px-2">Class B</th>
                          </tr>
                        </thead>
                        <tbody>
                          {comparisonRows.map((row) => (
                            <tr key={row.label} className="border-b border-slate-100 last:border-b-0">
                              <th scope="row" className="px-1 py-1.5 text-left font-medium text-slate-700 sm:px-2">{row.label}</th>
                              <td className="px-1 py-1.5 text-right tabular-nums text-slate-900 sm:px-2">{formatQuantity(source.categories[row.classAKey])}</td>
                              <td className="px-1 py-1.5 text-right tabular-nums text-slate-900 sm:px-2">{formatQuantity(source.categories[row.classBKey])}</td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="border-t border-slate-200 font-semibold">
                            <th scope="row" className="px-1 py-1.5 text-left text-slate-900 sm:px-2">Subtotal</th>
                            <td className="px-1 py-1.5 text-right tabular-nums text-slate-900 sm:px-2">{formatQuantity(source.classA)}</td>
                            <td className="px-1 py-1.5 text-right tabular-nums text-slate-900 sm:px-2">{formatQuantity(source.classB)}</td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>

                    <div className="grid gap-2 sm:grid-cols-2">
                      <div className="flex items-center justify-between gap-3 rounded-md bg-slate-50 px-3 py-2 text-sm">
                        <span className="text-slate-600">Special Product</span>
                        <span className="tabular-nums text-right font-medium text-slate-900">{formatQuantity(source.special)}</span>
                      </div>
                      <div className="flex items-center justify-between gap-3 rounded-md bg-slate-50 px-3 py-2 text-sm">
                        <span className="text-slate-600">Total Production</span>
                        <span className="tabular-nums text-right font-semibold text-slate-900">{formatQuantity(sourceTotal)}</span>
                      </div>
                    </div>

                    {source.errors.length > 0 && (
                      <ul className="space-y-1 rounded-md border border-red-100 bg-red-50/50 px-3 py-2 text-sm text-red-900">
                        {source.errors.map((error, errorIndex) => <li key={`${error}-${errorIndex}`}>{error}</li>)}
                      </ul>
                    )}
                    {source.matched === false && source.errors.length === 0 && (
                      <p className="rounded-md border border-red-100 bg-red-50/50 px-3 py-2 text-sm text-red-900">
                        This production source did not pass reconciliation.
                      </p>
                    )}
                  </div>
                </details>
              );
            })}
          </div>

        </>
      ) : (
        <p className="rounded-md border border-amber-200 bg-amber-50/50 p-3 text-sm text-amber-900">
          {hasLinkedProductionReference
            ? "Linked production references are saved, but individual source details are unavailable."
            : "No linked Production Clerk records are available, so production quantities cannot be verified."}
        </p>
      )}
    </section>
  );
}

function SummaryCard({ label, value, prominent = false }: { label: string; value: number | null; prominent?: boolean }) {
  return (
    <div className={`min-w-0 rounded-md border px-3 py-2.5 ${prominent ? "border-emerald-200 bg-emerald-50/60" : "border-slate-200 bg-white"}`}>
      <p className={`text-xs ${prominent ? "font-medium text-emerald-800" : "text-slate-500"}`}>{label}</p>
      <p className={`mt-1 tabular-nums ${prominent ? "text-lg font-semibold text-emerald-800" : "text-base font-semibold text-slate-900"}`}>
        {formatQuantity(value)}
      </p>
    </div>
  );
}
