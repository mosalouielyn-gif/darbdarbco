import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Component } from "react";
import type { ErrorInfo, FormEvent, MouseEvent, ReactNode } from "react";
import { AlertCircle, CircleDollarSign, Eye, History, Loader2, Pencil, RefreshCw, Save } from "lucide-react";
import { Button } from "../ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Textarea } from "../ui/textarea";
import {
  correctPayrollBoxRateVersion,
  createPayrollBoxRateVersion,
  fetchPayrollBoxRateVersion,
  fetchPayrollBoxRateVersions,
  PayrollBoxRateApiError,
  type CorrectPayrollBoxRateVersionInput,
  type CreatePayrollBoxRateVersionInput,
  type PayrollBoxRateVersion,
} from "../../lib/api";
import { formatDatabaseDateTime, formatSystemDate } from "../../lib/date-time";
import { getManilaDateOnly } from "../../lib/manila-date";
import { formatPayrollDecimalInput, formatPayrollPricingAmount } from "../../lib/payroll-pricing-display";
import {
  isPositiveDecimalWithinPrecision,
  multiplyDecimalStrings,
} from "../../lib/box-rate-decimal";

const PRICE_FIELDS = [
  { key: "class_a_big_hands_usd_price", label: "Class A — Big Hands" },
  { key: "class_a_small_hands_usd_price", label: "Class A — Small Hands" },
  { key: "class_a_cps_usd_price", label: "Class A — CPs" },
  { key: "class_b_big_hands_usd_price", label: "Class B — Big Hands" },
  { key: "class_b_small_hands_usd_price", label: "Class B — Small Hands" },
  { key: "class_b_cps_usd_price", label: "Class B — CPs" },
  { key: "special_usd_price", label: "Special Product" },
] as const;

const PRICE_GROUPS = [
  { id: "class-a-rates", title: "Class A Rates", fields: PRICE_FIELDS.slice(0, 3) },
  { id: "class-b-rates", title: "Class B Rates", fields: PRICE_FIELDS.slice(3, 6) },
] as const;
const SPECIAL_PRICE_FIELD = PRICE_FIELDS[6];

type PriceField = (typeof PRICE_FIELDS)[number]["key"];
type PriceFieldDefinition = (typeof PRICE_FIELDS)[number];
type RateForm = Record<PriceField | "usd_to_php_rate" | "effective_date" | "change_reason", string>;
type FieldErrors = Record<string, string[]>;

interface BoxRateErrorBoundaryProps {
  children: ReactNode;
}

interface BoxRateErrorBoundaryState {
  error: Error | null;
}

const EMPTY_FORM: RateForm = {
  usd_to_php_rate: "",
  class_a_big_hands_usd_price: "",
  class_a_small_hands_usd_price: "",
  class_a_cps_usd_price: "",
  class_b_big_hands_usd_price: "",
  class_b_small_hands_usd_price: "",
  class_b_cps_usd_price: "",
  special_usd_price: "",
  effective_date: "",
  change_reason: "",
};

function createEmptyForm(effectiveDate: string): RateForm {
  return { ...EMPTY_FORM, effective_date: effectiveDate };
}

export class BoxRateErrorBoundary extends Component<BoxRateErrorBoundaryProps, BoxRateErrorBoundaryState> {
  state: BoxRateErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoxRateErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("Box Rates panel render failed.", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div role="alert" className="flex items-start justify-between gap-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <div>
            <div className="font-semibold">Box Rates could not be displayed.</div>
            <p className="mt-1">The rest of Manager/Admin remains available. Retry this section or choose another tab.</p>
          </div>
          <Button type="button" variant="outline" onClick={() => this.setState({ error: null })}>Retry</Button>
        </div>
      );
    }

    return this.props.children;
  }
}

function isValidDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const parsedDate = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === value;
}

function getHistoryErrorMessage(error: unknown): string {
  if (error instanceof PayrollBoxRateApiError) {
    if (error.status === 401) {
      return "Your Manager/Admin session is no longer valid. Sign in again to view box rate history.";
    }
    if (error.status === 403) {
      return "Your account is not authorized to view box rate history.";
    }
    if (error.status === 404 || error.status >= 500) {
      return "Box rate history is unavailable in this environment. The version table may not be deployed; saved versions are not assumed to be empty.";
    }
  }

  return error instanceof Error ? error.message : "Unable to load box rate history.";
}

function getRateVersionStatus(version: PayrollBoxRateVersion, currentVersionId: string | null): { label: string; className: string } {
  if (version.correction_state === "superseded") {
    return { label: "Replaced", className: "bg-amber-100 text-amber-800" };
  }

  if (version.correction_state === "unresolved") {
    return { label: "Needs resolution", className: "bg-amber-50 text-amber-800" };
  }

  if (version.correction_state === "unavailable") {
    return { label: "Correction unavailable", className: "bg-slate-100 text-slate-600" };
  }

  return version.version_id === currentVersionId
    ? { label: "Current Rate", className: "bg-emerald-100 text-emerald-800" }
    : { label: "Previous Rate", className: "bg-slate-100 text-slate-700" };
}

function getSaveErrorMessage(error: unknown): string {
  if (error instanceof PayrollBoxRateApiError) {
    if (error.status === 401) {
      return "Your Manager/Admin session is no longer valid. Sign in again before saving.";
    }
    if (error.status === 403) {
      return "Your account is not authorized to create box rate versions.";
    }
    if (error.status >= 500 || error.status === 201) {
      return "The server did not return a reliable save confirmation. Check Box Rate History before trying again.";
    }
    return error.message;
  }

  return error instanceof Error
    ? error.message
    : "The server did not confirm the new rate version. Check Box Rate History before trying again.";
}

