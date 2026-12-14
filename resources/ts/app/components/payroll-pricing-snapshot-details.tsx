import {
  formatExactPricingAmount,
  PAYROLL_PRICING_CATEGORIES,
  type PayrollPricingSourceSnapshot,
} from "../lib/payroll-pricing-snapshots";
import { formatPayrollPricingAmount, formatPayrollQuantity, hasNonZeroPayrollPricingAmount } from "../lib/payroll-pricing-display";
import { getNetSummaryToneClasses, getNegativeNumericTextClass } from "../lib/numeric-value-display";

export function PayrollPricingSnapshotDetails({
  sources,
  exactGross,
  roundingAdjustment,
  gross,
  deductions,
  net,
  ruleId,
  showSectionHeader = true,
  showSourceDetails = true,
  showSettlementSummary = true,
  showTechnicalSubtitle = true,
  useFriendlyLabels = false,
  showRoundingAdjustmentDetails = false,
  showPricingRuleIdentifier = true,
  showRateVersionIdentifier = true,
  presentation = "default",
}: {
  sources: PayrollPricingSourceSnapshot[];
  exactGross?: string | null;
  roundingAdjustment?: string | null;
  gross?: string | null;
  deductions?: string | null;
  net?: string | null;
  ruleId?: string | null;
  showSectionHeader?: boolean;
  showSourceDetails?: boolean;
  showSettlementSummary?: boolean;
  showTechnicalSubtitle?: boolean;
  useFriendlyLabels?: boolean;
  showRoundingAdjustmentDetails?: boolean;
  showPricingRuleIdentifier?: boolean;
  showRateVersionIdentifier?: boolean;
  presentation?: "default" | "finance";
}) {
  if (sources.length === 0) return null;

  const formatAmount = (value: string | null | undefined, currency: "PHP" | "USD") => {
    const formattedValue = (
      presentation === "finance"
        ? formatPayrollPricingAmount(value, currency)
        : formatExactPricingAmount(value, currency)
    );

    return <span className={getNegativeNumericTextClass(formattedValue)}>{formattedValue}</span>;
  };

  return (
    <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-4" aria-label={useFriendlyLabels ? "Production Breakdown" : "Per-harvest pricing snapshots"}>
      {showSectionHeader && (
        <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">{useFriendlyLabels ? "Production Breakdown" : "Per-harvest USD pricing snapshots"}</h2>
            {showTechnicalSubtitle && <p className="text-xs text-slate-600">Saved rate versions and exact source earnings used for this payroll.</p>}
          </div>
          {showPricingRuleIdentifier && ruleId && presentation !== "finance" && (
            <span className="break-all text-xs text-slate-500">Rule: {ruleId}</span>
          )}
        </div>
      )}

      {showSourceDetails && <div className="space-y-3">
        {sources.map((source, sourceIndex) => (
          <article key={`${source.sourceTable ?? "source"}:${source.sourceRecordId ?? sourceIndex}`} className="overflow-hidden rounded-md border border-slate-200">
            <header className="flex flex-col gap-2 border-b bg-slate-50 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="break-words text-sm font-semibold text-slate-900">
                  {source.sourceReference || `${source.sourceTable ?? "Production source"} #${source.sourceRecordId ?? "—"}`}
                </p>
                <p className="text-xs text-slate-600">Production date: {source.productionDate ?? "Unavailable"}</p>
              </div>
              <div className={`min-w-0 text-xs ${showRateVersionIdentifier ? "sm:text-right" : "text-right"}`}>
                {presentation === "finance" ? (
                  <>
                    <p className="tabular-nums text-slate-600">1 USD = {formatAmount(source.usdToPhpRate, "PHP")}</p>
                    <details className="mt-1 text-slate-500">
                      <summary className="cursor-pointer">Rate version details</summary>
                      <code className="mt-1 block break-all">{source.rateVersionId ?? "Unavailable"}</code>
                    </details>
                  </>
                ) : (
                  <>
                    {showRateVersionIdentifier && <p className="break-all text-slate-700">Rate version: {source.rateVersionId ?? "Unavailable"}</p>}
                    <p className="tabular-nums text-slate-600">Effective {source.rateEffectiveDate ?? "Unavailable"} · 1 USD = {formatAmount(source.usdToPhpRate, "PHP")}</p>
                  </>
                )}
              </div>
            </header>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-sm">
                <thead className="border-b bg-white text-xs text-slate-600">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Category</th>
                    <th className="px-3 py-2 text-right font-medium">Quantity</th>
                    <th className="px-3 py-2 text-right font-medium">{useFriendlyLabels ? "USD / Box" : presentation === "finance" ? "USD/Box" : "USD Price"}</th>
                    <th className="px-3 py-2 text-right font-medium">{useFriendlyLabels ? "PHP / Box" : presentation === "finance" ? "PHP/Box" : "PHP Unit Rate"}</th>
                    <th className="px-3 py-2 text-right font-medium">{useFriendlyLabels ? "Subtotal" : presentation === "finance" ? "PHP Subtotal" : "Exact Earnings"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {PAYROLL_PRICING_CATEGORIES.map(({ key, label }) => {
                    const category = source.categories[key];
                    return (
                      <tr key={key}>
                        <td className="px-3 py-2 text-slate-800">{label}</td>
                        <td className={`px-3 py-2 text-right tabular-nums ${getNegativeNumericTextClass(category.quantity)}`}>{formatPayrollQuantity(category.quantity)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatAmount(category.usdPrice, "USD")}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatAmount(category.phpUnitRate, "PHP")}</td>
                        <td className="px-3 py-2 text-right font-medium tabular-nums">{formatAmount(category.phpEarnings, "PHP")}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t bg-emerald-50/60 font-semibold">
                    <td colSpan={4} className="px-3 py-2">{useFriendlyLabels ? "Gross Income" : presentation === "finance" ? "Source Gross" : "Exact source gross"}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatAmount(source.sourceGrossExact, "PHP")}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </article>
        ))}
      </div>}

      {showRoundingAdjustmentDetails && hasNonZeroPayrollPricingAmount(roundingAdjustment) && (
        <details className="rounded-md border border-slate-200 px-3 py-2 text-xs">
          <summary className="cursor-pointer font-medium text-slate-700">Calculation details</summary>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 text-slate-600">
            <span>Gross rounding adjustment</span>
            <span className="tabular-nums font-medium text-slate-900">{formatAmount(roundingAdjustment, "PHP")}</span>
          </div>
        </details>
      )}

      {showSettlementSummary && (presentation === "finance" ? (
        <div className="grid gap-3 rounded-md border border-emerald-200 bg-emerald-50/50 p-3 sm:grid-cols-2">
          <SnapshotSummary label="Exact consolidated gross" value={exactGross} presentation={presentation} />
          {hasNonZeroPayrollPricingAmount(roundingAdjustment) && (
            <SnapshotSummary label="Gross rounding adjustment" value={roundingAdjustment} presentation={presentation} />
          )}
        </div>
      ) : (
        <div className="grid gap-2 rounded-md border border-emerald-200 bg-emerald-50/50 p-3 sm:grid-cols-2 xl:grid-cols-5">
          <SnapshotSummary label="Exact consolidated gross" value={exactGross} emphasize={false} />
          <SnapshotSummary label="Gross rounding adjustment" value={roundingAdjustment} emphasize={false} />
          <SnapshotSummary label="Saved PHP gross" value={gross} emphasize />
          <SnapshotSummary label="Saved deductions" value={deductions} emphasize={false} />
          <SnapshotSummary label="Saved PHP net" value={net} emphasize netSummary />
        </div>
      ))}
    </section>
  );
}

function SnapshotSummary({ label, value, emphasize = false, presentation = "default", netSummary = false }: { label: string; value?: string | null; emphasize?: boolean; presentation?: "default" | "finance"; netSummary?: boolean }) {
  const formattedValue = presentation === "finance" ? formatPayrollPricingAmount(value ?? null, "PHP") : formatExactPricingAmount(value ?? null, "PHP");
  const netTone = netSummary ? getNetSummaryToneClasses(value) : null;
  const amountClass = netTone
    ? `${emphasize ? "font-semibold" : "font-medium"} ${netTone.text}`
    : emphasize
      ? "font-semibold text-emerald-800"
      : `font-medium text-slate-900 ${getNegativeNumericTextClass(value)}`;

  return (
    <div className="min-w-0">
      <p className={`text-xs ${netTone?.text ?? "text-slate-600"}`}>{label}</p>
      <p className={`break-all tabular-nums ${amountClass}`}>
        {formattedValue}
      </p>
    </div>
  );
}
