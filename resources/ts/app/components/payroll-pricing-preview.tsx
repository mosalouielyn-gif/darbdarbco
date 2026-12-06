import { useEffect, useState } from "react";
import type { PayrollPricingPreview } from "../lib/api";
import { formatPayrollPricingAmount, formatPayrollQuantity } from "../lib/payroll-pricing-display";
import type { PayrollPricingSummaryDisplay } from "../lib/payroll-pricing-summary-display";
import { getSourceCorrectionStatusLabel, type PayrollCorrectionDiscrepancy } from "./payroll-correction-navigation";
import { Button } from "./ui/button";

export interface PayrollPricingPreviewRequest {
  beneficiary_id: number;
  payroll_period: string;
  production_sources: Array<{ source_table: string; id: number }>;
  current_payroll_slip_id?: number;
  previous_balance?: string;
  labor_cost?: string;
  other_deduction_items?: Array<{ type: string; amount: string }>;
}

export interface PayrollPricingPreviewState {
  preview: PayrollPricingPreview | null;
  loading: boolean;
  error: string;
}

type PayrollPricingPreviewLoader = (
  request: PayrollPricingPreviewRequest,
  signal: AbortSignal,
) => Promise<PayrollPricingPreview>;

interface PayrollPricingPreviewStoredState extends PayrollPricingPreviewState {
  requestKey: string;
}

export function usePayrollPricingPreview(
  requestKey: string,
  request: PayrollPricingPreviewRequest | null,
  loadPreview: PayrollPricingPreviewLoader,
): PayrollPricingPreviewState {
  const [storedState, setStoredState] = useState<PayrollPricingPreviewStoredState>({
    requestKey: "",
    preview: null,
    loading: false,
    error: "",
  });

  useEffect(() => {
    if (!request) {
      setStoredState({ requestKey, preview: null, loading: false, error: "" });
      return;
    }

    const abortController = new AbortController();
    let isCurrentRequest = true;
    setStoredState({ requestKey, preview: null, loading: true, error: "" });

    loadPreview(request, abortController.signal)
      .then((preview) => {
        if (isCurrentRequest) {
          setStoredState({ requestKey, preview, loading: false, error: "" });
        }
      })
      .catch((error: unknown) => {
        if (isCurrentRequest && !abortController.signal.aborted) {
          setStoredState({
            requestKey,
            preview: null,
            loading: false,
            error: error instanceof Error ? error.message : "Unable to calculate payroll pricing.",
          });
        }
      });

    return () => {
      isCurrentRequest = false;
      abortController.abort();
    };
  }, [requestKey, request, loadPreview]);

  const stateIsCurrent = storedState.requestKey === requestKey;

  return {
    preview: stateIsCurrent ? storedState.preview : null,
    loading: request !== null && (!stateIsCurrent || storedState.loading),
    error: stateIsCurrent ? storedState.error : "",
  };
}

const categories = [
  ["class_a_big_hands", "Class A — Big Hands"],
  ["class_a_small_hands", "Class A — Small Hands"],
  ["class_a_cps", "Class A — CPs"],
  ["class_b_big_hands", "Class B — Big Hands"],
  ["class_b_small_hands", "Class B — Small Hands"],
  ["class_b_cps", "Class B — CPs"],
  ["special_product", "Special Product"],
] as const;