function buildPayload(form: RateForm): CreatePayrollBoxRateVersionInput {
  const payload: CreatePayrollBoxRateVersionInput = {
    usd_to_php_rate: form.usd_to_php_rate,
    effective_date: form.effective_date,
  };

  for (const field of PRICE_FIELDS) {
    payload[field.key] = form[field.key];
  }

  if (form.change_reason.trim()) {
    payload.change_reason = form.change_reason.trim();
  }

  return payload;
}

function buildCorrectionPayload(form: RateForm): CorrectPayrollBoxRateVersionInput {
  const payload: CorrectPayrollBoxRateVersionInput = {
    usd_to_php_rate: form.usd_to_php_rate,
    change_reason: form.change_reason.trim(),
  };

  for (const field of PRICE_FIELDS) {
    payload[field.key] = form[field.key];
  }

  return payload;
}

interface PriceRateRowProps {
  field: PriceFieldDefinition;
  label: string;
  form: RateForm;
  errors: string[];
  onChange: (field: PriceField, value: string) => void;
  idPrefix?: string;
}

function PriceRateRow({ field, label, form, errors, onChange, idPrefix = "box-rate" }: PriceRateRowProps) {
  const preview = isPositiveDecimalWithinPrecision(form.usd_to_php_rate, 10, 8)
    && isPositiveDecimalWithinPrecision(form[field.key], 12, 6)
    ? multiplyDecimalStrings(form[field.key], form.usd_to_php_rate)
    : null;
  const inputId = `${idPrefix}-${field.key}`;
  const errorId = `${inputId}-error`;

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(4.5rem,0.9fr)_minmax(4.5rem,0.9fr)] items-center gap-x-2 gap-y-1 px-1 py-2.5">
      <Label htmlFor={inputId} className="min-w-0 break-words text-sm font-medium text-slate-700">
        {label}
      </Label>
      <div className="relative min-w-0">
        <span className="pointer-events-none absolute inset-y-0 left-2 flex items-center text-sm text-slate-500">$</span>
        <Input
          id={inputId}
          aria-label={`${field.label} USD price`}
          aria-invalid={errors.length > 0}
          aria-describedby={errors.length > 0 ? `box-rate-prices-guidance ${errorId}` : "box-rate-prices-guidance"}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          className="h-9 min-w-0 pl-6 text-sm tabular-nums"
          value={form[field.key]}
          onChange={(event) => onChange(field.key, event.target.value)}
        />
      </div>
      <div className="min-w-0 break-all text-right text-sm font-semibold tabular-nums text-slate-800">
        {preview === null ? <span className="font-normal text-slate-400">—</span> : formatPayrollPricingAmount(preview, "PHP")}
      </div>
      {errors.length > 0 && (
        <p id={errorId} className="col-span-3 text-xs text-red-700">
          {errors.join(" ")}
        </p>
      )}
    </div>
  );
}

