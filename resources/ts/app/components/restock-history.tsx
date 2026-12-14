import { useMemo, useState } from "react";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent } from "./ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";
import { Eye, History, Search } from "lucide-react";
import { getRestockHistoryDetails } from "../lib/restock-history-details";
import { getNegativeNumericTextClass } from "../lib/numeric-value-display";

export type RestockHistoryStatus = "Delivered" | "Declined" | "Cancelled";

export interface RestockHistoryRecord {
  id: string;
  materialName: string;
  category: string;
  requestedQuantity: number;
  currentQuantityAtRequest?: number | null;
  minimumStockAtRequest?: number | null;
  priority?: string;
  actualQuantityReceived?: number | null;
  requestedBy: string;
  reviewedBy: string;
  dateRequested: string;
  dateFinalized: string;
  decisionDate?: string;
  deliveryDate?: string;
  finalStatus: RestockHistoryStatus;
  reason: string;
  notes: string;
  decisionNotes: string;
  managerDecision?: {
    decision: "Returned";
    returnedBy: string;
    dateReturned: string;
    reason: string;
  };
  deliveryReference: string;
  deliveryNotes: string;
}

export function RestockHistory({ records, compact = false, showPageHeader = true }: { records: RestockHistoryRecord[]; compact?: boolean; showPageHeader?: boolean }) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [viewing, setViewing] = useState<RestockHistoryRecord | null>(null);
  const normalizedSearch = search.trim().toLowerCase();
  const filteredRecords = useMemo(() => records.filter((record) => {
    const matchesStatus = statusFilter === "all" || record.finalStatus.toLowerCase() === statusFilter;
    const matchesSearch = !normalizedSearch || [
      record.id,
      record.materialName,
      record.category,
      record.requestedBy,
      record.reviewedBy,
    ].some((value) => value.toLowerCase().includes(normalizedSearch));

    return matchesStatus && matchesSearch;
  }), [normalizedSearch, records, statusFilter]);

  return (
    <div className="space-y-4">
      {showPageHeader && (
        <div>
          <h1 className="flex items-center gap-2"><History className="h-6 w-6 text-emerald-700" />Restock History</h1>
          <p className="text-muted-foreground">Delivered, declined, and cancelled restock requests.</p>
        </div>
      )}

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <div className="relative min-w-0 flex-1 sm:min-w-[220px]">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input aria-label="Search restock history" placeholder="Search by request, item, person..." className="h-9 pl-8" value={search} onChange={(event) => setSearch(event.target.value)} />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="h-9 w-full sm:w-44"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Final Statuses</SelectItem>
                <SelectItem value="delivered">Delivered</SelectItem>
                <SelectItem value="declined">Declined</SelectItem>
                <SelectItem value="cancelled">Cancelled</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="overflow-x-auto">
            <Table className={compact ? "w-full min-w-[680px] table-fixed lg:min-w-0" : "w-full min-w-[780px] table-fixed"}>
              {compact && (
                <colgroup>
                  <col style={{ width: "35%" }} />
                  <col style={{ width: "22%" }} />
                  <col style={{ width: "10%" }} />
                  <col style={{ width: "18%" }} />
                  <col style={{ width: "15%" }} />
                </colgroup>
              )}
              {!compact && (
                <colgroup>
                  <col style={{ width: "19%" }} />
                  <col style={{ width: "23%" }} />
                  <col style={{ width: "12%" }} />
                  <col style={{ width: "12%" }} />
                  <col style={{ width: "16%" }} />
                  <col style={{ width: "11%" }} />
                  <col style={{ width: "7%" }} />
                </colgroup>
              )}
              <TableHeader>
                {compact ? (
                  <TableRow>
                    <TableHead className="whitespace-normal px-3 py-2">Requested Material</TableHead>
                    <TableHead className="whitespace-normal px-3 py-2">Date</TableHead>
                    <TableHead className="whitespace-normal px-3 py-2 text-right">Requested Quantity</TableHead>
                    <TableHead className="whitespace-normal px-3 py-2 text-center">Status</TableHead>
                    <TableHead className="whitespace-normal px-3 py-2 text-center">Actions</TableHead>
                  </TableRow>
                ) : (
                  <TableRow>
                    <TableHead className="px-3 py-2">Request ID</TableHead>
                    <TableHead className="px-3 py-2">Material</TableHead>
                    <TableHead className="px-3 py-2 text-right">Requested Qty</TableHead>
                    <TableHead className="px-3 py-2 text-right">Received Qty</TableHead>
                    <TableHead className="px-3 py-2">Date Finalized</TableHead>
                    <TableHead className="px-3 py-2">Final Status</TableHead>
                    <TableHead className="px-3 py-2 text-center">Action</TableHead>
                  </TableRow>
                )}
              </TableHeader>
              <TableBody>
                {filteredRecords.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={compact ? 5 : 7} className="h-24 text-center text-muted-foreground">No restock history records match the selected filters.</TableCell>
                  </TableRow>
                ) : filteredRecords.map((record) => (
                  <TableRow key={record.id}>
                    {compact ? (
                      <>
                        <TableCell className="whitespace-normal px-3 py-2 align-middle">
                          <div className="break-words font-semibold text-slate-900">{record.materialName}</div>
                          <div className="break-all pt-0.5 text-xs text-muted-foreground">{record.id}</div>
                        </TableCell>
                        <TableCell className="whitespace-normal px-3 py-2 align-middle">{record.dateRequested}</TableCell>
                        <TableCell className="whitespace-nowrap px-3 py-2 text-right align-middle font-medium tabular-nums">{record.requestedQuantity.toLocaleString()}</TableCell>
                        <TableCell className="px-3 py-2 text-center align-middle"><RestockHistoryBadge status={record.finalStatus} /></TableCell>
                        <TableCell className="px-3 py-2 text-center align-middle">
                          <div className="inline-flex items-center justify-center gap-1 whitespace-nowrap">
                            <Button type="button" variant="outline" size="icon" className="h-8 w-8" title="View request details" aria-label={`View ${record.id}`} onClick={() => setViewing(record)}>
                              <Eye className="h-4 w-4 text-emerald-700" />
                            </Button>
                          </div>
                        </TableCell>
                      </>
                    ) : (
                      <>
                        <TableCell className="break-all px-3 py-2 align-middle text-sm font-medium">{record.id}</TableCell>
                        <TableCell className="break-words px-3 py-2 align-middle text-sm">{record.materialName}</TableCell>
                        <TableCell className="whitespace-nowrap px-3 py-2 text-right align-middle text-sm tabular-nums">{displayHistoryQuantity(record.requestedQuantity)}</TableCell>
                        <TableCell className="whitespace-nowrap px-3 py-2 text-right align-middle text-sm tabular-nums">{record.finalStatus === "Delivered" ? displayHistoryQuantity(record.actualQuantityReceived) : "N/A"}</TableCell>
                        <TableCell className="whitespace-nowrap px-3 py-2 align-middle text-sm">{formatCompactHistoryDate(record.dateFinalized)}</TableCell>
                        <TableCell className="px-3 py-2 align-middle"><RestockHistoryBadge status={record.finalStatus} /></TableCell>
                        <TableCell className="px-3 py-2 text-center align-middle">
                          <div className="inline-flex items-center justify-center gap-1 whitespace-nowrap">
                            <Button type="button" variant="outline" size="icon" className="h-8 w-8" title="View request details" aria-label={`View ${record.id}`} onClick={() => setViewing(record)}>
                              <Eye className="h-4 w-4 text-emerald-700" />
                            </Button>
                          </div>
                        </TableCell>
                      </>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <div className="text-sm text-muted-foreground">Showing {filteredRecords.length} of {records.length} history records</div>
        </CardContent>
      </Card>

      <Dialog open={!!viewing} onOpenChange={(open) => !open && setViewing(null)}>
        {compact ? (
          viewing && <CompactRestockHistoryDetails record={viewing} onClose={() => setViewing(null)} />
        ) : (
          viewing && <RestockDetailsModal
            title="Restock History Details"
            record={{
              requestId: viewing.id,
              materialName: viewing.materialName,
              category: viewing.category,
              status: viewing.finalStatus,
              requestedQuantity: viewing.requestedQuantity,
              actualQuantityReceived: viewing.actualQuantityReceived,
              initialStock: viewing.currentQuantityAtRequest,
              minimumStock: viewing.minimumStockAtRequest,
              requestedBy: viewing.requestedBy,
              dateRequested: viewing.dateRequested,
              priority: viewing.priority,
              reason: viewing.reason,
              additionalNotes: viewing.notes,
              reviewedBy: viewing.reviewedBy,
              decisionDate: viewing.decisionDate ?? (viewing.finalStatus === "Delivered" ? undefined : viewing.dateFinalized),
              decisionDateLabel: viewing.finalStatus === "Declined" ? "Date Declined" : viewing.finalStatus === "Cancelled" ? "Date Cancelled" : "Date Approved",
              decisionNotes: viewing.decisionNotes,
              deliveryReference: viewing.deliveryReference,
              deliveryDate: viewing.deliveryDate ?? (viewing.finalStatus === "Delivered" ? viewing.dateFinalized : undefined),
              deliveryNotes: viewing.deliveryNotes,
            }}
            onClose={() => setViewing(null)}
          />
        )}
      </Dialog>
    </div>
  );
}

function RestockHistoryBadge({ status }: { status: RestockHistoryStatus }) {
  const className = status === "Delivered" ? "bg-emerald-100 text-emerald-800" : status === "Declined" ? "bg-red-100 text-red-800" : "bg-slate-100 text-slate-700";
  return <Badge className={className}>{status}</Badge>;
}

export interface RestockDetailModalRecord {
  requestId: string;
  materialName: string;
  category?: string | null;
  status: string;
  requestedQuantity?: number | null;
  actualQuantityReceived?: number | null;
  initialStock?: number | null;
  minimumStock?: number | null;
  requestedBy?: string | null;
  dateRequested?: string | null;
  priority?: string | null;
  reason?: string | null;
  additionalNotes?: string | null;
  reviewedBy?: string | null;
  decisionDate?: string | null;
  decisionDateLabel?: string | null;
  decisionNotes?: string | null;
  deliveryReference?: string | null;
  deliveryDate?: string | null;
  deliveryNotes?: string | null;
}

export function RestockDetailsModal({ title, record, onClose }: {
  title: "Restock Request Details" | "Restock History Details";
  record: RestockDetailModalRecord;
  onClose: () => void;
}) {
  const isDelivered = ["delivered", "completed"].includes(record.status.toLowerCase());
  const isPending = ["pending", "pending review", "pending approval"].includes(record.status.toLowerCase());
  const statusLabel = getRestockDetailStatusLabel(record.status);
  const stockGap = record.initialStock == null || record.minimumStock == null
    ? "N/A"
    : displayHistoryQuantity(Math.max(0, record.minimumStock - record.initialStock));
  const showDecisionInformation = !isPending;

  return (
    <DialogContent className="flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-1rem)] flex-col gap-4 overflow-hidden sm:!max-w-[680px]">
      <DialogHeader className="shrink-0 pr-8">
        <DialogTitle className="flex items-center gap-2 text-emerald-800">
          <History className="h-5 w-5 shrink-0" />
          {title}
        </DialogTitle>
        <DialogDescription className="break-all">Request ID {record.requestId}</DialogDescription>
      </DialogHeader>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
        <section aria-label="Request summary" className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <div className="text-xs font-semibold uppercase tracking-wide text-emerald-800">Material</div>
              <h2 className="mt-1 break-words text-lg font-semibold text-slate-950">{historyValue(record.materialName)}</h2>
              <p className="mt-1 break-words text-sm text-slate-600">{record.category?.trim().toLowerCase() === "not specified" ? "N/A" : historyValue(record.category)}</p>
            </div>
            <RestockDetailsStatusBadge status={statusLabel} />
          </div>

          <dl className={`mt-4 grid grid-cols-2 gap-x-5 gap-y-3 border-t border-emerald-200/80 pt-3 ${isDelivered ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
            <RestockSummaryValue label="Requested Quantity" value={displayHistoryQuantity(record.requestedQuantity)} prominent />
            {isDelivered && (
              <>
                <RestockSummaryValue label="Actual Quantity Received" value={displayHistoryQuantity(record.actualQuantityReceived)} prominent />
                <RestockSummaryValue label="Quantity Difference" value={displayQuantityDifference(record.requestedQuantity ?? Number.NaN, record.actualQuantityReceived)} prominent />
              </>
            )}
          </dl>
        </section>

        <section aria-labelledby="restock-details-information" className="space-y-2 border-b border-slate-200 pb-3">
          <h3 id="restock-details-information" className="text-sm font-semibold text-slate-900">Request Information</h3>
          <dl className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
            <RestockDetailValue label="Initial Stock" value={displayHistoryQuantity(record.initialStock)} />
            <RestockDetailValue label="Minimum Stock at Request" value={displayHistoryQuantity(record.minimumStock)} />
            <RestockDetailValue label="Requested By" value={historyValue(record.requestedBy)} />
            <RestockDetailValue label="Date Requested" value={historyValue(record.dateRequested)} />
            <RestockDetailValue label="Priority" value={formatRestockPriority(record.priority)} />
            <RestockDetailValue label="Stock Gap" value={stockGap} />
          </dl>
        </section>

        <section aria-labelledby="restock-details-remarks" className="space-y-2 border-b border-slate-200 pb-3">
          <h3 id="restock-details-remarks" className="text-sm font-semibold text-slate-900">Request Remarks</h3>
          <dl className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
            <RestockDetailNote label="Reason for Restock" value={record.reason} />
            <RestockDetailNote label="Additional Notes" value={record.additionalNotes} />
          </dl>
        </section>

        {showDecisionInformation && (
          <section aria-labelledby="restock-details-decision" className={`${isDelivered ? "border-b border-slate-200 pb-3" : ""} space-y-2`}>
            <h3 id="restock-details-decision" className="text-sm font-semibold text-slate-900">Decision Information</h3>
            <dl className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
              <RestockDetailValue label="Reviewed By" value={historyValue(record.reviewedBy)} />
              <RestockDetailValue label={historyValue(record.decisionDateLabel) === "N/A" ? "Decision Date" : record.decisionDateLabel!} value={historyValue(record.decisionDate)} />
              <RestockDetailNote label="Decision Notes" value={record.decisionNotes} className="sm:col-span-2" />
            </dl>
          </section>
        )}

        {isDelivered && (
          <section aria-labelledby="restock-details-delivery" className="space-y-2">
            <h3 id="restock-details-delivery" className="text-sm font-semibold text-slate-900">Delivery Information</h3>
            <dl className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
              <RestockDetailValue label="Delivery Reference" value={historyValue(record.deliveryReference)} />
              <RestockDetailValue label="Delivery Date" value={historyValue(record.deliveryDate)} />
              <RestockDetailNote label="Delivery Notes" value={record.deliveryNotes} className="sm:col-span-2" />
            </dl>
          </section>
        )}
      </div>

      <DialogFooter className="shrink-0 border-t border-slate-200 pt-3">
        <Button type="button" variant="outline" onClick={onClose}>Close</Button>
      </DialogFooter>
    </DialogContent>
  );
}

function getRestockDetailStatusLabel(status: string): string {
  switch (status.toLowerCase()) {
    case "pending":
    case "pending review":
    case "pending approval":
      return "Pending Approval";
    case "approved":
    case "awaiting delivery":
      return "Approved — Awaiting Delivery";
    case "completed":
    case "delivered":
      return "Delivered";
    case "returned":
    case "rejected":
    case "declined":
      return "Declined";
    case "cancelled":
      return "Cancelled";
    default:
      return status;
  }
}

function RestockDetailsStatusBadge({ status }: { status: string }) {
  const normalizedStatus = status.toLowerCase();
  const className = normalizedStatus.includes("pending")
    ? "bg-amber-100 text-amber-800"
    : normalizedStatus.includes("awaiting")
      ? "bg-emerald-100 text-emerald-800"
      : normalizedStatus === "delivered"
        ? "bg-emerald-100 text-emerald-800"
        : normalizedStatus === "declined"
          ? "bg-red-100 text-red-800"
          : "bg-slate-100 text-slate-700";

  return <Badge className={className}>{status}</Badge>;
}

function RestockSummaryValue({ label, value, prominent = false }: { label: string; value: string; prominent?: boolean }) {
  const negativeClass = getNegativeNumericTextClass(value);

  return (
    <div className="min-w-0">
      <dt className="text-xs text-slate-600">{label}</dt>
      <dd className={`mt-0.5 break-words tabular-nums ${prominent ? `text-xl font-semibold ${negativeClass || "text-emerald-800"}` : `text-sm font-medium text-slate-900 ${negativeClass}`}`}>{value}</dd>
    </div>
  );
}

function RestockDetailValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 border-b border-slate-100 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={`mt-0.5 break-words text-sm font-medium text-slate-900 ${getNegativeNumericTextClass(value)}`}>{historyValue(value)}</dd>
    </div>
  );
}

function RestockDetailNote({ label, value, className = "" }: { label: string; value?: string | null; className?: string }) {
  return (
    <div className={`min-w-0 border-l-2 border-emerald-200 pl-3 ${className}`}>
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-800">{historyValue(value)}</dd>
    </div>
  );
}

function formatRestockPriority(priority?: string | null): string {
  const value = historyValue(priority);
  if (value === "N/A") {
    return "Normal Priority";
  }

  return value.toLowerCase().endsWith("priority") ? value : `${value} Priority`;
}

function historyValue(value?: string | null): string {
  const trimmed = value?.trim();
  return trimmed && !["n/a", "na", "not available", "null", "undefined"].includes(trimmed.toLowerCase()) ? trimmed : "N/A";
}

function formatCompactHistoryDate(value: string): string {
  const trimmed = value.trim();
  if (!trimmed || ["n/a", "na", "not available"].includes(trimmed.toLowerCase())) {
    return "N/A";
  }

  const isoDate = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  const longDate = /^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/.exec(trimmed);
  if (isoDate) {
    const month = Number(isoDate[2]);
    const day = Number(isoDate[3]);
    return month >= 1 && month <= 12 && day >= 1 && day <= 31
      ? `${new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2000, month - 1, 1)))} ${day}, ${isoDate[1]}`
      : trimmed;
  }
  if (longDate) {
    return `${longDate[1].slice(0, 3)} ${longDate[2]}, ${longDate[3]}`;
  }

  return trimmed;
}

function displayQuantity(quantity?: number | null): string {
  return quantity === undefined || quantity === null || !Number.isFinite(quantity) ? "N/A" : quantity.toLocaleString();
}

function displayHistoryQuantity(quantity?: number | null): string {
  if (quantity === undefined || quantity === null || !Number.isFinite(quantity)) {
    return "N/A";
  }

  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 20 }).format(quantity);
}

function displayQuantityDifference(requested: number, received?: number | null): string {
  if (received === undefined || received === null || !Number.isFinite(requested) || !Number.isFinite(received)) {
    return "N/A";
  }

  const requestedParts = exactQuantityParts(requested);
  const receivedParts = exactQuantityParts(received);
  if (!requestedParts || !receivedParts) {
    return "N/A";
  }

  const scale = Math.max(requestedParts.scale, receivedParts.scale);
  const difference = receivedParts.coefficient * (10n ** BigInt(scale - receivedParts.scale))
    - requestedParts.coefficient * (10n ** BigInt(scale - requestedParts.scale));
  const formatted = formatExactQuantity(difference, scale);

  return difference > 0n ? `+${formatted}` : formatted;
}

function exactQuantityParts(value: number): { coefficient: bigint; scale: number } | null {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(value));
  if (!match) {
    return null;
  }

  const fraction = match[3] ?? "";
  let scale = fraction.length - Number(match[4] ?? 0);
  let coefficient = BigInt(`${match[1]}${match[2]}${fraction}`);
  if (scale < 0) {
    coefficient *= 10n ** BigInt(-scale);
    scale = 0;
  }

  return { coefficient, scale };
}

function formatExactQuantity(coefficient: bigint, scale: number): string {
  const negative = coefficient < 0n;
  const digits = (negative ? -coefficient : coefficient).toString().padStart(scale + 1, "0");
  const whole = scale ? digits.slice(0, -scale) : digits;
  const fraction = scale ? digits.slice(-scale).replace(/0+$/, "") : "";
  const groupedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

  return `${negative ? "−" : ""}${groupedWhole}${fraction ? `.${fraction}` : ""}`;
}

function CompactRestockHistoryDetails({ record, onClose }: { record: RestockHistoryRecord; onClose: () => void }) {
  const details = getRestockHistoryDetails(record);
  const hasMaterialInformation = Boolean(details.materialName || details.category);
  const hasQuantityInformation = details.requestedQuantity !== undefined || details.quantityReceived !== undefined;
  const hasDateInformation = Boolean(details.dateRequested || details.finalDate);
  const hasAdditionalInformation = Boolean(
    details.deliveryReference || details.reasonForRestock || details.declineReason || details.cancellationReason,
  );

  return (
    <DialogContent className="w-[calc(100vw-1rem)] sm:!max-w-[680px]">
      <div className="flex items-start justify-between gap-3 pr-7 sm:pr-8">
        <DialogHeader className="min-w-0 flex-1 space-y-1 text-left">
          <DialogTitle className="flex items-center gap-2 text-emerald-800"><History className="h-5 w-5 shrink-0" />Restock Details</DialogTitle>
          <DialogDescription className="break-all">Request ID {details.requestId}</DialogDescription>
        </DialogHeader>
        <RestockHistoryBadge status={details.finalStatus} />
      </div>

      <div className="max-h-[72vh] space-y-4 overflow-y-auto pr-1">
        {hasMaterialInformation && (
          <section className="border-b border-slate-200 pb-4">
            {details.materialName && <h2 className="break-words text-lg font-semibold text-slate-950">{details.materialName}</h2>}
            {details.category && <p className="mt-0.5 break-words text-sm text-muted-foreground">{details.category}</p>}
          </section>
        )}

        {hasQuantityInformation && (
          <section className="grid grid-cols-1 gap-4 border-b border-slate-200 pb-4 sm:grid-cols-2">
            {details.requestedQuantity !== undefined && <CompactHistoryField label="Requested Quantity" value={displayQuantity(details.requestedQuantity)} prominent />}
            {details.quantityReceived !== undefined && <CompactHistoryField label="Quantity Received" value={displayQuantity(details.quantityReceived)} prominent />}
          </section>
        )}

        {hasDateInformation && (
          <section className="grid grid-cols-1 gap-4 border-b border-slate-200 pb-4 sm:grid-cols-2">
            {details.dateRequested && <CompactHistoryField label="Date Requested" value={details.dateRequested} />}
            {details.finalDate && details.finalDateLabel && <CompactHistoryField label={details.finalDateLabel} value={details.finalDate} />}
          </section>
        )}

        {hasAdditionalInformation && (
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {details.deliveryReference && <CompactHistoryField label="Delivery Reference" value={details.deliveryReference} />}
            {details.reasonForRestock && <CompactHistoryField label="Reason for Restock" value={details.reasonForRestock} multiline />}
            {details.declineReason && <CompactHistoryField label="Decline Reason" value={details.declineReason} multiline />}
            {details.cancellationReason && <CompactHistoryField label="Cancellation Reason" value={details.cancellationReason} multiline />}
          </section>
        )}
      </div>

      <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Close</Button></DialogFooter>
    </DialogContent>
  );
}

function CompactHistoryField({ label, value, prominent = false, multiline = false }: { label: string; value: string; prominent?: boolean; multiline?: boolean }) {
  return (
    <div className="min-w-0 space-y-1">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className={`${multiline ? "whitespace-pre-wrap break-words" : "break-words"} ${prominent ? "text-lg font-semibold tabular-nums text-slate-950" : "text-sm font-medium text-slate-800"}`}>{value}</div>
    </div>
  );
}