export function PayrollPricingBreakdown({
  preview,
  loading,
  error,
  productionLoading = false,
  productionError = "",
  hasProductionContext = false,
  hasEligibleSources,
  existingSubmittedPayrollSlipNo,
  compactCorrectionView = false,
  correctionDiscrepancy,
  onRetry,
  onViewExistingPayroll,
}: {
  preview: PayrollPricingPreview | null;
  loading: boolean;
  error: string;
  productionLoading?: boolean;
  productionError?: string;
  hasProductionContext?: boolean;
  hasEligibleSources?: boolean;
  existingSubmittedPayrollSlipNo?: string;
  compactCorrectionView?: boolean;
  correctionDiscrepancy?: PayrollCorrectionDiscrepancy | null;
  onRetry?: () => void;
  onViewExistingPayroll?: () => void;
}) {
  const hasLoadedEligibleSources = hasEligibleSources ?? preview !== null;
  return (
    <div className="space-y-3">
      {existingSubmittedPayrollSlipNo && (
        <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-900">
          <p>
            Payroll {existingSubmittedPayrollSlipNo} has already been submitted for this beneficiary and period. View that slip instead of preparing a duplicate.
          </p>
          {onViewExistingPayroll && (
            <Button type="button" variant="outline" size="sm" onClick={onViewExistingPayroll}>
              View submitted payroll
            </Button>
          )}
        </div>
      )}
      {!existingSubmittedPayrollSlipNo && productionLoading && (
        <p role="status" className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">
          Loading production records...
        </p>
      )}
      {!existingSubmittedPayrollSlipNo && !productionLoading && productionError && (
        <div role="alert" className="flex flex-col gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 sm:flex-row sm:items-center sm:justify-between">
          <span>Could not load production records. {productionError}</span>
          {onRetry && <Button type="button" variant="outline" size="sm" onClick={onRetry}>Retry</Button>}
        </div>
      )}
      {!existingSubmittedPayrollSlipNo && !productionLoading && !productionError && !hasProductionContext && (
        <p role="status" className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">
          Select a beneficiary and payroll period to load production records.
        </p>
      )}
      {!existingSubmittedPayrollSlipNo && !productionLoading && !productionError && hasProductionContext && !hasLoadedEligibleSources && (
        <p role="status" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          No available production records for this beneficiary and payroll period.
        </p>
      )}
      {!existingSubmittedPayrollSlipNo && !productionLoading && !productionError && hasLoadedEligibleSources && loading && (
        <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">
          Resolving saved Manager Box Rates for each production date…
        </p>
      )}
      {!existingSubmittedPayrollSlipNo && !productionLoading && !productionError && hasLoadedEligibleSources && error && (
        <div role="alert" className="flex flex-col gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 sm:flex-row sm:items-center sm:justify-between">
          <span>Pricing unavailable: {error}</span>
          {onRetry && <Button type="button" variant="outline" size="sm" onClick={onRetry}>Retry</Button>}
        </div>
      )}
      {!existingSubmittedPayrollSlipNo && !productionLoading && !productionError && hasLoadedEligibleSources && !loading && !error && !preview && (
        <p role="status" className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">
          Preparing pricing preview…
        </p>
      )}
      {!existingSubmittedPayrollSlipNo && !productionLoading && !productionError && hasLoadedEligibleSources && preview && (
        <>
          <div className="overflow-hidden rounded-md border border-slate-200 divide-y divide-slate-200">
            {preview.sources.map((source) => {
              const shortVersionId = source.applied_rate_version_id.length > 14
                ? `${source.applied_rate_version_id.slice(0, 8)}…${source.applied_rate_version_id.slice(-4)}`
                : source.applied_rate_version_id;
              const sourceCorrection = compactCorrectionView
                ? correctionDiscrepancy?.sourceRecords?.find((record) => (
                  record.sourceTable === source.source_table
                  && Number(record.sourceRecordId) === Number(source.source_record_id)
                ))
                : undefined;
              const sourceCorrectionComplete = sourceCorrection
                ? ["source_updated", "pending_verification", "verified"].includes(sourceCorrection.status)
                : false;

              return (
                <section key={`${source.source_table}:${source.source_record_id}`} className="min-w-0">
                  <header className="flex flex-col gap-1.5 bg-slate-50 px-3 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <div className="min-w-0">
                      {compactCorrectionView && <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Production Reference</p>}
                      <h4 className="break-words text-sm font-semibold text-slate-900">
                        {source.source_reference}
                      </h4>
                      <p className="text-xs text-muted-foreground">
                        Production Date · {source.production_date}
                      </p>
                      {!compactCorrectionView && (
                        <p className="text-xs text-muted-foreground">
                          <span
                            className="payroll-pricing-rate-version ml-2 inline-block max-w-full truncate align-bottom"
                            title={`Rate version ${source.applied_rate_version_id}`}
                            aria-label={`Rate version ${source.applied_rate_version_id}`}
                          >
                            · Rate version {shortVersionId}
                          </span>
                          <span> · Effective {source.rate_effective_date}</span>
                        </p>
                      )}
                    </div>
                    <p className="shrink-0 text-sm font-medium tabular-nums text-slate-800">
                      1 USD = {formatPayrollPricingAmount(source.usd_to_php_rate, "PHP")}
                    </p>
                  </header>
                  {sourceCorrection && (
                    <div
                      aria-label={`Correction details for ${source.source_reference}`}
                      className="space-y-2 border-b border-slate-200 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-slate-600">Source Correction Status</p>
                        <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${sourceCorrection.status === "verified" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
                          {getSourceCorrectionStatusLabel(sourceCorrection.status)}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <div className="min-w-0 rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2.5">
                          <p className="text-xs font-semibold text-amber-900">Finance Officer&apos;s Remarks</p>
                          <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-5 text-amber-950">
                            {correctionDiscrepancy?.reason.trim() || "No Finance Officer remarks were recorded."}
                          </p>
                        </div>
                        <div className={`min-w-0 rounded-md border px-3 py-2.5 ${sourceCorrectionComplete ? "border-emerald-200 bg-emerald-50/70" : "border-slate-200 bg-slate-50"}`}>
                          <p className={`text-xs font-semibold ${sourceCorrectionComplete ? "text-emerald-900" : "text-slate-700"}`}>Production Clerk&apos;s Note</p>
                          <p className={`mt-1 whitespace-pre-wrap break-words text-sm leading-5 ${sourceCorrectionComplete ? "text-emerald-950" : "text-slate-800"}`}>
                            {sourceCorrection.sourceCorrectionReason?.trim() || "No Production Clerk note was recorded."}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}
                  {compactCorrectionView && (
                    <details className="border-b border-slate-200 px-3 py-1.5 text-xs text-muted-foreground">
                      <summary className="w-fit cursor-pointer select-none hover:text-slate-700">Pricing audit details</summary>
                      <p className="mt-1 break-all">
                        Rate version {source.applied_rate_version_id} · Effective {source.rate_effective_date}
                      </p>
                    </details>
                  )}
                  <div className="overflow-x-auto">
                    <table
                      className={`w-full ${compactCorrectionView ? "min-w-[44rem]" : "min-w-[52rem]"} table-fixed border-collapse text-sm`}
                      aria-label={`Pricing breakdown for ${source.source_reference} on ${source.production_date}`}
                    >
                      <thead>
                        <tr className="border-b border-slate-200 text-xs text-slate-600">
                          <th scope="col" className="w-[34%] px-3 py-2 text-left font-medium">Category</th>
                          <th scope="col" className="w-[10%] px-3 py-2 text-right font-medium">Quantity</th>
                          <th scope="col" className="w-[16%] px-3 py-2 text-right font-medium">USD / Box</th>
                          <th scope="col" className="w-[19%] px-3 py-2 text-right font-medium">PHP / Box</th>
                          <th scope="col" className="w-[21%] px-3 py-2 text-right font-medium">PHP Subtotal</th>
                        </tr>
                      </thead>
                      <tbody>
                        {categories.map(([key, label], index) => {
                          const calculation = source.categories[key];
                          const groupEnd = index === 2 || index === 5;

                          return (
                            <tr
                              key={key}
                              className={`border-b ${groupEnd ? "border-b-slate-300" : "border-b-slate-100"} last:border-b-0`}
                            >
                              <th scope="row" className="px-3 py-2 text-left font-medium text-slate-800">
                                {label}
                              </th>
                              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                                {formatPayrollQuantity(calculation.quantity)}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                                {formatPayrollPricingAmount(calculation.usd_price, "USD")}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                                {formatPayrollPricingAmount(calculation.php_unit_rate_exact, "PHP")}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums">
                                {formatPayrollPricingAmount(calculation.php_earnings_exact, "PHP")}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex items-center justify-between gap-4 border-t border-slate-200 px-3 py-2 text-sm">
                    <span className="font-medium text-slate-700">Harvest Gross</span>
                    <span className="whitespace-nowrap text-right font-semibold tabular-nums text-emerald-800">
                      {formatPayrollPricingAmount(source.source_gross_php_exact, "PHP")}
                    </span>
                  </div>
                </section>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

export function PayrollPricingSummary({
  preview,
  summary,
  loading,
  error,
  inputError,
  productionLoading = false,
  productionError = "",
  hasProductionContext = false,
  hasEligibleSources,
  existingSubmittedPayrollSlipNo,
  compactCorrectionView = false,
}: {
  preview: PayrollPricingPreview | null;
  summary: PayrollPricingSummaryDisplay | null;
  loading: boolean;
  error: string;
  inputError: string;
  productionLoading?: boolean;
  productionError?: string;
  hasProductionContext?: boolean;
  hasEligibleSources?: boolean;
  existingSubmittedPayrollSlipNo?: string;
  compactCorrectionView?: boolean;
}) {
  const hasLoadedEligibleSources = hasEligibleSources ?? preview !== null;

  return (
    <section aria-labelledby="payroll-pricing-summary-heading" className="space-y-3 rounded-md border border-slate-200 bg-white p-3 sm:p-4">
      <h4 id="payroll-pricing-summary-heading" className="text-sm font-semibold text-slate-900">
        Consolidated Payroll Summary
      </h4>
      {existingSubmittedPayrollSlipNo ? (
        <p role="status" className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Payroll {existingSubmittedPayrollSlipNo} is already submitted for this beneficiary and period. The summary is unavailable for a duplicate payroll.
        </p>
      ) : productionLoading || loading ? (
        <p role="status" className="mt-3 text-sm text-muted-foreground">
          The summary will appear when current production pricing finishes loading.
        </p>
      ) : productionError || error ? (
        <p role="alert" className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          The payroll summary is unavailable until the production pricing issue above is resolved.
        </p>
      ) : !hasProductionContext ? (
        <p role="status" className="mt-3 text-sm text-muted-foreground">
          Select a beneficiary and payroll period to prepare the summary.
        </p>
      ) : !hasLoadedEligibleSources ? (
        <p role="status" className="mt-3 text-sm text-muted-foreground">
          The payroll summary will appear when eligible production records are available.
        </p>
      ) : inputError ? (
        <p role="alert" className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {inputError}
        </p>
      ) : !preview || !summary ? (
        <p role="status" className="mt-3 text-sm text-muted-foreground">
          The current payroll summary is unavailable.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0 rounded-md bg-slate-50 px-3 py-2.5">
              <p className="text-xs font-medium text-slate-500">Gross Income</p>
              <p className="mt-1 whitespace-nowrap text-lg font-semibold tabular-nums text-slate-900">
                {formatPayrollPricingAmount(summary.grossPhp, "PHP")}
              </p>
            </div>
            <div className="min-w-0 rounded-md bg-rose-50/70 px-3 py-2.5">
              <p className="text-xs font-medium text-rose-700">Total Deductions</p>
              <p className="mt-1 whitespace-nowrap text-lg font-semibold tabular-nums text-rose-700">
                {formatPayrollPricingAmount(summary.totalDeductionsPhp, "PHP")}
              </p>
            </div>
          </div>
          <div className="flex w-full flex-col gap-1 rounded-md bg-emerald-50 px-3 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <span className="font-semibold text-emerald-900">Provisional Net Pay</span>
            <span className="whitespace-nowrap text-2xl font-bold tabular-nums text-emerald-800">
              {formatPayrollPricingAmount(summary.netPhp, "PHP")}
            </span>
          </div>
          {compactCorrectionView ? (
            <div className="text-xs leading-4 text-amber-800">
              Provisional HALF_UP demo calculation only; not official DARBCO settlement policy. Saved payrolls are recalculated and validated by the server.
            </div>
          ) : (
            <div className="space-y-0.5 text-xs leading-4">
              <p className="text-amber-800">
                This uses the proposed HALF_UP demo policy for dummy-data testing; it is not official DARBCO settlement policy.
              </p>
              <p className="text-muted-foreground">The saved payroll is recalculated and validated by the server.</p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