export function BoxRateManagement() {
  const [manilaToday, setManilaToday] = useState(() => getManilaDateOnly());
  const [form, setForm] = useState<RateForm>(() => createEmptyForm(getManilaDateOnly()));
  const [versions, setVersions] = useState<PayrollBoxRateVersion[]>([]);
  const [correctionWorkflowReady, setCorrectionWorkflowReady] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [showValidation, setShowValidation] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [selectedVersion, setSelectedVersion] = useState<PayrollBoxRateVersion | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [correctionTarget, setCorrectionTarget] = useState<PayrollBoxRateVersion | null>(null);
  const [correctionForm, setCorrectionForm] = useState<RateForm>(() => createEmptyForm(getManilaDateOnly()));
  const [correctionFieldErrors, setCorrectionFieldErrors] = useState<FieldErrors>({});
  const [showCorrectionValidation, setShowCorrectionValidation] = useState(false);
  const [correctionMessage, setCorrectionMessage] = useState<string | null>(null);
  const [isCorrectionConfirmOpen, setIsCorrectionConfirmOpen] = useState(false);
  const [isCorrecting, setIsCorrecting] = useState(false);
  const saveInProgressRef = useRef(false);
  const correctionInProgressRef = useRef(false);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setManilaToday(getManilaDateOnly());
    }, 30_000);

    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setForm((current) => ({ ...current, effective_date: manilaToday }));
    setCorrectionForm((current) => correctionTarget === null
      ? { ...current, effective_date: manilaToday }
      : current);
  }, [correctionTarget, manilaToday]);

  const localValidationErrors = useMemo(() => {
    const errors: Record<string, string> = {};

    if (!isPositiveDecimalWithinPrecision(form.usd_to_php_rate, 10, 8)) {
      errors.usd_to_php_rate = "Enter a positive rate with up to 10 whole digits and 8 decimal places.";
    }

    for (const field of PRICE_FIELDS) {
      if (!isPositiveDecimalWithinPrecision(form[field.key], 12, 6)) {
        errors[field.key] = "Enter a positive price with up to 12 whole digits and 6 decimal places.";
      }
    }

    if (!isValidDateOnly(form.effective_date) || form.effective_date !== manilaToday) {
      errors.effective_date = "New Box Rate Versions must use today's date in Asia/Manila.";
    }

    if (form.change_reason.length > 1000) {
      errors.change_reason = "The reason may not exceed 1000 characters.";
    }

    return errors;
  }, [form, manilaToday]);

  const correctionValidationErrors = useMemo(() => {
    const errors: Record<string, string> = {};

    if (!isPositiveDecimalWithinPrecision(correctionForm.usd_to_php_rate, 10, 8)) {
      errors.usd_to_php_rate = "Enter a positive rate with up to 10 whole digits and 8 decimal places.";
    }

    for (const field of PRICE_FIELDS) {
      if (!isPositiveDecimalWithinPrecision(correctionForm[field.key], 12, 6)) {
        errors[field.key] = "Enter a positive price with up to 12 whole digits and 6 decimal places.";
      }
    }

    if (!correctionForm.change_reason.trim()) {
      errors.change_reason = "Enter a reason for correcting this rate version.";
    } else if (correctionForm.change_reason.length > 1000) {
      errors.change_reason = "The reason may not exceed 1000 characters.";
    }

    return errors;
  }, [correctionForm]);

  const refreshHistory = useCallback(async (signal?: AbortSignal) => {
    setHistoryLoading(true);
    setHistoryError(null);

    try {
      const history = await fetchPayrollBoxRateVersions(signal);
      if (!signal?.aborted) {
        setVersions(history.versions);
        setCorrectionWorkflowReady(history.correction_workflow_ready);
      }
    } catch (error) {
      if (!signal?.aborted) {
        setCorrectionWorkflowReady(false);
        setHistoryError(getHistoryErrorMessage(error));
      }
    } finally {
      if (!signal?.aborted) {
        setHistoryLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void refreshHistory(controller.signal);
    return () => controller.abort();
  }, [refreshHistory]);

  useEffect(() => {
    if (!selectedVersionId) {
      return;
    }

    const controller = new AbortController();
    setDetailsLoading(true);
    setDetailsError(null);
    setSelectedVersion(null);

    void fetchPayrollBoxRateVersion(selectedVersionId, controller.signal)
      .then((version) => {
        if (!controller.signal.aborted) {
          setSelectedVersion(version);
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setDetailsError(getHistoryErrorMessage(error));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setDetailsLoading(false);
        }
      });

    return () => controller.abort();
  }, [selectedVersionId]);

  const updateFormField = (field: keyof RateForm, value: string) => {
    setForm((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => {
      if (!(field in current)) {
        return current;
      }

      const updated = { ...current };
      delete updated[field];
      return updated;
    });
    setSaveMessage(null);
  };

  const updateCorrectionField = (field: keyof RateForm, value: string) => {
    setCorrectionForm((current) => ({ ...current, [field]: value }));
    setCorrectionFieldErrors((current) => {
      if (!(field in current)) {
        return current;
      }

      const updated = { ...current };
      delete updated[field];
      return updated;
    });
    setCorrectionMessage(null);
  };

  const openConfirmation = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setShowValidation(true);
    setFieldErrors({});
    setSaveMessage(null);

    if (Object.keys(localValidationErrors).length > 0) {
      return;
    }

    setIsConfirmOpen(true);
  };

  const saveVersion = async (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    if (saveInProgressRef.current) {
      return;
    }

    saveInProgressRef.current = true;
    setIsSaving(true);
    setFieldErrors({});
    setSaveMessage(null);

    try {
      await createPayrollBoxRateVersion(buildPayload(form));
      setIsConfirmOpen(false);
      setForm(createEmptyForm(manilaToday));
      setShowValidation(false);
      setSaveMessage({ type: "success", text: "The new box rate version was saved." });
      await refreshHistory();
    } catch (error) {
      setIsConfirmOpen(false);
      if (error instanceof PayrollBoxRateApiError && Object.keys(error.validationErrors).length > 0) {
        setFieldErrors(error.validationErrors);
      }
      setSaveMessage({ type: "error", text: getSaveErrorMessage(error) });
    } finally {
      saveInProgressRef.current = false;
      setIsSaving(false);
    }
  };

  const closeDetails = (open: boolean) => {
    if (!open) {
      setSelectedVersionId(null);
      setSelectedVersion(null);
      setDetailsError(null);
    }
  };

  const openCorrection = (version: PayrollBoxRateVersion) => {
    if (!correctionWorkflowReady || !version.can_correct) {
      return;
    }

    setCorrectionTarget(version);
    setCorrectionForm({
      usd_to_php_rate: formatPayrollDecimalInput(version.usd_to_php_rate),
      class_a_big_hands_usd_price: formatPayrollDecimalInput(version.class_a_big_hands_usd_price),
      class_a_small_hands_usd_price: formatPayrollDecimalInput(version.class_a_small_hands_usd_price),
      class_a_cps_usd_price: formatPayrollDecimalInput(version.class_a_cps_usd_price),
      class_b_big_hands_usd_price: formatPayrollDecimalInput(version.class_b_big_hands_usd_price),
      class_b_small_hands_usd_price: formatPayrollDecimalInput(version.class_b_small_hands_usd_price),
      class_b_cps_usd_price: formatPayrollDecimalInput(version.class_b_cps_usd_price),
      special_usd_price: formatPayrollDecimalInput(version.special_usd_price),
      effective_date: version.effective_date,
      change_reason: "",
    });
    setCorrectionFieldErrors({});
    setShowCorrectionValidation(false);
    setCorrectionMessage(null);
  };

  const openCorrectionConfirmation = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setShowCorrectionValidation(true);
    setCorrectionFieldErrors({});
    setCorrectionMessage(null);

    if (Object.keys(correctionValidationErrors).length > 0) {
      return;
    }

    setIsCorrectionConfirmOpen(true);
  };

  const saveCorrection = async (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    if (correctionInProgressRef.current || correctionTarget === null) {
      return;
    }

    correctionInProgressRef.current = true;
    setIsCorrecting(true);
    setCorrectionFieldErrors({});
    setCorrectionMessage(null);

    try {
      await correctPayrollBoxRateVersion(correctionTarget.version_id, buildCorrectionPayload(correctionForm));
      setIsCorrectionConfirmOpen(false);
      setCorrectionTarget(null);
      setCorrectionForm(createEmptyForm(manilaToday));
      setShowCorrectionValidation(false);
      setSaveMessage({ type: "success", text: "The corrected rate was saved as a new immutable version." });
      await refreshHistory();
    } catch (error) {
      if (error instanceof PayrollBoxRateApiError && Object.keys(error.validationErrors).length > 0) {
        setCorrectionFieldErrors(error.validationErrors);
      }
      setCorrectionMessage(error instanceof Error ? error.message : "The rate correction could not be confirmed.");
      setIsCorrectionConfirmOpen(false);
      if (error instanceof PayrollBoxRateApiError && error.status === 409) {
        await refreshHistory();
      }
    } finally {
      correctionInProgressRef.current = false;
      setIsCorrecting(false);
    }
  };

  const historyUnavailable = historyError !== null;
  const latestApplicableEffectiveDate = versions.reduce<string | null>((latestDate, version) => {
    if (version.effective_date > manilaToday) {
      return latestDate;
    }

    return latestDate === null || version.effective_date > latestDate ? version.effective_date : latestDate;
  }, null);
  const currentVersionId = latestApplicableEffectiveDate === null
    ? null
    : versions.find((version) => version.effective_date === latestApplicableEffectiveDate && version.correction_state === "active")?.version_id ?? null;
  const versionExistsForToday = versions.some((version) => version.effective_date === manilaToday);
  const canCreateVersion = correctionWorkflowReady
    && !historyLoading
    && !historyUnavailable
    && !versionExistsForToday
    && !isSaving;
  const exchangeRateErrors = (showValidation && localValidationErrors.usd_to_php_rate)
    ? [localValidationErrors.usd_to_php_rate]
    : fieldErrors.usd_to_php_rate ?? [];
  const correctionExchangeRateErrors = showCorrectionValidation && correctionValidationErrors.usd_to_php_rate
    ? [correctionValidationErrors.usd_to_php_rate]
    : correctionFieldErrors.usd_to_php_rate ?? [];
  const getPriceFieldErrors = (field: PriceFieldDefinition): string[] => {
    const localError = showValidation && localValidationErrors[field.key]
      ? [localValidationErrors[field.key]]
      : [];

    return localError.length > 0 ? localError : fieldErrors[field.key] ?? [];
  };
  const getCorrectionPriceFieldErrors = (field: PriceFieldDefinition): string[] => {
    const localError = showCorrectionValidation && correctionValidationErrors[field.key]
      ? [correctionValidationErrors[field.key]]
      : [];

    return localError.length > 0 ? localError : correctionFieldErrors[field.key] ?? [];
  };
  const specialPriceErrors = getPriceFieldErrors(SPECIAL_PRICE_FIELD);
  const correctionSpecialPriceErrors = getCorrectionPriceFieldErrors(SPECIAL_PRICE_FIELD);

  return (
    <div className="space-y-4 pt-2">
      <Card className="border-slate-200 bg-white">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg font-semibold text-slate-900">
            <CircleDollarSign className="h-5 w-5 text-emerald-700" />
            Box Rate Management
          </CardTitle>
          <CardDescription>
            Configure USD production box prices and the USD-to-PHP conversion rate used for beneficiary payroll pricing.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-5" onSubmit={openConfirmation} noValidate>
            <section className="rounded-xl border border-slate-200 bg-white p-4" aria-labelledby="box-rate-exchange-heading">
              <div className="grid gap-3 sm:grid-cols-[minmax(12rem,0.8fr)_minmax(16rem,1.2fr)] sm:items-end">
                <div>
                  <h2 id="box-rate-exchange-heading" className="text-base font-semibold text-slate-900">Exchange Rate</h2>
                  <p className="mt-1 text-sm text-muted-foreground">Enter the USD-to-PHP rate manually.</p>
                </div>
                <div className="grid min-w-0 gap-2">
                  <Label htmlFor="usd-to-php-rate">USD-to-PHP Exchange Rate</Label>
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="shrink-0 text-sm font-medium text-slate-600">1 USD =</span>
                    <div className="relative min-w-0 flex-1">
                      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-slate-500">₱</span>
                      <Input
                        id="usd-to-php-rate"
                        aria-invalid={exchangeRateErrors.length > 0}
                        aria-describedby={`usd-to-php-rate-help${exchangeRateErrors.length > 0 ? " usd-to-php-rate-error" : ""}`}
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        className="h-9 pl-7 tabular-nums"
                        value={form.usd_to_php_rate}
                        onChange={(event) => updateFormField("usd_to_php_rate", event.target.value)}
                      />
                    </div>
                  </div>
                </div>
              </div>
              <p id="usd-to-php-rate-help" className="mt-2 text-xs text-muted-foreground">Positive decimal, up to 10 whole digits and 8 decimal places.</p>
              {exchangeRateErrors.length > 0 && <p id="usd-to-php-rate-error" className="mt-1 text-xs text-red-700">{exchangeRateErrors.join(" ")}</p>}
            </section>

            <section className="space-y-3" aria-labelledby="box-rate-prices-heading">
              <div>
                <h2 id="box-rate-prices-heading" className="text-base font-semibold text-slate-900">USD Box Prices</h2>
                <p id="box-rate-prices-guidance" className="mt-1 text-sm text-muted-foreground">
                  Enter positive prices with up to 12 whole digits and 6 decimal places. PHP equivalents use exact decimal multiplication without rounding.
                </p>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                {PRICE_GROUPS.map((group) => (
                  <section key={group.id} id={`${group.id}-panel`} className="min-w-0 rounded-xl border border-slate-200 bg-white p-3 sm:p-4" aria-labelledby={group.id}>
                    <h3 id={group.id} className="text-sm font-semibold text-slate-900">{group.title}</h3>
                    <div className="mt-3 grid grid-cols-[minmax(0,1fr)_minmax(4.5rem,0.9fr)_minmax(4.5rem,0.9fr)] gap-x-2 border-b border-slate-200 px-1 pb-2 text-xs font-medium text-slate-500">
                      <span>Category</span>
                      <span>USD Price</span>
                      <span className="text-right">PHP Equivalent</span>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {group.fields.map((field) => {
                        return (
                          <PriceRateRow
                            key={field.key}
                            field={field}
                            label={field.label.replace(/^Class [AB] — /, "")}
                            form={form}
                            errors={getPriceFieldErrors(field)}
                            onChange={updateFormField}
                          />
                        );
                      })}
                    </div>
                  </section>
                ))}

              <section className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4" aria-labelledby="special-rate-heading" id="special-rate-panel">
                <h3 id="special-rate-heading" className="text-sm font-semibold text-slate-900">Special Product</h3>
                <div className="mt-3 grid grid-cols-[minmax(0,1fr)_minmax(4.5rem,0.9fr)_minmax(4.5rem,0.9fr)] gap-x-2 border-b border-slate-200 px-1 pb-2 text-xs font-medium text-slate-500">
                  <span>Category</span>
                  <span>USD Price</span>
                  <span className="text-right">PHP Equivalent</span>
                </div>
                <div className="divide-y divide-slate-100">
                  <PriceRateRow
                    field={SPECIAL_PRICE_FIELD}
                    label="Special Product"
                    form={form}
                    errors={specialPriceErrors}
                    onChange={updateFormField}
                  />
                </div>
              </section>
              </div>
            </section>

            <section className="grid gap-4 border-t border-slate-200 pt-5 md:grid-cols-2" aria-labelledby="box-rate-version-heading">
              <div className="md:col-span-2">
                <h2 id="box-rate-version-heading" className="text-base font-semibold text-slate-900">Rate Update Details</h2>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="box-rate-effective-date">Effective Date</Label>
                <Input
                  id="box-rate-effective-date"
                  aria-invalid={Boolean((showValidation && localValidationErrors.effective_date) || fieldErrors.effective_date)}
                  type="date"
                  min={manilaToday}
                  max={manilaToday}
                  value={form.effective_date}
                  onChange={(event) => updateFormField("effective_date", event.target.value === manilaToday ? event.target.value : manilaToday)}
                />
                <p className="text-xs text-muted-foreground">Only today's Asia/Manila date is allowed. The date updates automatically each day.</p>
                {showValidation && localValidationErrors.effective_date && <p className="text-xs text-red-700">{localValidationErrors.effective_date}</p>}
                {fieldErrors.effective_date?.map((message) => <p key={message} className="text-xs text-red-700">{message}</p>)}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="box-rate-change-reason">Reason for Rate Change <span className="font-normal text-muted-foreground">(Optional)</span></Label>
                <Textarea
                  id="box-rate-change-reason"
                  aria-invalid={Boolean((showValidation && localValidationErrors.change_reason) || fieldErrors.change_reason)}
                  maxLength={1000}
                  rows={3}
                  value={form.change_reason}
                  onChange={(event) => updateFormField("change_reason", event.target.value)}
                  placeholder="Add a reason for this version"
                />
                {showValidation && localValidationErrors.change_reason && <p className="text-xs text-red-700">{localValidationErrors.change_reason}</p>}
                {fieldErrors.change_reason?.map((message) => <p key={message} className="text-xs text-red-700">{message}</p>)}
              </div>
            </section>

            {saveMessage && (
              <div role={saveMessage.type === "error" ? "alert" : "status"} className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${saveMessage.type === "error" ? "border-red-200 bg-red-50 text-red-800" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}>
                {saveMessage.type === "error" && <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />}
                <span>{saveMessage.text}</span>
              </div>
            )}

            {!historyLoading && !historyUnavailable && !correctionWorkflowReady && (
              <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                New rates and corrections are unavailable until the Box Rate supersession migration is deployed.
              </p>
            )}
            {!historyLoading && !historyUnavailable && correctionWorkflowReady && versionExistsForToday && (
              <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                A rate version already exists for {formatSystemDate(manilaToday)}. Use Correct Rate in today's history to create an audited revision.
              </p>
            )}

            <div className="flex justify-end border-t border-slate-200 pt-4">
              <Button type="submit" disabled={!canCreateVersion} className="bg-emerald-700 text-white hover:bg-emerald-800">
                <Save className="h-4 w-4" />Save New Rate Version
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card className="border-slate-200 bg-white">
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div className="space-y-1.5">
            <CardTitle className="flex items-center gap-2 text-lg font-semibold text-slate-900">
              <History className="h-5 w-5 text-emerald-700" />Box Rate History
            </CardTitle>
            <CardDescription>View current and previous box rates. All rate changes are recorded for reference.</CardDescription>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => void refreshHistory()} disabled={historyLoading}>
            {historyLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            Refresh
          </Button>
        </CardHeader>
        <CardContent>
          {historyLoading && (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground" role="status">
              <Loader2 className="h-4 w-4 animate-spin" />Loading saved box rate versions…
            </div>
          )}
          {!historyLoading && historyUnavailable && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" role="alert">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="min-w-0 flex-1">{historyError}</div>
              <Button type="button" variant="outline" size="sm" onClick={() => void refreshHistory()}>Try again</Button>
            </div>
          )}
          {!historyLoading && !historyUnavailable && versions.length === 0 && (
            <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-sm text-muted-foreground">
              No saved box rate versions are available.
            </p>
          )}
          {!historyLoading && !historyUnavailable && versions.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full min-w-[850px] table-fixed text-sm" aria-label="Box rate history">
                <colgroup>
                  <col className="w-[17%]" />
                  <col className="w-[25%]" />
                  <col className="w-[16%]" />
                  <col className="w-[18%]" />
                  <col className="w-[24%]" />
                </colgroup>
                <thead className="bg-slate-50/80">
                  <tr className="border-b border-slate-200 text-left text-xs font-semibold text-slate-700">
                    <th scope="col" className="px-3 py-3">Effective Date</th>
                    <th scope="col" className="px-3 py-3 text-right">USD-to-PHP Exchange Rate</th>
                    <th scope="col" className="px-3 py-3">Status</th>
                    <th scope="col" className="px-3 py-3">Created By</th>
                    <th scope="col" className="px-3 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {versions.map((version) => {
                    const status = getRateVersionStatus(version, currentVersionId);

                    return (
                      <tr key={version.version_id} className="align-middle">
                        <td className="break-words px-3 py-3 font-medium text-slate-900">{formatSystemDate(version.effective_date)}</td>
                        <td className="px-3 py-3 text-right font-medium tabular-nums text-slate-900">{formatPayrollPricingAmount(version.usd_to_php_rate, "PHP")}</td>
                        <td className="px-3 py-3">
                          <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${status.className}`}>{status.label}</span>
                        </td>
                        <td className="break-words px-3 py-3 text-slate-800">{version.created_by_name || "N/A"}</td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            {correctionWorkflowReady && version.can_correct && (
                              <Button type="button" variant="outline" size="sm" aria-label={`Correct Rate ${version.version_id}`} onClick={() => openCorrection(version)}>
                                <Pencil className="h-4 w-4" />Correct Rate
                              </Button>
                            )}
                            <Button type="button" variant="outline" size="sm" onClick={() => setSelectedVersionId(version.version_id)}>
                              <Eye className="h-4 w-4" />View Details
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <AlertDialog open={isConfirmOpen} onOpenChange={(open) => !isSaving && setIsConfirmOpen(open)}>
        <AlertDialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] overflow-y-auto sm:max-w-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Save New Rate Version?</AlertDialogTitle>
            <AlertDialogDescription>
              Creates a permanent rate version effective {formatSystemDate(form.effective_date)}. Production dated on or after this date uses this version until a newer version applies. Saved payroll snapshots keep their original rates; versions cannot be edited or deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
                <div className="text-xs text-muted-foreground">Effective Date</div>
                <div className="mt-1 font-medium tabular-nums text-slate-900">{formatSystemDate(form.effective_date)}</div>
              </div>
              <div className="min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
                <div className="text-xs text-muted-foreground">USD-to-PHP Exchange Rate</div>
                <div className="mt-1 font-medium tabular-nums text-slate-900">1 USD = {formatPayrollPricingAmount(form.usd_to_php_rate, "PHP")}</div>
              </div>
            </div>

            <section className="overflow-hidden rounded-lg border border-slate-200" aria-label="Production box rates in USD">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2.5">
                <h3 className="text-sm font-semibold text-slate-900">Production Box Rates</h3>
                <span className="text-xs text-muted-foreground">USD per box</span>
              </div>
              <div className="overflow-x-auto px-3">
                <table className="w-full min-w-[24rem] text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs text-muted-foreground">
                      <th scope="col" className="py-2.5 pr-3 text-left font-medium">Classification</th>
                      <th scope="col" className="px-3 py-2.5 text-right font-medium">Class A</th>
                      <th scope="col" className="pl-3 py-2.5 text-right font-medium">Class B</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    <tr>
                      <th scope="row" className="py-2.5 pr-3 text-left font-medium text-slate-800">Big Hands</th>
                      <td className="px-3 py-2.5 text-right font-medium tabular-nums text-slate-900">{formatPayrollPricingAmount(form.class_a_big_hands_usd_price, "USD")}</td>
                      <td className="pl-3 py-2.5 text-right font-medium tabular-nums text-slate-900">{formatPayrollPricingAmount(form.class_b_big_hands_usd_price, "USD")}</td>
                    </tr>
                    <tr>
                      <th scope="row" className="py-2.5 pr-3 text-left font-medium text-slate-800">Small Hands</th>
                      <td className="px-3 py-2.5 text-right font-medium tabular-nums text-slate-900">{formatPayrollPricingAmount(form.class_a_small_hands_usd_price, "USD")}</td>
                      <td className="pl-3 py-2.5 text-right font-medium tabular-nums text-slate-900">{formatPayrollPricingAmount(form.class_b_small_hands_usd_price, "USD")}</td>
                    </tr>
                    <tr>
                      <th scope="row" className="py-2.5 pr-3 text-left font-medium text-slate-800">CPs</th>
                      <td className="px-3 py-2.5 text-right font-medium tabular-nums text-slate-900">{formatPayrollPricingAmount(form.class_a_cps_usd_price, "USD")}</td>
                      <td className="pl-3 py-2.5 text-right font-medium tabular-nums text-slate-900">{formatPayrollPricingAmount(form.class_b_cps_usd_price, "USD")}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-100 bg-emerald-50/60 px-3 py-2.5">
              <div>
                <div className="text-sm font-medium text-slate-900">Special Product</div>
                <div className="text-xs text-muted-foreground">USD rate</div>
              </div>
              <div className="text-right font-semibold tabular-nums text-slate-900">
                {formatPayrollPricingAmount(form.special_usd_price, "USD")}
              </div>
            </div>
          </div>
          <AlertDialogFooter className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end sm:space-x-0">
            <AlertDialogCancel disabled={isSaving} className="h-10 w-full sm:w-auto">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={saveVersion} disabled={isSaving} className="h-10 w-full bg-emerald-700 text-white hover:bg-emerald-800 sm:w-auto">
              {isSaving && <Loader2 className="h-4 w-4 animate-spin" />}
              {isSaving ? "Saving Version…" : "Confirm Save"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={correctionTarget !== null} onOpenChange={(open) => !open && !isCorrecting && setCorrectionTarget(null)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>Correct Box Rate Version</DialogTitle>
            <DialogDescription>
              This creates a new immutable revision for the saved effective date. Existing payroll snapshots keep their original rate version.
            </DialogDescription>
          </DialogHeader>
          {correctionTarget && (
            <form className="space-y-4" onSubmit={openCorrectionConfirmation} noValidate>
              <div className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2">
                <DetailField label="Version Being Corrected" value={correctionTarget.version_id} />
                <DetailField label="Effective Date (unchanged)" value={formatSystemDate(correctionTarget.effective_date)} />
              </div>

              <section className="rounded-xl border border-slate-200 p-3 sm:p-4" aria-labelledby="correct-exchange-heading">
                <div className="grid gap-3 sm:grid-cols-[minmax(12rem,0.8fr)_minmax(16rem,1.2fr)] sm:items-end">
                  <div>
                    <h3 id="correct-exchange-heading" className="text-sm font-semibold text-slate-900">Exchange Rate</h3>
                    <p className="mt-1 text-xs text-muted-foreground">Use up to 10 whole digits and 8 decimal places.</p>
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="correct-usd-to-php-rate">USD-to-PHP Exchange Rate</Label>
                    <div className="relative">
                      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-slate-500">₱</span>
                      <Input
                        id="correct-usd-to-php-rate"
                        aria-invalid={correctionExchangeRateErrors.length > 0}
                        aria-describedby={correctionExchangeRateErrors.length > 0 ? "correct-usd-to-php-rate-error" : undefined}
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        className="h-9 pl-7 tabular-nums"
                        value={correctionForm.usd_to_php_rate}
                        onChange={(event) => updateCorrectionField("usd_to_php_rate", event.target.value)}
                      />
                    </div>
                    {correctionExchangeRateErrors.length > 0 && <p id="correct-usd-to-php-rate-error" className="text-xs text-red-700">{correctionExchangeRateErrors.join(" ")}</p>}
                  </div>
                </div>
              </section>

              <section className="space-y-3" aria-labelledby="correct-usd-prices-heading">
                <div>
                  <h3 id="correct-usd-prices-heading" className="text-sm font-semibold text-slate-900">USD Box Prices</h3>
                  <p id="correct-usd-prices-guidance" className="mt-1 text-xs text-muted-foreground">Up to 12 whole digits and 6 decimal places. PHP previews are exact and unrounded.</p>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  {PRICE_GROUPS.map((group) => (
                    <section key={`correct-${group.id}`} className="min-w-0 rounded-xl border border-slate-200 p-3" aria-label={group.title}>
                      <h4 className="text-sm font-semibold text-slate-900">{group.title}</h4>
                      <div className="divide-y divide-slate-100">
                        {group.fields.map((field) => (
                          <PriceRateRow
                            key={`correct-${field.key}`}
                            field={field}
                            label={field.label.replace(/^Class [AB] — /, "")}
                            form={correctionForm}
                            errors={getCorrectionPriceFieldErrors(field)}
                            onChange={updateCorrectionField}
                            idPrefix="correction-box-rate"
                          />
                        ))}
                      </div>
                    </section>
                  ))}
                  <section className="min-w-0 rounded-xl border border-slate-200 p-3" aria-label="Special Product">
                    <h4 className="text-sm font-semibold text-slate-900">Special Product</h4>
                    <div className="divide-y divide-slate-100">
                      <PriceRateRow
                        field={SPECIAL_PRICE_FIELD}
                        label="Special Product"
                        form={correctionForm}
                        errors={correctionSpecialPriceErrors}
                        onChange={updateCorrectionField}
                        idPrefix="correction-box-rate"
                      />
                    </div>
                  </section>
                </div>
              </section>

              <div className="grid gap-2">
                <Label htmlFor="correct-rate-reason">Reason for Correction <span className="text-red-700">*</span></Label>
                <Textarea
                  id="correct-rate-reason"
                  aria-invalid={Boolean((showCorrectionValidation && correctionValidationErrors.change_reason) || correctionFieldErrors.change_reason)}
                  maxLength={1000}
                  rows={3}
                  required
                  value={correctionForm.change_reason}
                  onChange={(event) => updateCorrectionField("change_reason", event.target.value)}
                  placeholder="Explain why this saved rate is being corrected"
                />
                {showCorrectionValidation && correctionValidationErrors.change_reason && <p className="text-xs text-red-700">{correctionValidationErrors.change_reason}</p>}
                {correctionFieldErrors.change_reason?.map((message) => <p key={message} className="text-xs text-red-700">{message}</p>)}
              </div>

              {correctionMessage && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{correctionMessage}</p>}

              <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-4">
                <Button type="button" variant="outline" disabled={isCorrecting} onClick={() => setCorrectionTarget(null)}>Cancel</Button>
                <Button type="submit" disabled={isCorrecting || !correctionWorkflowReady} className="bg-emerald-700 text-white hover:bg-emerald-800">Review Correction</Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={isCorrectionConfirmOpen} onOpenChange={(open) => !isCorrecting && setIsCorrectionConfirmOpen(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirm Rate Correction?</AlertDialogTitle>
            <AlertDialogDescription>
              This will append a new version for {correctionTarget ? formatSystemDate(correctionTarget.effective_date) : "the selected effective date"} and mark the active version as superseded. Saved payroll snapshots and amounts will not be changed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="grid gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm sm:grid-cols-2">
            <div><div className="text-xs text-muted-foreground">Exchange Rate</div><div className="font-medium tabular-nums">1 USD = {formatPayrollPricingAmount(correctionForm.usd_to_php_rate, "PHP")}</div></div>
            {PRICE_FIELDS.map((field) => (
              <div key={`confirm-${field.key}`} className="min-w-0"><div className="truncate text-xs text-muted-foreground">{field.label}</div><div className="font-medium tabular-nums">{formatPayrollPricingAmount(correctionForm[field.key], "USD")}</div></div>
            ))}
            <div className="sm:col-span-2"><div className="text-xs text-muted-foreground">Reason</div><div className="break-words font-medium">{correctionForm.change_reason.trim()}</div></div>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isCorrecting}>Back</AlertDialogCancel>
            <AlertDialogAction onClick={saveCorrection} disabled={isCorrecting} className="bg-emerald-700 text-white hover:bg-emerald-800">
              {isCorrecting && <Loader2 className="h-4 w-4 animate-spin" />}
              {isCorrecting ? "Saving Correction…" : "Confirm Correction"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={selectedVersionId !== null} onOpenChange={closeDetails}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Box Rate Version Details</DialogTitle>
            <DialogDescription>Read-only saved pricing and exact PHP previews.</DialogDescription>
          </DialogHeader>
          {detailsLoading && (
            <div role="status" className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />Loading version details…
            </div>
          )}
          {detailsError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{detailsError}</p>}
          {selectedVersion && <RateVersionDetails version={selectedVersion} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function RateVersionDetails({ version }: { version: PayrollBoxRateVersion }) {
  return (
    <div className="space-y-4">
      <div className="grid gap-3 rounded-lg border border-emerald-200 bg-emerald-50/60 p-4 sm:grid-cols-2">
        <DetailField label="Version ID" value={version.version_id} className="sm:col-span-2" />
        <DetailField label="Effective Date" value={formatSystemDate(version.effective_date)} />
        <DetailField label="USD-to-PHP Exchange Rate" value={formatRateDetailCurrency(version.usd_to_php_rate, "₱", "1 USD = ")} />
        <DetailField label="Created By" value={version.created_by_name} />
        <DetailField label="Date Created" value={formatDatabaseDateTime(version.created_at)} />
      </div>
      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-slate-900">USD Box Prices and PHP Previews</h3>
        <div className="divide-y divide-slate-200 rounded-lg border border-slate-200">
          {PRICE_FIELDS.map((field) => {
            const usdPrice = version[field.key];
            const preview = multiplyDecimalStrings(usdPrice, version.usd_to_php_rate);

            return (
              <div key={field.key} className="grid grid-cols-1 gap-1 px-3 py-2.5 text-sm sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center sm:gap-4">
                <div className="font-medium text-slate-900">{field.label}</div>
                <div className="tabular-nums text-slate-700">{formatRateDetailCurrency(usdPrice, "$")}</div>
                <div className="text-left sm:text-right">
                  <div className="text-xs text-muted-foreground">PHP Preview</div>
                  <div className="font-medium tabular-nums text-emerald-800">{preview === null ? "Unavailable" : formatRateDetailCurrency(preview, "₱")}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {(version.supersedes_version_ids.length > 0 || version.superseded_by_version_ids.length > 0) && (
        <section className="space-y-2 rounded-lg border border-slate-200 p-3" aria-label="Correction history">
          <h3 className="text-sm font-semibold text-slate-900">Correction History</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {version.supersedes_version_ids.length > 0 && (
              <div className="min-w-0">
                <div className="text-xs text-muted-foreground">Earlier versions replaced ({version.supersedes_version_ids.length})</div>
                <div className="mt-1 space-y-1 break-all text-sm font-medium text-slate-900">
                  {version.supersedes_version_ids.map((versionId) => <div key={versionId}>{versionId}</div>)}
                </div>
              </div>
            )}
            {version.superseded_by_version_ids.length > 0 && (
              <div className="min-w-0">
                <div className="text-xs text-muted-foreground">Replaced by versions ({version.superseded_by_version_ids.length})</div>
                <div className="mt-1 space-y-1 break-all text-sm font-medium text-slate-900">
                  {version.superseded_by_version_ids.map((versionId) => <div key={versionId}>{versionId}</div>)}
                </div>
              </div>
            )}
          </div>
        </section>
      )}
      <DetailField
        label={version.supersedes_version_ids.length > 0 ? "Reason for Correction" : "Reason for Rate Change"}
        value={version.change_reason?.trim() || "N/A"}
      />
      <p className="text-xs text-muted-foreground">PHP previews show exact products without a payroll rounding rule. This version is not connected to payroll calculations.</p>
    </div>
  );
}

function formatRateDetailCurrency(value: string, currency: string, prefix = ""): string {
  const formatted = formatPayrollPricingAmount(value, currency === "$" ? "USD" : "PHP");

  return `${prefix}${formatted}`;
}

function DetailField({ label, value, className = "" }: { label: string; value: string; className?: string }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="break-words font-medium text-slate-900">{value}</div>
    </div>
  );
}
