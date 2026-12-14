import React, { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { DarbcoLayout, NotificationBellSlot } from "../darbco-layout";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "../ui/card";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { RadioGroup, RadioGroupItem } from "../ui/radio-group";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { Textarea } from "../ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "../ui/dialog";
import { DateInput } from "../ui/date-input";
import { Checkbox } from "../ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import {
  LayoutDashboard, Boxes, ArrowDownCircle, ArrowUpCircle, CreditCard, History,
  FileBarChart2, AlertTriangle, Package, TrendingUp, Plus, Minus, Search, Edit, Eye,
  Trash2, XCircle, ChevronLeft, ChevronRight, ChevronDown, Check, CheckCircle2, Upload, Loader2, ShoppingCart, Receipt, Banknote,
} from "lucide-react";
import { User } from "../types";
import { toast } from "sonner";
import { useAppData } from "../../lib/app-data-context";
import { RestockHistory, type RestockHistoryRecord } from "../restock-history";
import { adjustInventoryItem, cancelRestockRequest, confirmRestockDelivery, createInventoryItem, createRestockRequest, createRestockRequests, createSalesCheckout, fetchAppData, releaseInventoryItem, returnBorrowedMaterial, stockInInventoryBatch, updateInventoryItem, updateInventoryItemStatus, updateRestockRequest, type AppNotification } from "../../lib/api";
import { addDaysSystemDate, currentSystemTime, databaseDateKey, formatDatabaseDateTime, formatSystemDate, formatSystemDateTime, todaySystemDate } from "../../lib/date-time";
import { usePersistentState } from "../../lib/use-persistent-state";
import { BeneficiaryOption, buildActiveBeneficiaryOptions } from "../../lib/beneficiary-options";
import { resolveRestockMaterialName } from "../../lib/restock-material-name";
import { getRestockLinkedCurrentStock } from "../../lib/restock-current-stock";
import { canAddRestockRequestRow, getRestockMaterialOptionsForRow, hasAvailableRestockMaterials } from "../../lib/restock-material-options";
import { getRestockHistoryStatus, getRestockRequestsForManagementTab, getRestockStatusDisplayLabel, type RestockManagementTab } from "../../lib/restock-workflow-display";
import {
  buildCreditReceiptRows,
  filterSalesTransactionsByPaymentMethod,
  getSalesTransactionItemCount,
  mapLegacySalesHistoryDetails,
  mapSalesReceiptDetails,
  normalizeCreditTransactionRows,
  type CreditDeductionDisplayRecord,
  type CreditReceiptItemRecord,
  type CreditTransactionDisplayRecord,
  type SalesTransactionDetails,
} from "../../lib/sales-transactions";
import {
  addSalesCartItemOnce,
  adjustSalesCartItemQuantity,
  createEmptySalesCartDraft,
  findInvalidSalesCartLine,
  getAvailableSalesItems,
  isValidSalesCartQuantity,
  readSalesCartDraft,
  reconcileSalesCartWithInventory,
  setSalesCartItemQuantity,
  writeSalesCartDraft,
  type SalesCartDraft,
  type SalesCustomerType,
  type SalesPaymentMethod,
  type SalesTransactionFilter,
} from "../../lib/sales-cart";
import {
  formatStockQuantityChange,
  getStockMovementDisplay,
  getStockQuantityDirection,
  matchesStockHistorySearch,
  parseOptionalStockHistoryNumber,
  type StockMovementTone,
} from "../../lib/stock-history-display";
import { getNegativeNumericTextClass } from "../../lib/numeric-value-display";
import {
  createInventoryClientId,
  getInventoryExpirationDateError,
  getInventoryCategoryNameError,
  getInventoryOnHandLabel,
  getInventoryStatusLabel,
  getSelectableInventoryCategories,
  getInventoryReceivedDateError,
  getInventoryItemsEmptyStateMessage,
  isInventoryItemListResponse,
  mapInventoryItem,
  normalizeInventoryCategoryName,
  refreshInventoryReceivedDateDefault,
  type InventoryItem,
} from "../../lib/inventory-items";

interface Props { user: User; onLogout: () => void }

const NAV = [
  { id: "dashboard", label: "Dashboard", icon: <LayoutDashboard className="h-4 w-4" /> },
  { id: "items", label: "Inventory Items", icon: <Boxes className="h-4 w-4" /> },
  { id: "sales", label: "Sales", icon: <ShoppingCart className="h-4 w-4" /> },
  { id: "restock", label: "Restock Management", icon: <FileBarChart2 className="h-4 w-4" /> },
  { id: "history", label: "Stock History", icon: <History className="h-4 w-4" /> },
];

export function InventoryBookkeeperDashboard({ user, onLogout }: Props) {
  const { data, loading, error } = useAppData();
  const [active, setActive] = usePersistentState("darbco.inventoryBookkeeper.active", "dashboard");
  const [restockTab, setRestockTab] = useState<RestockManagementTab>(() => active === "restock-history" ? "history" : "pending-approval");
  const [items, setItems] = useState<InventoryItem[]>(seedItems);
  const [creditRows, setCreditRows] = useState<CreditRow[]>(credits);
  const [borrowedRows, setBorrowedRows] = useState<BorrowedMaterialRow[]>(borrowedMaterials);
  const [historyRows, setHistoryRows] = useState<StockHistoryRow[]>(stockHistory);
  const [salesReceiptRows, setSalesReceiptRows] = useState<SalesReceipt[]>([]);
  const [restockRows, setRestockRows] = useState<RestockRequest[]>(initialRestockRequests(user.name));
  const [openCreditLedgerRequest, setOpenCreditLedgerRequest] = useState(false);
  const [notificationRequestId, setNotificationRequestId] = useState<number | null>(null);
  const [suggestedRestockItemId, setSuggestedRestockItemId] = useState<string | null>(null);
  const [deliveringRestockRequest, setDeliveringRestockRequest] = useState<RestockRequest | null>(null);
  const [deliveryCurrentStock, setDeliveryCurrentStock] = useState<{
    requestId: string;
    status: "loading" | "available" | "unavailable";
    value: number | null;
  }>({ requestId: "", status: "loading", value: null });
  const [savingRestockDelivery, setSavingRestockDelivery] = useState(false);
  const [salesDraft, setSalesDraft] = useState<SalesCartDraft<InventoryItem>>(() => {
    if (typeof window === "undefined") {
      return createEmptySalesCartDraft<InventoryItem>();
    }

    try {
      return readSalesCartDraft<InventoryItem>(window.sessionStorage, user.id);
    } catch {
      return createEmptySalesCartDraft<InventoryItem>();
    }
  });
  const beneficiaries = buildProductionBeneficiaryOptions(data);

  useLayoutEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    writeSalesCartDraft(window.sessionStorage, user.id, salesDraft);
  }, [salesDraft, user.id]);

  const handleConfirmRestockDelivery = async (quantityReceived: number, deliveryReference: string) => {
    if (!deliveringRestockRequest || savingRestockDelivery) return;
    if (deliveringRestockRequest.status !== "Approved") {
      toast.error("Only approved restock requests can be confirmed as delivered.");
      return;
    }

    setSavingRestockDelivery(true);
    try {
      const saved = await confirmRestockDelivery(deliveringRestockRequest.dbId ?? deliveringRestockRequest.id, {
        quantity_received: quantityReceived,
        delivery_reference: deliveryReference,
        user_id: currentUserId(user),
        user_name: user.name,
      });
      const mapped = {
        ...mapRestockRequest(saved),
        actualQuantityReceived: quantityReceived,
        deliveryReference,
        finalizedAt: saved.delivery_at ?? todayInputDate(),
      };
      setRestockRows((current) => current.map((request) => request.id === deliveringRestockRequest.id ? mapped : request));
      setItems((current) => current.map((item) => {
        const sameItem = deliveringRestockRequest.itemDbId
          ? Number(inventoryRecordId(item)) === deliveringRestockRequest.itemDbId
          : item.name === deliveringRestockRequest.material;
        return sameItem ? { ...item, onHand: item.onHand + quantityReceived, updated: todayInputDate() } : item;
      }));
      toast.success("Delivery confirmed and inventory stock updated");
      setDeliveringRestockRequest(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to confirm delivery.");
    } finally {
      setSavingRestockDelivery(false);
    }
  };

  const openRestockDelivery = (requestId: string) => {
    const request = restockRows.find((item) => item.id === requestId);
    if (request?.status === "Approved") {
      setDeliveryCurrentStock({ requestId: request.id, status: "loading", value: null });
      setDeliveringRestockRequest(request);
    }
  };

  useEffect(() => {
    if (isInventoryItemListResponse(data?.inventoryItems)) {
      setItems(data.inventoryItems.map(mapInventoryItem));
    }
  }, [data?.inventoryItems]);

  useEffect(() => {
    if (data?.stockTransactions?.length) {
      setHistoryRows(data.stockTransactions.map(mapStockTransaction));
    }
  }, [data?.stockTransactions]);

  useEffect(() => {
    if (data?.salesReceipts) {
      setSalesReceiptRows(data.salesReceipts.map(mapSalesReceipt));
    }
  }, [data?.salesReceipts]);

  useEffect(() => {
    if (data?.borrowedMaterials?.length) {
      setBorrowedRows(data.borrowedMaterials.map(mapBorrowedMaterial));
    }
  }, [data?.borrowedMaterials]);

  useEffect(() => {
    if (data?.creditTransactions?.length) {
      setCreditRows(data.creditTransactions.map(mapCreditTransaction));
    }
  }, [data?.creditTransactions]);

  useEffect(() => {
    if (Array.isArray(data?.restockRequests)) {
      setRestockRows(data.restockRequests.map(mapRestockRequest));
    }
  }, [data?.restockRequests]);

  useEffect(() => {
    const request = deliveringRestockRequest;
    if (!request) {
      return;
    }

    let isCurrentRequest = true;
    setDeliveryCurrentStock({ requestId: request.id, status: "loading", value: null });

    if (!request.dbId || !request.itemDbId) {
      setDeliveryCurrentStock({ requestId: request.id, status: "unavailable", value: null });
      return () => {
        isCurrentRequest = false;
      };
    }

    fetchAppData("inventory_bookkeeper")
      .then((latestData) => {
        if (!isCurrentRequest) {
          return;
        }

        const currentStock = getRestockLinkedCurrentStock(
          Array.isArray(latestData.restockRequests) ? latestData.restockRequests : [],
          request.dbId,
          request.itemDbId,
        );

        setDeliveryCurrentStock({
          requestId: request.id,
          status: currentStock === null ? "unavailable" : "available",
          value: currentStock,
        });
      })
      .catch(() => {
        if (isCurrentRequest) {
          setDeliveryCurrentStock({ requestId: request.id, status: "unavailable", value: null });
        }
      });

    return () => {
      isCurrentRequest = false;
    };
  }, [deliveringRestockRequest]);

  useEffect(() => {
    if (active === "released") {
      setActive("sales");
    } else if (active === "restock-history") {
      setRestockTab("history");
      setActive("restock");
    } else if (active === "cash" || active === "credit") {
      setActive("sales");
    }
  }, [active, setActive]);

  const openNotificationDestination = (notification: AppNotification) => {
    if (!notification.type.endsWith("RestockRequestDecision")) return;

    const requestId = Number(notification.data.restock_request_id);
    const status = notification.data.status === "Rejected" || notification.data.status === "Returned"
      ? "Returned"
      : notification.data.status === "Approved" ? "Approved" : null;
    if (!Number.isSafeInteger(requestId) || requestId <= 0 || !status) return;

    const matchingRequest = restockRows.some((request) => request.dbId === requestId);
    if (!matchingRequest) {
      setRestockTab("history");
      setActive("restock");
      return;
    }

    setRestockRows((current) => current.map((request) => request.dbId === requestId
      ? {
          ...request,
          status,
          finalizedAt: typeof notification.data.decided_at === "string" ? notification.data.decided_at : request.finalizedAt,
          reviewNotes: typeof notification.data.review_notes === "string" ? notification.data.review_notes : request.reviewNotes,
        }
      : request));
    setNotificationRequestId(requestId);
    setRestockTab(status === "Approved" ? "awaiting-delivery" : "history");
    setActive("restock");
  };

  return (
    <DarbcoLayout user={user} onLogout={onLogout} navItems={NAV} active={active} onChange={setActive} onNotificationNavigate={openNotificationDestination}>
      {active === "dashboard" && (
        <Dashboard
          goTo={setActive}
          items={items}
          credits={creditRows}
          history={historyRows}
          restockRequests={restockRows}
          dataLoading={loading || (!data && !error)}
          dataError={error}
          onRestockSuggestion={(itemId) => {
            setSuggestedRestockItemId(itemId);
            setActive("restock");
          }}
          onViewLedger={() => {
            setOpenCreditLedgerRequest(true);
            setActive("sales");
          }}
        />
      )}
      {active === "items" && (
        <InventoryItems
          items={items}
          setItems={setItems}
          setHistory={setHistoryRows}
          user={user}
          loading={loading || (!data && !error)}
          error={error || (data && !isInventoryItemListResponse(data.inventoryItems) ? "Inventory item data response was invalid." : "")}
        />
      )}
      {active === "sales" && (
        <SalesPos
          items={items}
          setItems={setItems}
          credits={creditRows}
          setCredits={setCreditRows}
          setHistory={setHistoryRows}
          history={historyRows}
          salesReceipts={salesReceiptRows}
          setSalesReceipts={setSalesReceiptRows}
          user={user}
          beneficiaries={beneficiaries}
          draft={salesDraft}
          setDraft={setSalesDraft}
          openCreditLedgerRequest={openCreditLedgerRequest}
          onCreditLedgerRequestHandled={() => setOpenCreditLedgerRequest(false)}
        />
      )}
      {active === "credit" && <CreditTransactions credits={creditRows} setCredits={setCreditRows} salesReceipts={salesReceiptRows} user={user} />}
      {active === "cash" && <CashTransactions history={historyRows} salesReceipts={salesReceiptRows} items={items} />}
      {active === "history" && <StockHistory history={historyRows} />}
      {(active === "restock" || active === "restock-history") && (
        <RestockRequests
          user={user}
          items={items}
          setItems={setItems}
          requests={restockRows}
          setRequests={setRestockRows}
          suggestedItemId={suggestedRestockItemId}
          onSuggestionHandled={() => setSuggestedRestockItemId(null)}
          openRequestId={notificationRequestId}
          onNotificationRequestOpened={() => setNotificationRequestId(null)}
          onConfirmDelivery={openRestockDelivery}
          selectedTab={restockTab}
          onTabChange={setRestockTab}
        />
      )}
      <ConfirmRestockDeliveryDialog
        request={deliveringRestockRequest}
        currentStock={deliveryCurrentStock.requestId === deliveringRestockRequest?.id ? deliveryCurrentStock.value : null}
        currentStockLoading={deliveryCurrentStock.requestId !== deliveringRestockRequest?.id || deliveryCurrentStock.status === "loading"}
        saving={savingRestockDelivery}
        onOpenChange={(open) => !open && !savingRestockDelivery && setDeliveringRestockRequest(null)}
        onConfirm={handleConfirmRestockDelivery}
      />
    </DarbcoLayout>
  );
}

function Dashboard({ goTo, items, credits, history, restockRequests, dataLoading, dataError, onRestockSuggestion, onViewLedger }: {
  goTo: (page: string) => void;
  items: InventoryItem[];
  credits: CreditRow[];
  history: StockHistoryRow[];
  restockRequests: RestockRequest[];
  dataLoading: boolean;
  dataError: string;
  onRestockSuggestion: (itemId: string) => void;
  onViewLedger: () => void;
}) {
  const [movementFilter, setMovementFilter] = useState<"all" | "stock-in" | "releases">("all");
  const activeItems = items.filter((item) => item.active !== false);
  const dashboardLowStockItems = activeItems
    .filter((item) => deriveStatus(item) === "Low Stock" || deriveStatus(item) === "Out of Stock")
    .sort((a, b) => getStockLevelRatio(a) - getStockLevelRatio(b));
  const outOfStockItems = activeItems.filter((item) => deriveStatus(item) === "Out of Stock");
  const outstandingCredits = credits.filter((credit) => Number.isFinite(credit.remaining) && credit.remaining > 0);
  const pendingRestockRequests = restockRequests.filter((request) => request.status === "Pending");
  const outstandingBeneficiaryCount = new Set(outstandingCredits.map((credit) => credit.beneficiaryId || beneficiaryAccountId(credit.beneficiary))).size;
  const outstandingBalance = outstandingCredits.reduce((total, credit) => total + Math.round(credit.remaining * 100), 0) / 100;
  const uniqueMovementHistory = getUniqueDashboardMovements(history);
  const recentMovements = uniqueMovementHistory
    .filter((row) => movementFilter === "all"
      || (movementFilter === "stock-in" ? row.type === "Stock In" : isDashboardRelease(row)))
    .slice(0, 5);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="flex items-center gap-2"><LayoutDashboard className="h-6 w-6 text-emerald-700" />Inventory Dashboard</h1>
        <div className="flex items-center gap-3 text-sm text-muted-foreground"><span>{formatSystemDate()}</span><NotificationBellSlot /></div>
      </div>

      <section aria-label="Inventory summary" className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="grid grid-cols-2 divide-x divide-y divide-slate-200 md:grid-cols-4 md:divide-y-0">
          <InventorySummaryMetric
            icon={<Package className="h-5 w-5" />}
            label="Total Inventory Items"
            value={dataLoading ? "—" : String(activeItems.length)}
            detail="Active materials"
            tone="emerald"
            onClick={() => goTo("items")}
          />
          <InventorySummaryMetric
            icon={<AlertTriangle className="h-5 w-5" />}
            label="Low Stock Items"
            value={dataLoading ? "—" : String(dashboardLowStockItems.length)}
            detail="Reorder needed"
            tone="amber"
            onClick={() => goTo("items")}
          />
          <InventorySummaryMetric
            icon={<AlertTriangle className="h-5 w-5" />}
            label="Out of Stock"
            value={dataLoading ? "—" : String(outOfStockItems.length)}
            detail="Critical items"
            tone="red"
            onClick={() => goTo("items")}
          />
          <InventorySummaryMetric
            icon={<FileBarChart2 className="h-5 w-5" />}
            label="Pending Restock Requests"
            value={dataLoading ? "—" : String(pendingRestockRequests.length)}
            detail="Awaiting approval"
            tone="violet"
            onClick={() => goTo("restock")}
          />
        </div>
      </section>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(18rem,3fr)]">
        <section className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-white p-4 sm:p-5" aria-labelledby="restock-recommendations-title">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <h2 id="restock-recommendations-title" className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="h-4 w-4 text-amber-600" />Restock Recommendations
            </h2>
            <Button type="button" variant="link" className="h-auto px-0 py-1 text-emerald-700" onClick={() => goTo("restock")}>View requests</Button>
          </div>
          {dataError && !dataLoading ? (
            <p className="py-4 text-sm text-rose-700">{dataError}</p>
          ) : dataLoading ? (
            <p className="py-4 text-sm text-muted-foreground">Loading inventory items…</p>
          ) : dashboardLowStockItems.length === 0 ? (
            <p className="rounded-md bg-slate-50 px-3 py-4 text-sm text-muted-foreground">All inventory items have sufficient stock.</p>
          ) : (
            <div className="rounded-md border border-amber-200/80 bg-amber-50/50 p-2 sm:p-3">
              <div className="divide-y divide-amber-200/70 xl:hidden">
                {dashboardLowStockItems.map((item) => {
                  const isOutOfStock = deriveStatus(item) === "Out of Stock";
                  return (
                    <div key={item.id} className="py-3 first:pt-1 last:pb-1">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <span className="min-w-0 break-words font-medium">{item.name}</span>
                        <Button type="button" size="sm" className="h-8 shrink-0 bg-emerald-600 px-3 text-white hover:bg-emerald-700" onClick={() => onRestockSuggestion(item.id)}>Create Request</Button>
                      </div>
                      <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-amber-200/60 pt-2 text-xs sm:gap-4">
                        <div className="min-w-0">
                          <dt className="leading-4 text-muted-foreground">Current Stock</dt>
                          <dd className={isOutOfStock ? "mt-1 break-words font-semibold text-rose-700" : "mt-1 break-words font-semibold text-amber-700"}>{item.onHand} {item.unit}</dd>
                        </div>
                        <div className="min-w-0">
                          <dt className="leading-4 text-muted-foreground">Minimum Stock</dt>
                          <dd className="mt-1 break-words font-medium text-slate-700">{getMinimumStock(item)} {item.unit}</dd>
                        </div>
                        <div className="min-w-0">
                          <dt className="leading-4 text-muted-foreground">Suggested Restock Quantity</dt>
                          <dd className="mt-1 break-words font-semibold text-amber-800">{getSuggestedRestockQuantity(item)} {item.unit}</dd>
                        </div>
                      </dl>
                    </div>
                  );
                })}
              </div>
              <div className="hidden overflow-x-auto xl:block">
              <Table className="min-w-[650px] table-fixed">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="h-10 w-[30%] pl-2">Material Name</TableHead>
                    <TableHead className="h-10 w-[18%]">Current Stock</TableHead>
                    <TableHead className="h-10 w-[18%]">Minimum Stock</TableHead>
                    <TableHead className="h-10 w-[20%]">Suggested Restock Quantity</TableHead>
                    <TableHead className="h-10 w-[14%] pr-2 text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {dashboardLowStockItems.map((item) => {
                    const isOutOfStock = deriveStatus(item) === "Out of Stock";
                    return (
                      <TableRow key={item.id} className="border-amber-200/70 hover:bg-amber-100/40">
                        <TableCell className="break-words py-3 pl-2 font-medium">{item.name}</TableCell>
                        <TableCell className={isOutOfStock ? "whitespace-nowrap py-3 font-medium text-rose-700" : "whitespace-nowrap py-3 font-medium text-amber-700"}>
                          {item.onHand} {item.unit}
                        </TableCell>
                        <TableCell className="whitespace-nowrap py-3 text-slate-600">{getMinimumStock(item)} {item.unit}</TableCell>
                        <TableCell className="whitespace-nowrap py-3 font-semibold text-amber-800">{getSuggestedRestockQuantity(item)} {item.unit}</TableCell>
                        <TableCell className="py-3 pr-2 text-right">
                          <Button type="button" size="sm" className="h-8 bg-emerald-600 px-2 text-white hover:bg-emerald-700 sm:px-3" onClick={() => onRestockSuggestion(item.id)}>Create Request</Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              </div>
            </div>
          )}
        </section>

        <section className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-white p-4 sm:p-5" aria-labelledby="outstanding-material-credits-title">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <h2 id="outstanding-material-credits-title" className="flex items-center gap-2 font-semibold">
              <CreditCard className="h-4 w-4 text-amber-700" />Outstanding Material Credits
            </h2>
            <Button type="button" variant="link" className="h-auto px-0 py-1 text-emerald-700" onClick={onViewLedger}>View Ledger</Button>
          </div>
          {dataError && !dataLoading ? (
            <p className="text-sm text-rose-700">{dataError}</p>
          ) : dataLoading ? (
            <p className="text-sm text-muted-foreground">Loading credit balances…</p>
          ) : outstandingCredits.length === 0 ? (
            <p className="rounded-md border border-dashed border-slate-200 bg-slate-50 px-3 py-3 text-sm text-muted-foreground">No outstanding credit transactions.</p>
          ) : (
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              <div className="border-l-2 border-emerald-200 pl-3">
                <dt className="text-xs leading-5 text-muted-foreground">Beneficiaries with outstanding credits</dt>
                <dd className="mt-1 text-2xl font-bold tracking-tight text-slate-900">{outstandingBeneficiaryCount}</dd>
              </div>
              <div className="border-l-2 border-amber-300 pl-3">
                <dt className="text-xs leading-5 text-muted-foreground">Total remaining credit balance</dt>
                        <dd className={`mt-1 text-2xl font-bold tracking-tight text-amber-800 ${getNegativeNumericTextClass(outstandingBalance)}`}>{formatDashboardCreditBalance(outstandingBalance)}</dd>
              </div>
            </dl>
          )}
        </section>
      </div>

      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5" aria-labelledby="recent-inventory-movements-title">
        <div className="flex flex-col gap-3 border-b border-slate-200 pb-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 id="recent-inventory-movements-title" className="flex items-center gap-2 font-semibold">
            <History className="h-4 w-4 text-emerald-700" />Recent Inventory Movements
          </h2>
          <div className="flex flex-wrap items-center gap-3">
            <Tabs value={movementFilter} onValueChange={(value) => setMovementFilter(value as "all" | "stock-in" | "releases")}>
              <TabsList aria-label="Filter inventory movements" className="h-9 bg-slate-100 p-1">
                <TabsTrigger value="all" className="h-7 px-3 text-xs">All</TabsTrigger>
                <TabsTrigger value="stock-in" className="h-7 px-3 text-xs">Stock-In</TabsTrigger>
                <TabsTrigger value="releases" className="h-7 px-3 text-xs">Releases</TabsTrigger>
              </TabsList>
            </Tabs>
            <Button type="button" variant="link" className="h-auto px-0 py-1 text-emerald-700" onClick={() => goTo("history")}>View Stock History</Button>
          </div>
        </div>
        {dataError && !dataLoading ? (
          <p className="py-2 text-sm text-rose-700">{dataError}</p>
        ) : dataLoading ? (
          <p className="py-2 text-sm text-muted-foreground">Loading inventory movements…</p>
        ) : (
          <div className="overflow-x-auto">
            <Table className="min-w-[760px] table-fixed">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="h-10 w-[24%]">Date and Time</TableHead>
                  <TableHead className="h-10 w-[25%]">Material Name</TableHead>
                  <TableHead className="h-10 w-[19%]">Activity Type</TableHead>
                  <TableHead className="h-10 w-[14%]">Quantity</TableHead>
                  <TableHead className="h-10 w-[18%]">Reference Number</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recentMovements.length === 0 ? (
                  <TableRow><TableCell colSpan={5} className="h-20 text-center text-muted-foreground">No inventory movements to display.</TableCell></TableRow>
                ) : recentMovements.map((row, index) => {
                  const movement = getStockMovementDisplay(row.type, row.paymentMethod ?? "");
                  return (
                    <TableRow key={row.movementId ?? `${row.ref}-${row.material}-${row.type}-${index}`} className="h-12 hover:bg-slate-50">
                      <TableCell className="break-words text-sm text-slate-600">{row.date}</TableCell>
                      <TableCell className="break-words font-medium">{row.material}</TableCell>
                      <TableCell>
                        <Badge className={stockMovementBadgeClasses[movement.tone]}>{movement.label}</Badge>
                      </TableCell>
                      <TableCell className={row.qty > 0 ? "break-words font-semibold text-emerald-700" : row.qty < 0 ? "break-words font-semibold text-red-700" : "break-words text-slate-600"}>
                        {formatStockQuantityChange(row.qty, row.unit, row.quantityRecorded !== false)}
                      </TableCell>
                      <TableCell className="break-all font-mono text-xs text-slate-600">{row.ref}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
    </div>
  );
}

function InventorySummaryMetric({ icon, label, value, detail, tone, onClick }: { icon: React.ReactNode; label: string; value: string; detail: string; tone: "emerald" | "amber" | "red" | "violet"; onClick: () => void }) {
  const iconTone = {
    emerald: "bg-emerald-100 text-emerald-700",
    amber: "bg-amber-100 text-amber-700",
    red: "bg-rose-100 text-rose-700",
    violet: "bg-violet-100 text-violet-700",
  }[tone];
  const valueTone = tone === "red" ? "text-rose-700" : tone === "amber" ? "text-amber-700" : tone === "violet" ? "text-violet-700" : "text-emerald-800";

  return (
    <button type="button" onClick={onClick} className="flex min-w-0 items-center gap-3 p-3 text-left transition-colors hover:bg-slate-50 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-600 sm:gap-4 sm:p-4">
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${iconTone}`} aria-hidden="true">{icon}</span>
      <span className="min-w-0">
        <span className="block text-xs leading-4 text-muted-foreground">{label}</span>
        <span className={`mt-0.5 block text-2xl font-bold leading-none tracking-tight tabular-nums sm:text-3xl ${valueTone}`}>{value}</span>
        <span className="mt-0.5 block text-xs leading-4 text-muted-foreground">{detail}</span>
      </span>
    </button>
  );
}

function getUniqueDashboardMovements(rows: StockHistoryRow[]): StockHistoryRow[] {
  const seenMovements = new Set<string>();

  return rows
    .filter((row) => {
      const movementKey = row.movementId
        ? `movement:${row.movementId}`
        : [row.ref, row.material, row.type, row.qty, row.unit, row.date].join("|");
      if (seenMovements.has(movementKey)) {
        return false;
      }
      seenMovements.add(movementKey);
      return true;
    })
    .sort((left, right) => getDashboardMovementTimestamp(right) - getDashboardMovementTimestamp(left));
}

function getDashboardMovementTimestamp(row: StockHistoryRow): number {
  const dateValue = row.recordedAt || row.date;
  const parsed = Date.parse(dateValue);
  if (Number.isFinite(parsed)) {
    return parsed;
  }

  const normalized = Date.parse(dateValue.replace(/\s+at\s+/i, " "));
  return Number.isFinite(normalized) ? normalized : 0;
}

function isDashboardRelease(row: StockHistoryRow): boolean {
  return row.qty < 0 || ["Direct Release", "Credit Issued", "Release", "Borrowed Material", "Internal Use", "Sale", "Stock Out", "Stock Out (Expired)", "Stock Out — Expired"].includes(row.type);
}

function formatDashboardCreditBalance(value: number): string {
  return new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}

const seedItems: InventoryItem[] = [];

function buildProductionBeneficiaryOptions(data: any): BeneficiaryOption[] {
  return buildActiveBeneficiaryOptions(data?.beneficiaries ?? []);
}

interface SalesReceiptItem {
  id?: number;
  inventory_item_id: number;
  item_name: string;
  category: string;
  quantity: number;
  unit: string;
  unit_price: number;
  total_amount: number;
  updated_balance?: number;
}

interface SalesReceipt {
  id: number;
  receipt_no: string;
  beneficiary_id?: number | null;
  beneficiary_code?: string | null;
  customer_name: string;
  payment_method: "Cash" | "Beneficiary Credit";
  total_amount: number;
  cash_payment: number;
  credit_amount: number;
  remaining_balance: number;
  processed_by: string;
  actual_processed_by?: string;
  transaction_at: string;
  items: SalesReceiptItem[];
}

function mapSalesReceipt(row: any): SalesReceipt {
  return {
    id: Number(row.id),
    receipt_no: String(row.receipt_no ?? ""),
    beneficiary_id: row.beneficiary_id ? Number(row.beneficiary_id) : null,
    beneficiary_code: row.beneficiary_code ?? "",
    customer_name: row.customer_name ?? "",
    payment_method: row.payment_method ?? (Number(row.credit_amount) > 0 ? "Beneficiary Credit" : "Cash"),
    total_amount: Number(row.total_amount ?? 0),
    cash_payment: Number(row.cash_payment ?? 0),
    credit_amount: Number(row.credit_amount ?? 0),
    remaining_balance: Number(row.remaining_balance ?? 0),
    processed_by: row.processed_by ?? "Inventory Bookkeeper",
    actual_processed_by: row.processed_by ?? "",
    transaction_at: String(row.transaction_at ?? row.created_at ?? ""),
    items: (row.items ?? []).map((item: any) => ({
      id: Number(item.id) || undefined,
      inventory_item_id: Number(item.inventory_item_id ?? 0),
      item_name: item.item_name ?? "",
      category: item.category ?? "",
      quantity: Number(item.quantity ?? 0),
      unit: item.unit ?? "",
      unit_price: Number(item.unit_price ?? 0),
      total_amount: Number(item.total_amount ?? 0),
      updated_balance: item.updated_balance === undefined ? undefined : Number(item.updated_balance),
    })),
  };
}

function salesReceiptHistoryRow(receipt: SalesReceipt): StockHistoryRow {
  const itemNames = receipt.items.map((item) => item.item_name).join(", ");
  return {
    movementId: `receipt:${receipt.id}`,
    recordedAt: receipt.transaction_at,
    date: formatDateTime(receipt.transaction_at),
    material: itemNames || `${receipt.items.length} items`,
    type: receipt.payment_method === "Beneficiary Credit" ? "Credit Issued" : "Direct Release",
    qty: -receipt.items.reduce((sum, item) => sum + item.quantity, 0),
    unit: receipt.items.length === 1 ? receipt.items[0].unit : "items",
    reason: `POS sale to ${receipt.customer_name}. Payment Method: ${receipt.payment_method}; Receipt ${receipt.receipt_no}.`,
    account: receipt.actual_processed_by ?? receipt.processed_by,
    ref: receipt.receipt_no,
    receiptNo: receipt.receipt_no,
    beneficiary: receipt.customer_name,
    category: Array.from(new Set(receipt.items.map((item) => item.category).filter(Boolean))).join(", "),
    unitCost: 0,
    totalAmount: receipt.total_amount,
    paymentMethod: receipt.payment_method,
    items: receipt.items,
  };
}

function mapStockTransaction(row: any): StockHistoryRow {
  const type = String(row.type ?? row.transaction_type ?? "");
  const recordedAt = String(row.txn_at ?? row.transaction_at ?? row.created_at ?? "");
  const recordedQuantity = parseOptionalStockHistoryNumber(row.quantity);
  const quantity = recordedQuantity ?? 0;
  const unitCost = Number(row.unit_cost ?? 0);
  const reason = row.reason ?? "";
  const signedQuantity = getStockQuantityDirection(type, reason) * Math.abs(quantity);
  const previousBalance = parseOptionalStockHistoryNumber(row.previous_balance);
  const updatedBalance = parseOptionalStockHistoryNumber(row.updated_balance);

  return {
    movementId: row.id == null ? undefined : `stock:${row.id}`,
    recordedAt: recordedAt || undefined,
    date: formatDateTime(recordedAt || todayInputDate()),
    material: row.material ?? row.material_name ?? row.name ?? `Item #${row.inventory_item_id ?? row.item_id ?? ""}`,
    type,
    qty: signedQuantity,
    unit: row.unit ?? "",
    reason,
    account: row.user_name ?? row.created_by ?? "Inventory Bookkeeper",
    ref: row.reference_no ?? `TXN-${row.id}`,
    receiptNo: row.receipt_no ?? undefined,
    beneficiary: row.beneficiary_name ?? row.beneficiary ?? "",
    category: row.category ?? "",
    unitCost,
    totalAmount: Math.abs(quantity) * unitCost,
    paymentMethod: inferPaymentMethod(type, reason),
    previousBalance,
    updatedBalance,
    balanceSnapshotsReliable: previousBalance !== undefined && updatedBalance !== undefined,
    quantityRecorded: recordedQuantity !== undefined,
    responsibleStaff: row.user_name ?? row.recorded_by_name ?? undefined,
  };
}

function inferPaymentMethod(type: string, reason: string) {
  if (type === "Credit Issued") return "Beneficiary Credit";
  const match = String(reason).match(/Payment Method:\s*([^.;]+)/i);
  if (match?.[1]) return match[1].trim();
  if (type === "Direct Release") return "Cash";
  return "";
}

function mapBorrowedMaterial(row: any): BorrowedMaterialRow {
  return {
    dbId: Number(row.id) || undefined,
    id: String(row.borrow_no ?? row.id),
    slipNo: String(row.release_reference_no ?? row.borrow_no ?? ""),
    borrower: row.borrower ?? "",
    materialId: String(row.material_code ?? row.inventory_item_id ?? ""),
    material: row.material_name ?? "",
    qtyBorrowed: Number(row.qty_borrowed ?? 0),
    qtyReturned: Number(row.qty_returned ?? 0),
    dateBorrowed: String(row.date_borrowed ?? "").slice(0, 10),
    expectedReturnDate: String(row.expected_return_date ?? "").slice(0, 10),
    actualReturnDate: row.actual_return_date ? String(row.actual_return_date).slice(0, 10) : "",
    unit: row.unit ?? "",
    status: row.status ?? "Borrowed",
    notes: row.notes ?? "",
  };
}

function mapCreditTransaction(row: any): CreditRow {
  return {
    dbId: Number(row.id) || undefined,
    receipt: String(row.receipt_no ?? row.credit_no ?? row.id),
    creditNo: String(row.credit_no ?? row.id),
    date: formatCreditTransactionTime(row.created_at ?? row.credit_date ?? todayInputDate()),
    beneficiary: row.beneficiary_name ?? "",
    beneficiaryId: row.beneficiary_account_id ?? beneficiaryAccountId(row.beneficiary_name ?? ""),
    material: resolveRestockMaterialName(row),
    qty: Number(row.quantity ?? 0),
    unit: row.unit ?? "",
    unitCost: Number(row.unit_cost ?? 0),
    amount: Number(row.amount ?? 0),
    remaining: Number(row.remaining_balance ?? 0),
    status: row.status ?? "Pending",
    slip: row.release_reference_no ?? "",
    deductionHistory: (row.deductions ?? []).map((deduction: any) => ({
      date: formatDateLabel(String(deduction.deduction_date ?? deduction.created_at ?? todayInputDate()).slice(0, 10)),
      amount: Number(deduction.amount ?? 0),
      recordedBy: deduction.recorded_by_name ?? "Payroll Personnel",
    })),
  };
}

function formatCreditTransactionTime(value: string | null | undefined) {
  if (!value) return formatDateTime(todayInputDate());
  const text = String(value);
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
  if (!match) return formatDatabaseDateTime(text);
  const [, year, month, day, hour = "00", minute = "00"] = match;
  const date = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  return date.toLocaleString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function mapRestockRequest(row: any): RestockRequest {
  const storedStatus = row.status ?? "Pending";
  return {
    dbId: Number(row.id) || undefined,
    itemDbId: Number(row.item_id ?? row.inventory_item_id) || undefined,
    id: String(row.request_no ?? row.id),
    dateRequested: formatDateLabel(databaseDateKey(row.requested_at ?? row.created_at ?? todayInputDate())),
    material: resolveRestockMaterialName(row),
    category: row.category ?? row.inventory_category ?? "Not specified",
    current: Number(row.current_quantity ?? 0),
    minimumStock: row.minimum_stock_at_request == null ? undefined : Number(row.minimum_stock_at_request),
    currentAtRequest: row.current_quantity_at_request == null ? null : Number(row.current_quantity_at_request),
    minimumStockAtRequest: row.minimum_stock_at_request == null ? null : Number(row.minimum_stock_at_request),
    requested: Number(row.requested_quantity ?? row.quantity ?? 0),
    reason: row.reason ?? "",
    requestedBy: row.requested_by_name ?? row.user_name ?? "Inventory Bookkeeper",
    status: storedStatus,
    priority: String(row.priority ?? "normal").toLowerCase() === "urgent" ? "Urgent" : "Normal",
    notes: row.notes ?? "",
    reviewedBy: row.reviewed_by_name ?? "",
    finalizedAt: row.delivery_at ?? row.reviewed_at ?? row.updated_at ?? "",
    reviewNotes: row.review_notes ?? "",
    managerDecision: storedStatus === "Rejected" || storedStatus === "Returned" ? {
      decision: "Returned",
      returnedBy: row.reviewed_by_name ?? "",
      dateReturned: row.reviewed_at ? formatDatabaseDateTime(row.reviewed_at, { second: "2-digit" }) : "",
      reason: row.review_notes ?? "",
    } : undefined,
    actualQuantityReceived: row.quantity_received === null || row.quantity_received === undefined ? null : Number(row.quantity_received),
    deliveryReference: row.delivery_reference ?? "",
    deliveryNotes: row.delivery_notes ?? "",
  };
}

function inventoryRecordId(item: InventoryItem) {
  return item.dbId ?? item.id;
}

function findPendingRestockRequest(
  requests: RestockRequest[],
  item: Pick<InventoryItem, "dbId" | "id" | "name"> | Pick<RestockRequest, "itemDbId" | "material"> | undefined,
) {
  if (!item) return null;
  const itemDbId = "itemDbId" in item ? item.itemDbId : Number(inventoryRecordId(item));
  const itemName = "material" in item ? item.material : item.name;
  const normalizedName = itemName.trim().toLowerCase();

  return requests.find((request) => {
    if (request.status !== "Pending") return false;
    if (typeof itemDbId === "number" && Number.isFinite(itemDbId) && request.itemDbId === itemDbId) return true;
    return !!normalizedName && request.material.trim().toLowerCase() === normalizedName;
  }) ?? null;
}

function currentUserId(user: User) {
  const id = Number(user.id);
  return Number.isFinite(id) ? id : undefined;
}

function generateStockInReference(dateValue = todayInputDate()) {
  const datePart = dateValue.replaceAll("-", "");
  const timePart = currentSystemTime().replaceAll(":", "");

  return `STIN-${datePart}-${timePart}`;
}

function generateReleaseSlip(dateValue = todayInputDate()) {
  const datePart = dateValue.replaceAll("-", "");
  const timePart = currentSystemTime().replaceAll(":", "");

  return `RS-${datePart}-${timePart}`;
}

function generateAdjustmentReference(dateValue = todayInputDate()) {
  const datePart = dateValue.replaceAll("-", "");
  const timePart = currentSystemTime().replaceAll(":", "");

  return `ADJ-${datePart}-${timePart}`;
}

function deriveStatus(i: InventoryItem): "OK" | "Low Stock" | "Out of Stock" {
  if (i.onHand <= 0) return "Out of Stock";
  if (i.onHand <= getMinimumStock(i)) return "Low Stock";
  return "OK";
}

function getMinimumStock(item: InventoryItem) {
  return item.minimumStock ?? 20;
}

function getStockLevelRatio(item: InventoryItem) {
  const minimum = Math.max(1, getMinimumStock(item));

  return item.onHand / minimum;
}

function getSuggestedRestockQuantity(item: InventoryItem) {
  const minimum = Math.max(0, getMinimumStock(item));
  if (minimum <= 0) return 1;

  return Math.max(1, Math.ceil((minimum * 2) - item.onHand));
}

function getSupplier(item: InventoryItem) {
  return item.supplier?.trim() || "Not specified";
}

function getCreatedAt(item: InventoryItem) {
  return item.createdAt || item.stockDate;
}

function getUpdatedAt(item: InventoryItem) {
  return item.updatedAt || item.stockDate;
}

function getItemCategory(items: InventoryItem[], material: string) {
  return items.find((item) => item.name === material)?.category || "Not specified";
}

function todayInputDate() {
  return todaySystemDate();
}

function addDaysInputDate(value: string, days: number) {
  return addDaysSystemDate(value, days);
}

function InventoryDateInput({ value, onChange, className = "", disabled = false, min, max, ariaInvalid = false }: { value: string; onChange: (value: string) => void; className?: string; disabled?: boolean; min?: string; max?: string; ariaInvalid?: boolean }) {
  const dateValue = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
  return <DateInput value={dateValue} onChange={(event) => onChange(event.target.value)} className={className} disabled={disabled} min={min} max={max} ariaInvalid={ariaInvalid} />;
}

const RELEASED_TYPES = ["Direct Release", "Credit Issued", "Borrowed Material", "Internal Use", "Adjustment"];

function ReleasedMaterialsHistory({ history, items }: { history: StockHistoryRow[]; items: InventoryItem[] }) {
  const [search, setSearch] = useState("");
  const releasedRows = history
    .filter((row) => row.qty < 0 && RELEASED_TYPES.includes(row.type))
    .filter((row) => {
      const query = search.trim().toLowerCase();
      if (!query) return true;
      return `${row.ref} ${row.material} ${row.beneficiary ?? ""} ${row.type}`.toLowerCase().includes(query);
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2"><Receipt className="h-6 w-6 text-emerald-700" />Release Materials</h1>
          <p className="text-muted-foreground">History of all materials removed from inventory stock.</p>
        </div>
        <div className="flex w-full items-center justify-end gap-3 sm:w-auto">
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="h-9 pl-8" placeholder="Search released materials..." value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
        <NotificationBellSlot />
        </div>
      </div>

      <Card>
        <CardContent className="p-4">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Transaction No.</TableHead>
                  <TableHead>Date and Time</TableHead>
                  <TableHead>Beneficiary / Customer</TableHead>
                  <TableHead>Item Name</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead className="text-right">Quantity Released</TableHead>
                  <TableHead className="text-right">Unit Price</TableHead>
                  <TableHead className="text-right">Total Amount</TableHead>
                  <TableHead>Payment Method</TableHead>
                  <TableHead>Processed By</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {releasedRows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={10} className="py-6 text-center text-muted-foreground">No released materials found.</TableCell>
                  </TableRow>
                ) : releasedRows.map((row) => (
                  <TableRow key={`${row.ref}-${row.material}-${row.date}`}>
                    <TableCell className="font-medium">{row.ref}</TableCell>
                    <TableCell className="text-xs">{row.date}</TableCell>
                    <TableCell>{row.beneficiary || customerFromReason(row.reason) || "-"}</TableCell>
                    <TableCell>{row.material}</TableCell>
                    <TableCell>{row.category || getItemCategory(items, row.material)}</TableCell>
                    <TableCell className="text-right">{Math.abs(row.qty)} {row.unit}</TableCell>
                    <TableCell className="text-right">{money(row.unitCost ?? 0)}</TableCell>
                    <TableCell className="text-right">{money(row.totalAmount ?? Math.abs(row.qty) * (row.unitCost ?? 0))}</TableCell>
                    <TableCell>{row.paymentMethod || inferPaymentMethod(row.type, row.reason) || "-"}</TableCell>
                    <TableCell>{row.account}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function money(value: number) {
  return `PHP ${Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function customerFromReason(reason: string) {
  const match = String(reason).match(/(?:Released|Sold) to ([^.;]+)/i);
  return match?.[1]?.trim() ?? "";
}

type PosCartItem = {
  item: InventoryItem;
  quantity: number;
  inventoryUnavailable?: boolean;
  priceChangedFrom?: number;
};

function SalesPos({ items, setItems, credits, setCredits, setHistory, history, salesReceipts, setSalesReceipts, user, beneficiaries, draft, setDraft, openCreditLedgerRequest, onCreditLedgerRequestHandled }: {
  items: InventoryItem[];
  setItems: React.Dispatch<React.SetStateAction<InventoryItem[]>>;
  credits: CreditRow[];
  setCredits: React.Dispatch<React.SetStateAction<CreditRow[]>>;
  setHistory: React.Dispatch<React.SetStateAction<StockHistoryRow[]>>;
  history: StockHistoryRow[];
  salesReceipts: SalesReceipt[];
  setSalesReceipts: React.Dispatch<React.SetStateAction<SalesReceipt[]>>;
  user: User;
  beneficiaries: BeneficiaryOption[];
  draft: SalesCartDraft<InventoryItem>;
  setDraft: React.Dispatch<React.SetStateAction<SalesCartDraft<InventoryItem>>>;
  openCreditLedgerRequest: boolean;
  onCreditLedgerRequestHandled: () => void;
}) {
  const [search, setSearch] = [draft.search, (value: string) => setDraft((current) => ({ ...current, search: value }))] as const;
  const [categoryFilter, setCategoryFilter] = [draft.categoryFilter, (value: string) => setDraft((current) => ({ ...current, categoryFilter: value }))] as const;
  const cart = draft.cart as PosCartItem[];
  const setCart = (update: React.SetStateAction<PosCartItem[]>) => {
    setDraft((current) => ({
      ...current,
      cart: typeof update === "function" ? update(current.cart as PosCartItem[]) : update,
    }));
  };
  const cartItemIdsRef = React.useRef(new Set(cart.map((line) => line.item.id)));
  const cartRef = React.useRef(cart);
  cartRef.current = cart;
  const [customerType, setCustomerType] = [draft.customerType, (value: SalesCustomerType) => setDraft((current) => ({ ...current, customerType: value }))] as const;
  const [customer, setCustomer] = [draft.customer, (value: string) => setDraft((current) => ({ ...current, customer: value }))] as const;
  const [manualCustomer, setManualCustomer] = [draft.manualCustomer, (value: string) => setDraft((current) => ({ ...current, manualCustomer: value }))] as const;
  const [paymentMethod, setPaymentMethod] = [draft.paymentMethod, (value: SalesPaymentMethod) => setDraft((current) => ({ ...current, paymentMethod: value }))] as const;
  const [transactionFilter, setTransactionFilter] = [draft.transactionFilter, (value: SalesTransactionFilter) => setDraft((current) => ({ ...current, transactionFilter: value }))] as const;
  const [viewingTransaction, setViewingTransaction] = useState<SalesTransactionDetails | null>(null);
  const [creditLedgerOpen, setCreditLedgerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [inventoryRefreshAttempt, setInventoryRefreshAttempt] = useState(0);
  const [inventoryRefreshState, setInventoryRefreshState] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    let isCurrentSalesView = true;
    setInventoryRefreshState("loading");

    fetchAppData("inventory_bookkeeper")
      .then((latestData) => {
        if (!isCurrentSalesView) {
          return;
        }

        if (!isInventoryItemListResponse(latestData.inventoryItems)) {
          throw new Error("Inventory data response was invalid.");
        }

        const latestItems = latestData.inventoryItems.map(mapInventoryItem);
        const reconciliation = reconcileSalesCartWithInventory(cartRef.current, latestItems);

        setItems(latestItems);
        setCart(reconciliation.cart);
        setInventoryRefreshState("ready");

        if (reconciliation.unavailableItems.length > 0) {
          toast.error(`Unavailable cart item${reconciliation.unavailableItems.length === 1 ? "" : "s"}: ${reconciliation.unavailableItems.join(", ")}`);
        }
        if (reconciliation.overstockedItems.length > 0) {
          const names = reconciliation.overstockedItems.map((item) => item.name).join(", ");
          toast.error(`Review quantities against current stock for: ${names}`);
        }
        if (reconciliation.priceChanges.length > 0) {
          const names = reconciliation.priceChanges.map((item) => item.name).join(", ");
          toast.info(`Current prices changed for: ${names}. Updated prices are shown in the cart.`);
        }
      })
      .catch((error) => {
        if (!isCurrentSalesView) {
          return;
        }

        setInventoryRefreshState("error");
        toast.error(error instanceof Error ? error.message : "Unable to refresh inventory. Your cart has been preserved.");
      });

    return () => {
      isCurrentSalesView = false;
    };
  }, [inventoryRefreshAttempt, setItems, user.id]);
  useEffect(() => {
    if (!openCreditLedgerRequest) {
      return;
    }

    setCreditLedgerOpen(true);
    onCreditLedgerRequestHandled();
  }, [openCreditLedgerRequest, onCreditLedgerRequestHandled]);

  const displayCredits = normalizeCreditTransactionRows(credits, beneficiaryAccountId);
  const creditReceiptRows = buildCreditReceiptRows(displayCredits, salesReceipts, (value) => formatDateTime(value));
  const availableItems = inventoryRefreshState === "ready" ? getAvailableSalesItems(items) : [];
  const availableCategories = Array.from(new Set(availableItems.map((item) => item.category.trim()).filter(Boolean)))
    .sort((left, right) => left.localeCompare(right));
  const query = search.trim().toLowerCase();
  const filteredItems = availableItems.filter((item) => {
    const matchesSearch = !query || `${item.name} ${item.id} ${item.category}`.toLowerCase().includes(query);
    const matchesCategory = categoryFilter === "all" || item.category.trim() === categoryFilter;
    return matchesSearch && matchesCategory;
  });
  const selectedBeneficiary = beneficiaries.find((item) => item.id === customer);
  const isWalkInCustomer = customerType === "walk-in";
  const customerName = isWalkInCustomer ? manualCustomer.trim() : selectedBeneficiary?.name || "";
  const totalAmount = cart.reduce((sum, line) => sum + line.quantity * line.item.cost, 0);
  const salesTransactions = filterSalesTransactionsByPaymentMethod([
    ...salesReceipts.map(salesReceiptHistoryRow),
    ...history.filter((row) => !row.receiptNo && isSalesHistoryRow(row)),
  ].sort((left, right) => parseHistoryDate(right.date).getTime() - parseHistoryDate(left.date).getTime()), transactionFilter);
  const viewingCreditReceipt = viewingTransaction?.paymentMethod === "Beneficiary Credit"
    ? creditReceiptRows.find((credit) => credit.receipt === viewingTransaction.transactionNo)
    : undefined;

  const addToCart = (item: InventoryItem) => {
    if (inventoryRefreshState !== "ready") {
      toast.error("Wait for current inventory availability before adding items.");
      return;
    }
    if (cartItemIdsRef.current.has(item.id)) {
      return;
    }
    if (item.active === false || item.onHand <= 0) {
      toast.error(`${item.name} is out of stock`);
      return;
    }

    cartItemIdsRef.current.add(item.id);
    setCart((current) => addSalesCartItemOnce(current, item));
  };

  const updateQuantity = (itemId: string, quantity: number) => {
    const line = cart.find((entry) => entry.item.id === itemId);
    if (!line) return;

    const latestItem = items.find((entry) => entry.id === itemId);
    const availableStock = latestItem?.active === false ? 0 : latestItem?.onHand ?? 0;
    if (!isValidSalesCartQuantity(quantity, availableStock)) {
      toast.error(quantity > availableStock
        ? `Only ${availableStock} ${line.item.unit} available for ${line.item.name}`
        : "Quantity must be a whole number of at least 1");
      return;
    }

    setCart((current) => setSalesCartItemQuantity(current, itemId, quantity, availableStock));
  };

  const changeQuantity = (itemId: string, change: -1 | 1) => {
    const line = cart.find((entry) => entry.item.id === itemId);
    if (!line) return;

    const latestItem = items.find((entry) => entry.id === itemId);
    const availableStock = latestItem?.active === false ? 0 : latestItem?.onHand ?? 0;
    setCart((current) => adjustSalesCartItemQuantity(current, itemId, change, availableStock));
  };

  const removeFromCart = (itemId: string) => {
    cartItemIdsRef.current.delete(itemId);
    setCart((current) => current.filter((line) => line.item.id !== itemId));
  };

  const printTransactionReceipt = () => {
    if (!viewingTransaction) return;

    const escapeHtml = (value: string) => value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\"/g, "&quot;")
      .replace(/'/g, "&#39;");
    const safeText = (value: string | number | null | undefined) => escapeHtml(String(value ?? "Not recorded"));
    const isCredit = viewingTransaction.paymentMethod === "Beneficiary Credit";
    const receiptTitle = isCredit ? "Credit Release Receipt" : "Completed Cash Transaction Receipt";
    const itemRows = viewingTransaction.items.map((line) => `
      <tr>
        <td>${safeText(line.itemName)}</td>
        <td>${safeText(line.category)}</td>
        <td class="right">${safeText(line.quantity)}</td>
        <td>${safeText(line.unit)}</td>
        <td class="right">${safeText(money(line.unitPrice))}</td>
        <td class="right">${safeText(line.subtotal === null ? "Not recorded" : money(line.subtotal))}</td>
      </tr>`).join("");
    const paymentSummary = isCredit
      ? `<div class="totals"><span>Amount Charged</span><span>${safeText(viewingCreditReceipt ? money(viewingCreditReceipt.amount) : "Not recorded")}</span></div>
        <div class="totals"><span>Deduction Status</span><span>${safeText(viewingCreditReceipt?.status)}</span></div>
        <div class="totals"><span>Remaining Balance</span><span>${safeText(viewingCreditReceipt ? money(viewingCreditReceipt.remaining) : "Not recorded")}</span></div>`
      : `<div class="totals"><span>Amount Paid</span><span>${safeText(viewingTransaction.cashPayment === undefined ? "Not recorded" : money(viewingTransaction.cashPayment))}</span></div>
        <div class="totals"><span>Balance</span><span>${safeText(viewingTransaction.remainingBalance === undefined ? "Not recorded" : money(viewingTransaction.remainingBalance))}</span></div>`;
    const win = window.open("", "_blank", "width=720,height=900");
    if (!win) return;

    win.document.write(`<!doctype html><html><head><title>${safeText(receiptTitle)} ${safeText(viewingTransaction.transactionNo)}</title>
      <style>
        body{font-family:ui-sans-serif,system-ui,sans-serif;padding:24px;color:#0f172a}
        h1{margin:0 0 4px;font-size:18px;color:#047857}
        .muted{color:#64748b;font-size:12px}
        .center{text-align:center;border-bottom:1px solid #e2e8f0;padding-bottom:12px}
        .meta{display:grid;grid-template-columns:1fr 1fr;gap:12px 24px;background:#f8fafc;padding:16px;margin-top:16px}
        .label{display:block;color:#64748b;font-size:12px;margin-bottom:3px}
        table{width:100%;border-collapse:collapse;margin-top:16px}
        th,td{border-bottom:1px solid #e2e8f0;padding:8px;font-size:12px;text-align:left}
        .right{text-align:right}
        .totals{display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #e2e8f0}
        .signatures{margin-top:48px;display:flex;justify-content:space-between;gap:32px;font-size:12px}
        .signatures div{border-top:1px solid #94a3b8;padding-top:6px;width:50%;text-align:center}
      </style></head><body>
      <header class="center"><h1>DARBCO - Davao Abaca Banana Cooperative</h1><div class="muted">Panabo City, Davao del Norte</div><div class="muted">${safeText(receiptTitle)}</div></header>
      <div class="meta">
        <div><span class="label">Transaction No.</span>${safeText(viewingTransaction.transactionNo)}</div>
        <div><span class="label">Date</span>${safeText(viewingTransaction.transactionDate)}</div>
        <div><span class="label">Beneficiary / Customer</span>${safeText(viewingTransaction.customerName)}</div>
        <div><span class="label">Processed By</span>${safeText(viewingTransaction.processedBy)}</div>
        <div><span class="label">Customer Type</span>${safeText(viewingTransaction.customerType)}</div>
        <div><span class="label">Payment Method</span>${safeText(viewingTransaction.paymentMethod)}</div>
      </div>
      <table><thead><tr><th>Item</th><th>Category</th><th class="right">Qty</th><th>Unit</th><th class="right">Unit Price</th><th class="right">Amount</th></tr></thead>
      <tbody>${itemRows || '<tr><td colspan="6">Item details are unavailable.</td></tr>'}</tbody></table>
      <div class="totals"><span>${isCredit ? "Total Charged" : "Total Amount"}</span><span>${safeText(viewingTransaction.totalAmount === null ? "Not recorded" : money(viewingTransaction.totalAmount))}</span></div>
      ${paymentSummary}
      <div class="signatures"><div>${isCredit ? "Released By (Bookkeeper)" : "Received By (Bookkeeper)"}</div><div>${isCredit ? "Received By (Beneficiary)" : "Paid By (Customer)"}</div></div>
      </body></html>`);
    win.document.close();
    win.focus();
    win.print();
  };

  const confirmTransaction = async () => {
    if (saving) return;
    if (inventoryRefreshState !== "ready") {
      toast.error(inventoryRefreshState === "loading"
        ? "Wait for current inventory availability to finish loading."
        : "Refresh current inventory availability before confirming this transaction.");
      return;
    }
    if (cart.length === 0) {
      toast.error("Add at least one item to the cart");
      return;
    }
    if (!customerName) {
      toast.error("Beneficiary or customer name is required");
      return;
    }
    if (paymentMethod === "Beneficiary Credit" && (isWalkInCustomer || !selectedBeneficiary)) {
      toast.error("Select a beneficiary account for Beneficiary Credit");
      return;
    }
    const invalidLine = findInvalidSalesCartLine(cart, items);
    if (invalidLine) {
      const latestItem = items.find((item) => item.id === invalidLine.item.id);
      if (!latestItem || latestItem.active === false || latestItem.onHand <= 0) {
        toast.error(`${invalidLine.item.name} is no longer available. Remove it from the cart to continue.`);
      } else if (!Number.isInteger(invalidLine.quantity) || invalidLine.quantity < 1) {
        toast.error(`Enter a whole quantity of at least 1 for ${invalidLine.item.name}`);
      } else {
        toast.error(`Only ${latestItem.onHand} ${invalidLine.item.unit} available for ${invalidLine.item.name}`);
      }
      return;
    }

    setSaving(true);

    try {
      const savedReceipt = await createSalesCheckout({
        items: cart.map((line) => ({ inventory_item_id: inventoryRecordId(line.item), quantity: line.quantity })),
        customer_type: isWalkInCustomer ? "walk-in" : "registered",
        customer_name: isWalkInCustomer ? customerName : undefined,
        beneficiary_id: selectedBeneficiary?.dbId,
        payment_method: paymentMethod,
        user_id: currentUserId(user),
        user_name: user.name,
      });
      const receipt = mapSalesReceipt(savedReceipt);

      setSalesReceipts((current) => [receipt, ...current]);
      setItems((current) => current.map((item) => {
        const updated = receipt.items.find((line) => line.inventory_item_id === item.dbId);
        return updated ? { ...item, onHand: Number(updated.updated_balance ?? item.onHand - updated.quantity), updatedAt: receipt.transaction_at, hasTransactions: true } : item;
      }));

      setHistory((current) => [
        ...receipt.items.map((line) => ({
          date: formatDateTime(receipt.transaction_at),
          material: line.item_name,
          type: paymentMethod === "Beneficiary Credit" ? "Credit Issued" : "Direct Release",
          qty: -line.quantity,
          unit: line.unit,
          reason: `Sold to ${receipt.customer_name}. Payment Method: ${paymentMethod}; Receipt ${receipt.receipt_no}.`,
          account: receipt.processed_by,
          ref: `${receipt.receipt_no}-${line.inventory_item_id}`,
          receiptNo: receipt.receipt_no,
          beneficiary: receipt.customer_name,
          category: line.category,
          unitCost: line.unit_price,
          totalAmount: line.total_amount,
          paymentMethod,
          items: receipt.items,
        })),
        ...current,
      ]);

      if (paymentMethod === "Beneficiary Credit") {
        setCredits((current) => [...(savedReceipt.credit_transactions ?? []).map(mapCreditTransaction), ...current]);
      }

      toast.success(paymentMethod === "Cash" ? "Cash sale completed" : "Beneficiary credit sale recorded");
      cartItemIdsRef.current.clear();
      setCart([]);
      setSearch("");
      setCustomer("");
      setManualCustomer("");
      setCustomerType("registered");
      setPaymentMethod("Cash");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to save POS transaction.");
      setInventoryRefreshAttempt((attempt) => attempt + 1);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2"><ShoppingCart className="h-6 w-6 text-emerald-700" />Sales</h1>
          <p className="text-muted-foreground">Record beneficiary purchases, cash payments, and beneficiary credit releases.</p>
        </div>
        <NotificationBellSlot />
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_420px]">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Available Item List</CardTitle>
            <CardDescription>Search or select an item from active inventory.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_220px]">
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input className="h-9 pl-8" placeholder="Search item name, material ID, or category..." value={search} onChange={(event) => setSearch(event.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="sales-category-filter" className="text-xs">Category</Label>
                <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                  <SelectTrigger id="sales-category-filter" className="h-9 w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Categories</SelectItem>
                    {availableCategories.map((category) => <SelectItem key={category} value={category}>{category}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid gap-2 md:grid-cols-2">
              {inventoryRefreshState !== "ready" ? (
                <div role="status" className="rounded-md border bg-slate-50 p-4 text-sm text-muted-foreground md:col-span-2">
                  {inventoryRefreshState === "loading" ? "Checking current inventory availability…" : "Current inventory availability is unavailable. Retry before purchasing."}
                </div>
              ) : filteredItems.map((item) => {
                const cartLine = cart.find((line) => line.item.id === item.id);
                const isAdded = !!cartLine;
                const remainingStock = Math.max(0, item.onHand - (cartLine?.quantity ?? 0));

                return (
                <article
                  key={item.id}
                  className="flex h-full min-h-[108px] flex-col rounded-md border border-slate-200 bg-white p-3 text-left transition-colors hover:border-slate-300"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="break-words font-medium">{item.name}</div>
                      <div className="break-words text-xs text-muted-foreground">{item.category}</div>
                    </div>
                    <Badge className={`shrink-0 ${
                      remainingStock <= 0
                        ? "bg-red-100 text-red-800"
                        : remainingStock <= getMinimumStock(item)
                          ? "bg-amber-100 text-amber-800"
                          : "bg-emerald-100 text-emerald-800"
                    }`}>
                      Available: {remainingStock}
                    </Badge>
                  </div>
                  <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-2 text-sm text-muted-foreground">
                    <span>Unit Price: {money(item.cost)}</span>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <Button
                        type="button"
                        size="sm"
                        className={`h-8 min-w-[4.25rem] px-3 ${isAdded ? "border border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-100" : "bg-emerald-600 text-white hover:bg-emerald-700"}`}
                        disabled={isAdded || inventoryRefreshState !== "ready" || item.active === false || item.onHand <= 0}
                        aria-label={isAdded ? `${item.name} added to cart` : item.onHand <= 0 ? `${item.name} is out of stock` : `Add ${item.name} to cart`}
                        onClick={() => addToCart(item)}
                      >
                        {isAdded ? "✓ Added" : item.onHand <= 0 ? "Out of stock" : "Add"}
                      </Button>
                    </div>
                  </div>
                </article>
                );
              })}
            </div>
            {inventoryRefreshState === "ready" && filteredItems.length === 0 && (
              <div className="rounded-md border bg-slate-50 p-4 text-sm text-muted-foreground">
                {availableItems.length === 0 ? "No items are currently available for purchase." : "No items found."}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="gap-2">
          <CardHeader className="px-4 pb-0 pt-4 sm:px-4 sm:pt-4">
            <CardTitle className="text-base">Selected Items / Cart</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 px-4 pb-4 pt-0 sm:px-4 sm:pb-4">
            {inventoryRefreshState === "loading" && (
              <p role="status" className="text-xs text-muted-foreground">Checking current inventory availability and prices…</p>
            )}
            {inventoryRefreshState === "error" && (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <span>Inventory could not be refreshed. Your cart is preserved; retry before confirming.</span>
                <Button type="button" variant="outline" size="sm" onClick={() => setInventoryRefreshAttempt((attempt) => attempt + 1)}>
                  Retry
                </Button>
              </div>
            )}
            <section className="space-y-2 border-b pb-3">
              <h3 className="text-sm font-semibold">Customer Information</h3>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label>Customer Type</Label>
                  <Select
                    value={customerType}
                    onValueChange={(value) => {
                      const nextType = value as "registered" | "walk-in";
                      setCustomerType(nextType);
                      if (nextType === "walk-in") {
                        setCustomer("");
                        setPaymentMethod("Cash");
                      } else {
                        setManualCustomer("");
                      }
                    }}
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="registered">Registered Beneficiary</SelectItem>
                      <SelectItem value="walk-in">Walk-in Customer</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>Payment Method</Label>
                  <Select
                    value={paymentMethod}
                    onValueChange={(value) => {
                      if (value === "Beneficiary Credit" && isWalkInCustomer) {
                        toast.error("Beneficiary Credit is only for registered beneficiaries");
                        return;
                      }
                      setPaymentMethod(value as "Cash" | "Beneficiary Credit");
                    }}
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Cash">Cash</SelectItem>
                      <SelectItem value="Beneficiary Credit" disabled={isWalkInCustomer}>Beneficiary Credit</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {isWalkInCustomer ? (
                <div className="space-y-1">
                  <Label htmlFor="pos-walk-in-customer">Walk-in Customer Name</Label>
                  <Input
                    id="pos-walk-in-customer"
                    value={manualCustomer}
                    onChange={(event) => { setManualCustomer(event.target.value); setCustomer(""); }}
                    placeholder="Type walk-in customer name"
                    disabled={!isWalkInCustomer}
                  />
                </div>
              ) : (
                <div className="space-y-1">
                  <Label>Beneficiary Name</Label>
                  <Select value={customer} onValueChange={(value) => { setCustomer(value); setManualCustomer(""); }} disabled={isWalkInCustomer}>
                    <SelectTrigger><SelectValue placeholder="Select beneficiary account" /></SelectTrigger>
                    <SelectContent>
                      {beneficiaries.map((beneficiary) => (
                        <SelectItem key={beneficiary.id} value={beneficiary.id}>
                          {beneficiary.name} ({beneficiary.code})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </section>

            <section className="space-y-3">
              <div className="space-y-2">
                <h3 className="text-sm font-semibold">Purchased Items</h3>
                <div className="overflow-hidden rounded-md border border-slate-200 divide-y divide-slate-200">
                  {cart.length === 0 ? (
                    <div className="bg-slate-50 px-3 py-5 text-center text-sm text-muted-foreground">Cart is empty.</div>
                  ) : (
                    cart.map((line) => {
                      const currentItem = items.find((item) => item.id === line.item.id);
                      const availableStock = currentItem?.active === false ? 0 : currentItem?.onHand ?? 0;
                      const isUnavailable = line.inventoryUnavailable === true || (inventoryRefreshState === "ready"
                        && (!currentItem || currentItem.active === false || availableStock <= 0));
                      const exceedsAvailableStock = line.quantity > availableStock;

                      return (
                        <div key={line.item.id} className="grid gap-2 px-3 py-2.5">
                          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_2.25rem] items-start gap-x-2 sm:gap-x-3">
                            <div className="min-w-0">
                              <div className="break-words text-sm font-medium leading-snug">{line.item.name}</div>
                              <div className="mt-0.5 text-xs text-muted-foreground">{money(line.item.cost)} / {line.item.unit}</div>
                              {line.priceChangedFrom !== undefined && line.priceChangedFrom !== line.item.cost && (
                                <p role="status" className="mt-1 text-xs text-amber-800">
                                  Price changed from {money(line.priceChangedFrom)} to {money(line.item.cost)}.
                                </p>
                              )}
                            </div>
                            <div className="whitespace-nowrap pt-0.5 text-right text-sm font-semibold tabular-nums">{money(line.quantity * line.item.cost)}</div>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-9 w-9 shrink-0 rounded-md border border-red-200 bg-red-50 text-red-600 hover:border-red-300 hover:bg-red-100 hover:text-red-700 focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:ring-offset-2"
                              aria-label={`Remove item ${line.item.name} from cart`}
                              title={`Remove ${line.item.name} from cart`}
                              onClick={() => removeFromCart(line.item.id)}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                          <div className="flex min-w-0 items-center justify-between gap-2">
                            <Label htmlFor={`pos-cart-quantity-${line.item.id}`} className="shrink-0 text-xs">Quantity</Label>
                            <div className="flex shrink-0 items-center gap-1">
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                className="h-9 w-9"
                                aria-label={`Decrease quantity of ${line.item.name}`}
                              disabled={saving || line.quantity <= 1 || isUnavailable || inventoryRefreshState !== "ready"}
                                onClick={() => changeQuantity(line.item.id, -1)}
                              >
                                <Minus className="h-4 w-4" />
                              </Button>
                              <Input
                                id={`pos-cart-quantity-${line.item.id}`}
                                type="number"
                                inputMode="numeric"
                                min={1}
                                max={availableStock}
                                step={1}
                                value={line.quantity}
                                disabled={saving || isUnavailable || inventoryRefreshState !== "ready"}
                                aria-label={`Quantity for ${line.item.name}`}
                                className="h-9 w-14 px-1 text-center tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                                onChange={(event) => updateQuantity(line.item.id, event.target.value === "" ? Number.NaN : Number(event.target.value))}
                              />
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                className="h-9 w-9"
                                aria-label={`Increase quantity of ${line.item.name}`}
                                disabled={saving || isUnavailable || inventoryRefreshState !== "ready" || line.quantity >= availableStock}
                                onClick={() => changeQuantity(line.item.id, 1)}
                              >
                                <Plus className="h-4 w-4" />
                              </Button>
                            </div>
                          </div>
                          {(isUnavailable || exceedsAvailableStock) && (
                            <p className="text-xs font-medium text-red-600">
                              {line.inventoryUnavailable && !currentItem ? "No longer available" : isUnavailable ? "Out of stock" : `Only ${availableStock} ${line.item.unit} available`}
                            </p>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
              <div className="rounded-md bg-emerald-50 px-3 py-2.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-medium">Total Amount</span>
                  <span className="whitespace-nowrap text-xl font-semibold text-emerald-800">{money(totalAmount)}</span>
                </div>
              </div>
              <Button className="h-11 w-full bg-emerald-600 hover:bg-emerald-700" onClick={confirmTransaction} disabled={saving || inventoryRefreshState !== "ready" || Boolean(findInvalidSalesCartLine(cart, items))}>
                {saving ? "Saving Transaction..." : "Confirm Transaction"}
              </Button>
            </section>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-base">Sales Transactions</CardTitle>
              <CardDescription>Saved Sales records with the payment method used.</CardDescription>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Button type="button" variant="link" className="h-9 justify-start px-0 text-emerald-700 sm:px-2" onClick={() => setCreditLedgerOpen(true)}>
                View full credit ledger →
              </Button>
              <Select value={transactionFilter} onValueChange={(value) => setTransactionFilter(value as "all" | "Cash" | "Beneficiary Credit")}>
                <SelectTrigger className="h-9 w-full sm:w-48"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Transactions</SelectItem>
                  <SelectItem value="Cash">Cash</SelectItem>
                  <SelectItem value="Beneficiary Credit">Beneficiary Credit</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Transaction No.</TableHead>
                  <TableHead>Date & Time</TableHead>
                  <TableHead>Beneficiary / Customer</TableHead>
                  <TableHead className="text-center">Items</TableHead>
                  <TableHead className="text-right">Total Amount</TableHead>
                  <TableHead>Payment Method</TableHead>
                  <TableHead>Processed By</TableHead>
                  <TableHead className="text-center">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {salesTransactions.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="py-6 text-center text-muted-foreground">
                      No sales transactions found.
                    </TableCell>
                  </TableRow>
                ) : salesTransactions.map((row, index) => {
                  const itemCount = getSalesTransactionItemCount(row);
                  const payment = normalizedPaymentMethod(row);
                  return (
                    <TableRow key={`${row.receiptNo ?? row.ref}-${index}`}>
                      <TableCell className="font-medium">{row.ref}</TableCell>
                      <TableCell className="text-xs">{row.date}</TableCell>
                      <TableCell>{row.beneficiary || "-"}</TableCell>
                      <TableCell className="text-center">{itemCount} {itemCount === 1 ? "item" : "items"}</TableCell>
                      <TableCell className="text-right font-medium">{money(row.totalAmount ?? Math.abs(row.qty) * (row.unitCost ?? 0))}</TableCell>
                      <TableCell>
                        <Badge className={payment === "Beneficiary Credit" ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"}>
                          {payment || "-"}
                        </Badge>
                      </TableCell>
                      <TableCell>{row.account || "—"}</TableCell>
                      <TableCell className="text-center">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 border border-sky-100 bg-sky-50 text-sky-700 hover:bg-sky-100 hover:text-sky-800 focus-visible:ring-2 focus-visible:ring-sky-500"
                          aria-label={`View transaction ${row.ref}`}
                          title="View Transaction"
                          onClick={() => {
                          const receipt = salesReceipts.find((item) => item.receipt_no === (row.receiptNo ?? row.ref));
                            setViewingTransaction(receipt
                            ? mapSalesReceiptDetails({ ...receipt, processed_by: receipt.actual_processed_by ?? "" }, formatDateTime(receipt.transaction_at))
                              : mapLegacySalesHistoryDetails(row, payment));
                          }}
                        >
                          <Eye className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={!!viewingTransaction} onOpenChange={(open) => !open && setViewingTransaction(null)}>
        <DialogContent className="!w-[calc(100vw-2rem)] !max-w-[min(920px,calc(100vw-2rem))] !max-h-[calc(100dvh-1.5rem)] !overflow-hidden !p-0 flex flex-col gap-0">
          {viewingTransaction && (
            <>
              <DialogHeader className="shrink-0 border-b px-5 pb-4 pt-5 pr-12 text-left sm:px-6 sm:pt-6 sm:!pr-16">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <DialogTitle className="flex items-center gap-2 text-emerald-800">
                      <Receipt className="h-5 w-5 shrink-0" />Sales Transaction Details
                    </DialogTitle>
                    <DialogDescription className="mt-1 break-words">
                      {viewingTransaction.transactionNo || "Transaction number unavailable"}
                      {viewingTransaction.transactionDate ? ` · ${viewingTransaction.transactionDate}` : ""}
                    </DialogDescription>
                  </div>
                  <Badge className={`w-fit shrink-0 ${viewingTransaction.paymentMethod === "Beneficiary Credit" ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"}`}>
                    {viewingTransaction.paymentMethod || "Payment method unavailable"}
                  </Badge>
                </div>
              </DialogHeader>

              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4 sm:space-y-5 sm:px-6 sm:py-5">
                <section className="min-w-0 rounded-xl border border-emerald-100 bg-emerald-50/70 p-4">
                  <h3 className="mb-3 text-sm font-semibold text-slate-900">Customer Information</h3>
                  <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
                    <div className="min-w-0">
                      <div className="text-xs text-muted-foreground">Customer Type</div>
                      <div className="mt-1 break-words text-sm font-medium">{viewingTransaction.customerType}</div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs text-muted-foreground">Customer Name</div>
                      <div className="mt-1 break-words text-sm font-medium">{viewingTransaction.customerName || "—"}</div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs text-muted-foreground">Processed By</div>
                      <div className="mt-1 break-words text-sm font-medium">{viewingTransaction.processedBy || "—"}</div>
                    </div>
                  </div>
                </section>

                {viewingTransaction.paymentMethod === "Cash" && (
                  <section className="rounded-lg border border-slate-200 p-4">
                    <h3 className="mb-3 text-sm font-semibold text-slate-900">Cash Payment Details</h3>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <div className="text-xs text-muted-foreground">Amount Paid</div>
                        <div className={`mt-1 text-sm font-medium tabular-nums ${getNegativeNumericTextClass(viewingTransaction.cashPayment)}`}>{viewingTransaction.cashPayment === undefined ? "Not recorded" : money(viewingTransaction.cashPayment)}</div>
                      </div>
                      <div>
                        <div className="text-xs text-muted-foreground">Remaining Balance</div>
                        <div className={`mt-1 text-sm font-medium tabular-nums ${getNegativeNumericTextClass(viewingTransaction.remainingBalance)}`}>{viewingTransaction.remainingBalance === undefined ? "Not recorded" : money(viewingTransaction.remainingBalance)}</div>
                      </div>
                    </div>
                  </section>
                )}

                {viewingTransaction.paymentMethod === "Beneficiary Credit" && (
                  <section className="space-y-3 rounded-lg border border-amber-200 bg-amber-50/40 p-4">
                    <h3 className="text-sm font-semibold text-slate-900">Credit Details</h3>
                    {viewingCreditReceipt ? (
                      <>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div>
                            <div className="text-xs text-muted-foreground">Deduction Status</div>
                            <Badge className={`mt-1 ${viewingCreditReceipt.status === "Fully Deducted" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>{viewingCreditReceipt.status}</Badge>
                          </div>
                          <div>
                            <div className="text-xs text-muted-foreground">Remaining Balance</div>
                            <div className={`mt-1 text-sm font-semibold tabular-nums ${getNegativeNumericTextClass(viewingCreditReceipt.remaining)}`}>{money(viewingCreditReceipt.remaining)}</div>
                          </div>
                        </div>
                        <div className="border-t border-amber-200 pt-3">
                          <div className="mb-2 text-xs font-medium text-muted-foreground">Deduction History</div>
                          {viewingCreditReceipt.deductionHistory?.length ? (
                            <div className="space-y-2">
                              {viewingCreditReceipt.deductionHistory.map((entry, index) => (
                                <div key={`${entry.date}-${index}`} className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm">
                                  <span className="text-slate-600">{entry.date} · {entry.recordedBy}</span>
                                  <span className={`font-medium tabular-nums ${getNegativeNumericTextClass(entry.amount)}`}>{money(entry.amount)}</span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <p className="text-sm text-muted-foreground">No deductions have been recorded yet.</p>
                          )}
                        </div>
                      </>
                    ) : (
                      <p className="text-sm text-muted-foreground">Credit details are unavailable for this transaction.</p>
                    )}
                  </section>
                )}

                <section className="space-y-3">
                  <h3 className="text-sm font-semibold text-slate-900">Purchased Items</h3>
                  {viewingTransaction.items.length > 0 ? (
                    <>
                      <div className="hidden overflow-hidden rounded-lg border md:block">
                        <table className="w-full table-fixed border-collapse text-sm">
                          <colgroup>
                            <col className="w-[52%]" />
                            <col className="w-[16%]" />
                            <col className="w-[16%]" />
                            <col className="w-[16%]" />
                          </colgroup>
                          <thead>
                            <tr className="border-b bg-slate-50/80">
                              <th scope="col" className="px-3 py-2.5 text-left text-xs font-medium text-slate-700">Item</th>
                              <th scope="col" className="px-2 py-2.5 text-right text-xs font-medium text-slate-700">Quantity</th>
                              <th scope="col" className="px-2 py-2.5 text-right text-xs font-medium text-slate-700">Unit Price</th>
                              <th scope="col" className="px-3 py-2.5 text-right text-xs font-medium text-slate-700">Subtotal</th>
                            </tr>
                          </thead>
                          <tbody>
                            {viewingTransaction.items.map((line, lineIndex) => (
                              <tr key={`${line.itemName}-${lineIndex}`} className="border-b last:border-0">
                                <td className="max-w-0 whitespace-normal break-words px-3 py-3 align-top">
                                  <div className="font-medium">{line.itemName || "—"}</div>
                                  <div className="mt-0.5 break-words text-xs text-muted-foreground">{line.category || "—"}</div>
                                </td>
                                <td className={`whitespace-normal break-words px-2 py-3 text-right align-top tabular-nums ${getNegativeNumericTextClass(line.quantity)}`}>{line.quantity} {line.unit}</td>
                                <td className={`whitespace-normal break-words px-2 py-3 text-right align-top tabular-nums ${getNegativeNumericTextClass(line.unitPrice)}`}>{money(line.unitPrice)}</td>
                                <td className={`whitespace-normal break-words px-3 py-3 text-right align-top font-medium tabular-nums ${getNegativeNumericTextClass(line.subtotal)}`}>{line.subtotal == null ? "—" : money(line.subtotal)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <div className="space-y-2 md:hidden">
                        {viewingTransaction.items.map((line, lineIndex) => (
                          <div key={`${line.itemName}-${lineIndex}`} className="rounded-lg border bg-white p-3">
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <div className="break-words text-sm font-medium">{line.itemName || "—"}</div>
                                <div className="mt-0.5 text-xs text-muted-foreground">{line.category || "—"}</div>
                              </div>
                              <div className="shrink-0 text-right text-sm font-medium tabular-nums">
                                <div className={getNegativeNumericTextClass(line.quantity)}>{line.quantity} {line.unit}</div>
                                <div className="mt-0.5 text-xs font-normal text-muted-foreground">Quantity</div>
                              </div>
                            </div>
                            <div className="mt-3 flex justify-between gap-3 border-t pt-2 text-xs">
                              <div>
                                <div className="text-muted-foreground">Unit Price</div>
                                <div className={`mt-0.5 font-medium ${getNegativeNumericTextClass(line.unitPrice)}`}>{money(line.unitPrice)}</div>
                              </div>
                              <div className="text-right">
                                <div className="text-muted-foreground">Subtotal</div>
                                <div className={`mt-0.5 font-medium ${getNegativeNumericTextClass(line.subtotal)}`}>{line.subtotal == null ? "—" : money(line.subtotal)}</div>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <div className="rounded-lg border bg-slate-50 p-4 text-sm text-muted-foreground">Item details are unavailable for this historical transaction.</div>
                  )}
                </section>

                <div className="flex flex-col gap-3 rounded-lg border border-emerald-100 bg-emerald-50/80 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <span className="text-sm text-slate-600">
                    {viewingTransaction.items.length} purchased {viewingTransaction.items.length === 1 ? "item line" : "item lines"}
                  </span>
                  <div className="flex items-center justify-between gap-6 sm:justify-end">
                    <span className="text-sm font-medium text-slate-700">{viewingTransaction.paymentMethod === "Beneficiary Credit" ? "Amount Charged" : "Total Amount"}</span>
                    <span className={`text-lg font-semibold tabular-nums text-emerald-800 ${getNegativeNumericTextClass(viewingTransaction.totalAmount)}`}>
                      {viewingTransaction.totalAmount == null ? "—" : money(viewingTransaction.totalAmount)}
                    </span>
                  </div>
                </div>
              </div>

              <DialogFooter className="shrink-0 border-t px-5 py-4 sm:px-6">
                <Button variant="outline" onClick={() => setViewingTransaction(null)}>Close</Button>
                <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={printTransactionReceipt}>Print Receipt</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
      <CreditLedgerDialog credits={credits} open={creditLedgerOpen} onOpenChange={setCreditLedgerOpen} />
    </div>
  );
}

function isSalesHistoryRow(row: StockHistoryRow) {
  if (row.receiptNo) return false;
  const text = `${row.ref} ${row.reason}`.toLowerCase();
  return row.qty < 0 && (text.includes("pos-") || text.includes("pos sale") || text.includes("pos transaction"));
}

function normalizedPaymentMethod(row: StockHistoryRow) {
  return row.paymentMethod || inferPaymentMethod(row.type, row.reason);
}

function generatePosReference() {
  return `POS-${todayInputDate().replaceAll("-", "")}-${currentSystemTime().replaceAll(":", "")}`;
}

const CATEGORIES = [
  "Fertilizers and Soil Inputs",
  "Chemicals and Crop Protection Materials",
  "Farm Materials",
  "Packaging Materials",
  "Other Supplies",
];

function isNoExpiration(value?: string | null) {
  return !value || value === "-" || value === "—" || value === "No Expiration Date" || value === "Not Applicable";
}

function mergeCategories(base: string[], incoming: string[]) {
  return Array.from(new Set([...base, ...incoming.map((item) => item.trim()).filter(Boolean)]));
}

const DELETED_CATEGORY_STORAGE_KEY = "darbco_inventory_deleted_categories";

function readDeletedCategories() {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(DELETED_CATEGORY_STORAGE_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function rememberDeletedCategories(categories: string[]) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(DELETED_CATEGORY_STORAGE_KEY, JSON.stringify(categories));
}

function excludeDeletedCategories(categories: string[], deleted: string[]) {
  return categories.filter((item) => !deleted.includes(item));
}

function InventoryItems({ items, setItems, setHistory, user, loading, error }: {
  items: InventoryItem[];
  setItems: React.Dispatch<React.SetStateAction<InventoryItem[]>>;
  setHistory: React.Dispatch<React.SetStateAction<StockHistoryRow[]>>;
  user: User;
  loading: boolean;
  error: string;
}) {
  const [showAdd, setShowAdd] = useState(false);
  const [showStockIn, setShowStockIn] = useState(false);
  const [showAdjustment, setShowAdjustment] = useState(false);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [status, setStatus] = useState("all");
  const [sortBy, setSortBy] = useState("name");
  const [editing, setEditing] = useState<InventoryItem | null>(null);
  const [viewing, setViewing] = useState<InventoryItem | null>(null);
  const [deleting, setDeleting] = useState<InventoryItem | null>(null);
  const [deleteSaving, setDeleteSaving] = useState(false);
  const [deletedCategories, setDeletedCategories] = useState<string[]>(() => readDeletedCategories());
  const [categories, setCategories] = useState<string[]>(() => {
    const deleted = readDeletedCategories();
    return excludeDeletedCategories(mergeCategories(CATEGORIES, items.map((item) => item.category)), deleted);
  });
  const registeredCategories = useMemo(() => mergeCategories(CATEGORIES, items.map((item) => item.category)), [items]);

  useEffect(() => {
    setCategories((current) => excludeDeletedCategories(mergeCategories(current, items.map((item) => item.category)), deletedCategories));
  }, [items, deletedCategories]);

  const handleAddCategory = (categoryName: string) => {
    const cleaned = categoryName.trim();
    if (!cleaned) return cleaned;
    setDeletedCategories((current) => {
      const next = current.filter((item) => item !== cleaned);
      rememberDeletedCategories(next);
      return next;
    });
    setCategories((current) => mergeCategories(current, [cleaned]));
    return cleaned;
  };

  const handleDeleteCategory = (categoryName: string) => {
    setDeletedCategories((current) => {
      const next = mergeCategories(current, [categoryName]);
      rememberDeletedCategories(next);
      return next;
    });
    setCategories((current) => current.filter((item) => item !== categoryName));
    if (category === categoryName) setCategory("all");
    toast.success("Category removed from options");
  };

  const filtered = items.filter((i) => {
    if (i.active === false) return false;
    const q = search.trim().toLowerCase();
    if (q && !i.name.toLowerCase().includes(q) && !i.id.toLowerCase().includes(q) && !i.category.toLowerCase().includes(q)) return false;
    if (category !== "all" && i.category !== category) return false;
    if (status !== "all" && deriveStatus(i) !== status) return false;
    return true;
  }).slice().sort((a, b) => {
    switch (sortBy) {
      case "quantity-asc": return a.onHand - b.onHand;
      case "quantity-desc": return b.onHand - a.onHand;
      case "category": return a.category.localeCompare(b.category) || a.name.localeCompare(b.name);
      case "updated-desc": return getUpdatedAt(b).localeCompare(getUpdatedAt(a));
      case "updated-asc": return getUpdatedAt(a).localeCompare(getUpdatedAt(b));
      case "name":
      default: return a.name.localeCompare(b.name);
    }
  });
  const emptyStateMessage = getInventoryItemsEmptyStateMessage({
    loading,
    error,
    itemCount: items.length,
    filteredCount: filtered.length,
  });

  const handleSaveEdit = async (updated: InventoryItem) => {
    try {
      const saved = await updateInventoryItem(inventoryRecordId(updated), {
        item_code: updated.id,
        name: updated.name,
        category: updated.category,
        unit: updated.unit,
        on_hand: updated.onHand,
        minimum_stock: getMinimumStock(updated),
        unit_cost: updated.cost,
        stock_date: updated.stockDate,
        expiry_date: isNoExpiration(updated.expiry) ? null : updated.expiry,
        supplier: updated.supplier,
        user_id: currentUserId(user),
        user_name: user.name,
        edit_reason: updated.editReason,
      });

      setItems((cur) => cur.map((i) => (i.id === updated.id ? { ...i, ...mapInventoryItem(saved) } : i)));
      handleAddCategory(updated.category);
      setEditing(null);
      toast.success("Inventory item updated");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to update inventory item.");
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleting) return;
    setDeleteSaving(true);
    try {
      await updateInventoryItemStatus(inventoryRecordId(deleting), {
        active: false,
        user_id: currentUserId(user),
        user_name: user.name,
        remarks: `Deactivated inventory item ${deleting.name}`,
      });
      setItems((cur) => cur.map((i) => (i.id === deleting.id ? { ...i, active: false } : i)));
      toast.message("Item marked Inactive and preserved in the database.");
      setDeleting(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to deactivate inventory item.");
    } finally {
      setDeleteSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2"><Boxes className="h-6 w-6 text-emerald-700" />Inventory Items</h1>
          <p className="text-muted-foreground">Manage all inventory materials and stock levels.</p>
        </div>
        <NotificationBellSlot />
      </div>

      <Card>
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="relative min-w-0 flex-1 sm:min-w-[220px]">
              <Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" />
              <Input
                placeholder="Search items..."
                className="pl-8 h-9"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger className="h-9 w-full sm:w-56"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Categories</SelectItem>
                {categories.map((c) => (
                  <SelectItem key={c} value={c}>{c}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="h-9 w-full sm:w-36"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                <SelectItem value="OK">In Stock</SelectItem>
                <SelectItem value="Low Stock">Low Stock</SelectItem>
                <SelectItem value="Out of Stock">Out of Stock</SelectItem>
              </SelectContent>
            </Select>
            <Select value={sortBy} onValueChange={setSortBy}>
              <SelectTrigger className="h-9 w-full sm:w-44"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="name">Name A-Z</SelectItem>
                <SelectItem value="category">Category</SelectItem>
                <SelectItem value="quantity-asc">Quantity Low-High</SelectItem>
                <SelectItem value="quantity-desc">Quantity High-Low</SelectItem>
                <SelectItem value="updated-desc">Recently Updated</SelectItem>
                <SelectItem value="updated-asc">Oldest Updated</SelectItem>
              </SelectContent>
            </Select>
            <Button className="bg-emerald-600 hover:bg-emerald-700 sm:ml-auto" onClick={() => setShowAdd(true)}><Plus className="h-4 w-4 mr-1" />Add Item</Button>
          </div>

          <Table className="min-w-[760px] table-fixed">
            <TableHeader>
              <TableRow>
                <TableHead className="w-[18%]">Material ID</TableHead>
                <TableHead className="w-[22%]">Item Name</TableHead>
                <TableHead className="w-[22%]">Category</TableHead>
                <TableHead className="w-[16%] text-right">On Hand</TableHead>
                <TableHead className="w-[12%]">Status</TableHead>
                <TableHead className="w-[10%] text-center align-middle">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground py-6">{emptyStateMessage}</TableCell></TableRow>
              ) : filtered.map((i) => {
                const s = deriveStatus(i);
                const statusLabel = getInventoryStatusLabel(s);
                const badge = s === "Out of Stock" ? "bg-red-100 text-red-800"
                  : s === "Low Stock" ? "bg-amber-100 text-amber-800"
                  : "bg-emerald-100 text-emerald-800";
                return (
                  <TableRow key={i.id}>
                    <TableCell>{i.id}</TableCell>
                    <TableCell>{i.name}</TableCell>
                    <TableCell>{i.category}</TableCell>
                    <TableCell className="text-right tabular-nums">{getInventoryOnHandLabel(i.onHand, i.unit)}</TableCell>
                    <TableCell className="align-middle"><Badge className={badge}>{statusLabel}</Badge></TableCell>
                    <TableCell className="text-center align-middle">
                      <div className="inline-flex items-center justify-center gap-2 whitespace-nowrap">
                        <button
                          type="button"
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded bg-sky-100 text-sky-700 transition-colors hover:bg-sky-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-1"
                          onClick={() => setViewing(i)}
                          aria-label={`View Item: ${i.name}`}
                          title="View Item"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded bg-amber-100 text-amber-700 transition-colors hover:bg-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-1"
                          onClick={() => setEditing(i)}
                          aria-label={`Edit Item: ${i.name}`}
                          title="Edit Item"
                        >
                          <Edit className="h-4 w-4" />
                        </button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>

          <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-sm text-muted-foreground">Showing 1 to {filtered.length} of {filtered.length} items</span>
            <div className="flex gap-1">
              <Button variant="outline" size="sm" className="h-8 w-8 p-0"><ChevronLeft className="h-4 w-4" /></Button>
              <Button size="sm" className="h-8 w-8 p-0 bg-emerald-600 hover:bg-emerald-700">1</Button>
              <Button variant="outline" size="sm" className="h-8 w-8 p-0"><ChevronRight className="h-4 w-4" /></Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <AddInventoryItem
        open={showAdd}
        onOpenChange={setShowAdd}
        items={items}
        setItems={setItems}
        setHistory={setHistory}
        user={user}
        categories={categories}
      />
      <StockIn
        open={showStockIn}
        onOpenChange={setShowStockIn}
        items={items}
        setItems={setItems}
        setHistory={setHistory}
        user={user}
      />
      <StockAdjustmentDialog
        open={showAdjustment}
        onOpenChange={setShowAdjustment}
        items={items}
        setItems={setItems}
        setHistory={setHistory}
        user={user}
      />
      <ItemDetailDialog item={viewing} onClose={() => setViewing(null)} />
      <EditItemDialog item={editing} onClose={() => setEditing(null)} onSave={handleSaveEdit} categories={registeredCategories} />

      <Dialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-700">
              <AlertTriangle className="h-5 w-5" />Delete Inventory Item
            </DialogTitle>
            <DialogDescription>
              Are you sure you want to delete <strong>{deleting?.name}</strong>? This action cannot be undone.
              {deleting?.hasTransactions && (
                <span className="block mt-2 p-2 bg-amber-50 border border-amber-200 rounded text-amber-800">
                  This item has previous stock-in, release, or credit transactions. It will be marked <strong>Inactive</strong> and hidden from the active inventory list while preserving its transaction history.
                </span>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)} disabled={deleteSaving}>Cancel</Button>
            <Button className="bg-red-600 hover:bg-red-700 text-white" onClick={handleConfirmDelete} disabled={deleteSaving}>
              {deleteSaving ? "Saving..." : deleting?.hasTransactions ? "Mark Inactive" : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ItemDetailDialog({ item, onClose }: { item: InventoryItem | null; onClose: () => void }) {
  if (!item) return null;
  const status = deriveStatus(item);
  const statusLabel = getInventoryStatusLabel(status);
  const badge = status === "Out of Stock" ? "bg-red-100 text-red-800"
    : status === "Low Stock" ? "bg-amber-100 text-amber-800"
    : "bg-emerald-100 text-emerald-800";

  return (
    <Dialog open={!!item} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[90dvh] w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-lg p-4 sm:!max-w-[840px] sm:p-6">
        <DialogHeader className="shrink-0 border-b border-slate-200 pb-4 pr-8 text-left">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                <Package className="size-5" aria-hidden="true" />
              </span>
              <div className="min-w-0 space-y-1">
                <DialogTitle className="text-lg font-semibold text-slate-900">Inventory Item Details</DialogTitle>
                <DialogDescription className="text-sm text-slate-500">Item information and stock summary</DialogDescription>
              </div>
            </div>
            <Badge className={`${badge} mt-1 shrink-0`}>{statusLabel}</Badge>
          </div>
        </DialogHeader>
        <div className="min-h-0 space-y-4 overflow-y-auto overflow-x-hidden">
          <section className="space-y-3 rounded-md border border-emerald-100 bg-emerald-50/70 p-4" aria-labelledby="inventory-item-information-heading">
            <h3 id="inventory-item-information-heading" className="text-sm font-semibold text-emerald-900">Item Information</h3>
            <div className="min-w-0">
              <p className="text-xs font-medium text-emerald-800">Item Name</p>
              <p className="mt-1 break-words text-lg font-semibold text-slate-900">{item.name.trim() || "N/A"}</p>
            </div>
            <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-500">Material ID</p>
                <p className="mt-1 break-words text-sm font-semibold text-slate-900">{item.id.trim() || "N/A"}</p>
              </div>
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-500">Category</p>
                <p className="mt-1 break-words text-sm font-semibold text-slate-900">{item.category.trim() || "N/A"}</p>
              </div>
            </div>
          </section>
          <section className="space-y-3" aria-labelledby="inventory-stock-information-heading">
            <h3 id="inventory-stock-information-heading" className="text-sm font-semibold text-slate-900">Stock Information</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-h-24 rounded-md border border-slate-200 bg-slate-50 p-4">
                <p className="text-xs font-medium text-slate-500">Current Stock / On Hand</p>
                <p className="mt-2 break-words text-xl font-semibold tabular-nums text-slate-900">{getInventoryOnHandLabel(item.onHand, item.unit)}</p>
              </div>
              <div className="min-h-24 rounded-md border border-slate-200 bg-slate-50 p-4">
                <p className="text-xs font-medium text-slate-500">Minimum Stock Level</p>
                <p className="mt-2 break-words text-xl font-semibold tabular-nums text-slate-900">{getInventoryOnHandLabel(getMinimumStock(item), item.unit)}</p>
              </div>
            </div>
          </section>
          <section className="space-y-3" aria-labelledby="inventory-additional-details-heading">
            <h3 id="inventory-additional-details-heading" className="text-sm font-semibold text-slate-900">Additional Details</h3>
            <div className="grid grid-cols-1 gap-x-8 gap-y-3 rounded-md border border-slate-200 bg-white p-4 sm:grid-cols-2">
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-500">Unit Cost</p>
                <p className="mt-1 break-words text-sm font-semibold text-slate-900">₱{item.cost.toFixed(2)}</p>
              </div>
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-500">Supplier</p>
                <p className="mt-1 break-words text-sm font-semibold text-slate-900">{item.supplier?.trim() || "N/A"}</p>
              </div>
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-500">Date Received</p>
                <p className="mt-1 break-words text-sm font-semibold text-slate-900">{item.dateReceived ? formatSystemDate(item.dateReceived) : "N/A"}</p>
              </div>
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-500">Expiration Date</p>
                <p className="mt-1 break-words text-sm font-semibold text-slate-900">{item.expiry.trim() || "N/A"}</p>
              </div>
              <div className="min-w-0 border-t border-slate-200 pt-3 sm:col-span-2">
                <p className="text-xs font-medium text-slate-500">Last Updated</p>
                <p className="mt-1 break-words text-sm font-semibold text-slate-900">{item.updatedAtTimestamp ? formatDatabaseDateTime(item.updatedAtTimestamp) : "N/A"}</p>
              </div>
            </div>
          </section>
        </div>
        <DialogFooter className="shrink-0 border-t border-slate-200 pt-4">
          <Button variant="outline" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const ADD_NEW_CATEGORY_ACTION = Symbol("inventory-add-new-category");

function CategorySelectWithAdd({
  value,
  onChange,
  categories,
  knownCategories = categories,
  onAddCategory,
  onDeleteCategory,
  showAddButton = true,
  showDeleteButtons = true,
  showConditionalAdd = false,
}: {
  value: string;
  onChange: (value: string) => void;
  categories: string[];
  knownCategories?: string[];
  onAddCategory: (value: string) => string;
  onDeleteCategory?: (value: string) => void;
  showAddButton?: boolean;
  showDeleteButtons?: boolean;
  showConditionalAdd?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [newCategory, setNewCategory] = useState("");
  const [addingCategory, setAddingCategory] = useState(false);
  const [categoryBeforeAdd, setCategoryBeforeAdd] = useState("");
  const [categoryNameAttempted, setCategoryNameAttempted] = useState(false);
  const categoryInputId = React.useId();
  const menuRef = React.useRef<HTMLDivElement | null>(null);
  const categoryNameError = getInventoryCategoryNameError(newCategory, knownCategories);
  const showCategoryNameError = categoryNameAttempted || Boolean(newCategory.trim());

  useEffect(() => {
    if (!menuOpen) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    return () => document.removeEventListener("mousedown", closeOnOutsideClick);
  }, [menuOpen]);

  const saveCategory = () => {
    const saved = onAddCategory(newCategory);
    if (!saved) {
      toast.error("Category name is required");
      return;
    }
    onChange(saved);
    setNewCategory("");
    setOpen(false);
    toast.success("Category added");
  };

  const selectCategoryOption = (selection: string | typeof ADD_NEW_CATEGORY_ACTION) => {
    setMenuOpen(false);

    if (selection === ADD_NEW_CATEGORY_ACTION) {
      if (!addingCategory) {
        setCategoryBeforeAdd(value);
      }
      onChange("");
      setNewCategory("");
      setCategoryNameAttempted(false);
      setAddingCategory(true);
      return;
    }

    onChange(selection);
    setNewCategory("");
    setCategoryNameAttempted(false);
    setAddingCategory(false);
    setCategoryBeforeAdd("");
  };

  const saveConditionalCategory = () => {
    setCategoryNameAttempted(true);
    if (categoryNameError) {
      toast.error(categoryNameError);
      return;
    }

    const saved = onAddCategory(normalizeInventoryCategoryName(newCategory));
    if (!saved) {
      toast.error("A category with this name already exists.");
      return;
    }

    onChange(saved);
    setNewCategory("");
    setCategoryNameAttempted(false);
    setAddingCategory(false);
    setCategoryBeforeAdd("");
    toast.success("Category added to this form");
  };

  const cancelConditionalCategory = () => {
    onChange(categoryBeforeAdd);
    setNewCategory("");
    setCategoryNameAttempted(false);
    setAddingCategory(false);
    setCategoryBeforeAdd("");
  };

  const deleteCategory = (event: React.MouseEvent, category: string) => {
    event.preventDefault();
    event.stopPropagation();
    if (value === category) onChange("");
    onDeleteCategory?.(category);
  };

  return (
    <div className={showConditionalAdd ? "flex flex-col gap-2" : "flex gap-2"}>
      <div ref={menuRef} className="relative min-w-0 flex-1">
        <button
          type="button"
          className="flex min-h-9 w-full items-center justify-between gap-2 rounded-md border border-input bg-input-background px-3 py-2 text-left text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
          onClick={() => setMenuOpen((current) => !current)}
        >
          <span className={`min-w-0 whitespace-normal break-words ${value ? "" : "text-muted-foreground"}`}>
            {value || "Select category"}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        </button>
        {menuOpen && (
          <div className="absolute left-0 top-[calc(100%+4px)] z-50 max-h-72 w-[min(520px,calc(100vw-2rem))] overflow-y-auto rounded-md border bg-white p-1 shadow-md">
            {categories.length === 0 ? (
              <div className="px-3 py-2 text-sm text-muted-foreground">No categories available</div>
            ) : categories.map((category) => (
              <div
                key={category}
                role="option"
                aria-selected={value === category}
                className={`grid min-h-10 ${showDeleteButtons ? "grid-cols-[1.25rem_minmax(0,1fr)_2rem]" : "grid-cols-[1.25rem_minmax(0,1fr)]"} items-center gap-2 rounded px-2 py-2 text-sm leading-snug hover:bg-slate-100 ${value === category ? "bg-slate-100" : ""}`}
                onClick={() => selectCategoryOption(category)}
              >
                <span className="flex h-5 w-5 items-center justify-center text-emerald-700">
                  {value === category && <Check className="h-4 w-4" />}
                </span>
                <span className="min-w-0 whitespace-normal break-words">{category}</span>
                {showDeleteButtons && (
                  <button
                    type="button"
                    aria-label={`Delete ${category}`}
                    title="Delete category"
                    className="inline-flex h-7 w-7 items-center justify-center rounded text-red-600 hover:bg-red-50"
                    onClick={(event) => deleteCategory(event, category)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}
            {showConditionalAdd && (
              <button
                type="button"
                aria-label="Other — Add New Category"
                className="flex min-h-10 w-full items-center gap-2 rounded border-t border-slate-100 px-3 py-2 text-left text-sm font-medium text-emerald-700 hover:bg-emerald-50"
                onClick={() => selectCategoryOption(ADD_NEW_CATEGORY_ACTION)}
              >
                <Plus className="h-4 w-4 shrink-0" />
                <span>Other — Add New Category</span>
              </button>
            )}
          </div>
        )}
      </div>
      {showAddButton && (
        <Button type="button" variant="outline" className="shrink-0 px-3" onClick={() => setOpen(true)} title="Add New Category">
          <Plus className="h-4 w-4 mr-1" />Add Category
        </Button>
      )}
      {showAddButton && <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-[calc(100vw-1rem)] sm:!max-w-[420px]">
          <DialogHeader>
            <DialogTitle>Add New Category</DialogTitle>
          </DialogHeader>
          <div className="space-y-1">
            <Label>Category Name</Label>
            <Input value={newCategory} onChange={(event) => setNewCategory(event.target.value)} placeholder="Enter category name" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={saveCategory}>Save Category</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
      {showConditionalAdd && addingCategory && (
        <div className="space-y-2 rounded-md border border-emerald-200 bg-emerald-50/50 p-3">
          <Label htmlFor={categoryInputId}>New Category Name <span className="text-red-500">*</span></Label>
          <Input
            id={categoryInputId}
            value={newCategory}
            onChange={(event) => setNewCategory(event.target.value)}
            placeholder="Enter category name"
            required
            aria-invalid={showCategoryNameError && Boolean(categoryNameError)}
          />
          {showCategoryNameError && categoryNameError && (
            <p className="text-xs text-red-600" role="alert">{categoryNameError}</p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={cancelConditionalCategory}>Cancel</Button>
            <Button type="button" className="bg-emerald-600 hover:bg-emerald-700" onClick={saveConditionalCategory}>
              Add &amp; Select
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function EditItemDialog({ item, onClose, onSave, categories }: {
  item: InventoryItem | null;
  onClose: () => void;
  onSave: (i: InventoryItem) => Promise<void>;
  categories: string[];
}) {
  const [form, setForm] = useState<InventoryItem | null>(item);
  const [saving, setSaving] = useState(false);
  const [draftCategories, setDraftCategories] = useState(categories);
  const hasExpiration = form ? !isNoExpiration(form.expiry) : false;

  useEffect(() => {
    setForm(item ? { ...item, editReason: "" } : null);
    setDraftCategories(categories);
    setSaving(false);
  }, [item, categories]);

  const addDraftCategory = (value: string) => {
    const cleaned = normalizeInventoryCategoryName(value);
    if (getInventoryCategoryNameError(cleaned, draftCategories)) return "";

    setDraftCategories((current) => mergeCategories(current, [cleaned]));
    return cleaned;
  };

  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[calc(100vw-1rem)] sm:!max-w-[640px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-emerald-700">
            <Edit className="h-5 w-5" />Edit Inventory Item
          </DialogTitle>
          <DialogDescription>
            Update item details and record the reason for inventory corrections.
          </DialogDescription>
        </DialogHeader>
        {form && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1 md:col-span-2">
              <Label>Item Name</Label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label>Category</Label>
              <CategorySelectWithAdd
                value={form.category}
                onChange={(value) => setForm({ ...form, category: value })}
                categories={getSelectableInventoryCategories(draftCategories)}
                knownCategories={draftCategories}
                onAddCategory={addDraftCategory}
                showAddButton={false}
                showDeleteButtons={false}
                showConditionalAdd
              />
            </div>
            <div className="space-y-1">
              <Label>Unit</Label>
              <Select value={form.unit} onValueChange={(v) => setForm({ ...form, unit: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["kg", "L", "pcs", "roll", "pair", "bag", "Pairs", "Sack"].map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Stock Date</Label>
              <InventoryDateInput value={form.stockDate} onChange={(value) => setForm({ ...form, stockDate: value })} />
            </div>
            <div className="space-y-1">
              <Label>Unit Cost (₱)</Label>
              <Input type="number" step="0.01" value={form.cost} onChange={(e) => setForm({ ...form, cost: Number(e.target.value) })} />
            </div>
            <div className="space-y-1">
              <Label>Minimum Stock</Label>
              <Input type="number" value={getMinimumStock(form)} onChange={(e) => setForm({ ...form, minimumStock: Number(e.target.value) || 0 })} />
            </div>
            <div className="space-y-1">
              <Label>Supplier</Label>
              <Input value={form.supplier ?? ""} onChange={(e) => setForm({ ...form, supplier: e.target.value })} placeholder="Supplier name" />
            </div>
            <div className="space-y-1 md:col-span-2">
              <Label>Expiration Date</Label>
              <InventoryDateInput
                value={hasExpiration ? form.expiry : ""}
                disabled={!hasExpiration}
                className={!hasExpiration ? "bg-slate-100 text-muted-foreground" : ""}
                onChange={(value) => setForm({ ...form, expiry: value })}
              />
              <div className="hidden">
              <Input value={form.expiry} onChange={(e) => setForm({ ...form, expiry: e.target.value })} placeholder="MM/YYYY or —" />
            </div>
            <div className="flex items-center gap-2">
                <Checkbox
                  id="edit-item-has-expiration"
                  checked={hasExpiration}
                  onCheckedChange={(checked) => setForm({ ...form, expiry: checked === true ? "" : "No Expiration Date" })}
                />
                <Label htmlFor="edit-item-has-expiration">This item has an expiration date</Label>
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-muted-foreground">Date Created</Label>
              <Input value={getCreatedAt(form)} disabled />
            </div>
            <div className="space-y-1">
              <Label className="text-muted-foreground">Last Updated</Label>
              <Input value={getUpdatedAt(form)} disabled />
            </div>
            <div className="space-y-1 md:col-span-2">
              <Label>Reason for Editing <span className="text-red-500">*</span></Label>
              <Textarea value={form.editReason ?? ""} onChange={(event) => setForm({ ...form, editReason: event.target.value })} placeholder="Explain the correction or item update." />
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button
            className="bg-emerald-600 hover:bg-emerald-700"
            disabled={saving}
            onClick={async () => {
              if (!form) return;
              if (!form.editReason?.trim()) {
                toast.error("Reason for editing is required");
                return;
              }
              if (!form.category.trim()) {
                toast.error("Select or add a category before saving.");
                return;
              }
              setSaving(true);
              await onSave({ ...form, expiry: hasExpiration ? form.expiry : "No Expiration Date", updatedAt: todayInputDate() });
              setSaving(false);
            }}
          >
            {saving ? "Saving..." : "Save Changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface StockInRow { name: string; category: string; qty: string; unit: string; cost: string; expiry: string; hasExpiration: boolean; minimumStock: string; supplier: string; notes: string }

const CATEGORY_PREFIX: Record<string, string> = {
  "Fertilizers and Soil Inputs": "FERT",
  "Chemicals and Crop Protection Materials": "CHEM",
  "Farm Materials": "FARM",
  "Packaging Materials": "PACK",
  "Other Supplies": "MISC",
};

function materialCategoryPrefix(category: string): string {
  return CATEGORY_PREFIX[category] ?? (category.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 4) || "ITEM");
}

function generateMaterialId(category: string, rowIndex: number, rows: StockInRow[], items: InventoryItem[]): string {
  const prefix = materialCategoryPrefix(category);
  const existingCount = items.filter((s) => materialCategoryPrefix(s.category) === prefix).length;
  const offsetInForm = rows.slice(0, rowIndex).filter((r) => materialCategoryPrefix(r.category) === prefix).length;
  const next = existingCount + offsetInForm + 1;
  return `${prefix}-${String(next).padStart(3, "0")}`;
}

function AddInventoryItem({ open, onOpenChange, items, setItems, setHistory, user, categories }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: InventoryItem[];
  setItems: React.Dispatch<React.SetStateAction<InventoryItem[]>>;
  setHistory: React.Dispatch<React.SetStateAction<StockHistoryRow[]>>;
  user: User;
  categories: string[];
}) {
  const [today, setToday] = useState(todayInputDate);
  const [date, setDate] = useState(today);
  const [draftCategories, setDraftCategories] = useState(categories);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const previousTodayRef = React.useRef(today);
  const dateWasSelectedRef = React.useRef(false);
  const dateError = getInventoryReceivedDateError(date, today);
  const [rows, setRows] = useState<StockInRow[]>([
    { name: "", category: "", qty: "", unit: "kg", cost: "", expiry: "", hasExpiration: false, minimumStock: "", supplier: "", notes: "" },
  ]);

  React.useEffect(() => {
    if (!open) {
      setDraftCategories(categories);
    }
  }, [open, categories]);

  const addDraftCategory = (value: string) => {
    const cleaned = normalizeInventoryCategoryName(value);
    if (getInventoryCategoryNameError(cleaned, draftCategories)) {
      return "";
    }

    setDraftCategories((current) => mergeCategories(current, [cleaned]));
    return cleaned;
  };

  React.useEffect(() => {
    if (!open) return;
    const openedToday = todayInputDate();
    previousTodayRef.current = openedToday;
    dateWasSelectedRef.current = false;
    setToday(openedToday);
    setDate(openedToday);
    setNotes("");
    setRows([{ name: "", category: "", qty: "", unit: "kg", cost: "", expiry: "", hasExpiration: false, minimumStock: "", supplier: "", notes: "" }]);

    const refreshManilaDate = () => {
      const currentToday = todayInputDate();
      const previousToday = previousTodayRef.current;
      if (currentToday === previousToday) return;

      previousTodayRef.current = currentToday;
      setToday(currentToday);
      setDate((selectedDate) => refreshInventoryReceivedDateDefault(
        selectedDate,
        previousToday,
        currentToday,
        dateWasSelectedRef.current,
      ));
    };

    const intervalId = window.setInterval(refreshManilaDate, 30_000);
    return () => window.clearInterval(intervalId);
  }, [open]);

  const update = (i: number, k: keyof StockInRow, v: string) =>
    setRows(rows.map((r, idx) => (idx === i ? { ...r, [k]: v } : r)));

  const updateExpirationFlag = (i: number, checked: boolean) =>
    setRows(rows.map((r, idx) => (idx === i ? { ...r, hasExpiration: checked, expiry: checked ? r.expiry : "" } : r)));

  const expirationDateError = "Expiration date must be later than today and the date received.";

  const handleSave = async () => {
    if (dateError) {
      toast.error(dateError);
      return;
    }
    if (rows.some((r) => !r.category)) { toast.error("Category is required for each item"); return; }
    if (rows.some((r) => !r.name.trim() || !r.qty.trim() || !r.cost.trim())) {
      toast.error("Item Name, Quantity, and Unit Cost are required");
      return;
    }
    if (rows.some((r) => r.hasExpiration && getInventoryExpirationDateError(r.expiry, date, today))) {
      toast.error(expirationDateError);
      return;
    }
    const validRows = rows.map((row, index) => ({
      ...row,
      id: generateMaterialId(row.category, index, rows, items),
      qtyValue: Number(row.qty) || 0,
      costValue: Number(row.cost) || 0,
      minimumStockValue: Number(row.minimumStock) || 0,
      supplierValue: row.supplier.trim() || "Not specified",
      normalizedExpiry: row.hasExpiration ? row.expiry : "No Expiration Date",
      expiryValue: row.expiry || "—",
    }));

    setSaving(true);
    try {
      const savedItems: InventoryItem[] = [];

      for (const row of validRows) {
        const saved = await createInventoryItem({
          item_code: row.id,
          name: row.name.trim(),
          category: row.category,
          unit: row.unit,
          on_hand: row.qtyValue,
          minimum_stock: row.minimumStockValue,
          unit_cost: row.costValue,
          stock_date: date,
          expiry_date: row.hasExpiration ? row.expiry : null,
          supplier: row.supplierValue,
          notes: row.notes.trim() || notes.trim(),
          user_id: currentUserId(user),
          user_name: user.name,
        });
        savedItems.push(mapInventoryItem(saved));
      }

      setItems((current) => [...savedItems, ...current]);
      setHistory((current) => [
        ...validRows.map((row, index) => ({
          date: formatDateTime(date),
          material: row.name.trim(),
          type: "Stock In",
          qty: row.qtyValue,
          unit: row.unit,
          reason: row.notes.trim() || notes.trim() || "Received materials into inventory",
          account: user.name,
          ref: `RC-${date.slice(0, 4)}-${String(current.length + index + 1).padStart(4, "0")}`,
          previousBalance: 0,
          updatedBalance: row.qtyValue,
        })),
        ...current,
      ]);

      toast.success("Inventory item saved to the database");
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to save inventory item.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="!max-w-[1240px] w-[calc(100vw-1rem)] max-h-[88dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-emerald-700">
            <Plus className="h-5 w-5" />Add Inventory Item
          </DialogTitle>
          <DialogDescription>Register newly received materials into the inventory.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="rounded-md border bg-slate-50 p-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div className="space-y-1">
                <Label>Date Received <span className="text-red-500">*</span></Label>
                <InventoryDateInput
                  value={date}
                  onChange={(value) => {
                    dateWasSelectedRef.current = true;
                    setDate(value);
                  }}
                  max={today}
                  ariaInvalid={Boolean(dateError)}
                />
                {dateError && <p className="text-xs text-red-600" role="alert">{dateError}</p>}
              </div>
              <div className="flex items-end md:col-span-2">
                <p className="text-xs text-muted-foreground">Material ID is generated automatically based on the selected category prefix.</p>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            {rows.map((r, i) => {
              const match = items.find((s) => s.active !== false && s.name.toLowerCase() === r.name.trim().toLowerCase());
              const expiryConflict = !!(match && r.expiry.trim() && match.expiry !== "—" && match.expiry !== r.expiry.trim());
              const expiryError = r.hasExpiration ? getInventoryExpirationDateError(r.expiry, date, today) : null;
              return (
              <div key={i} className="grid grid-cols-1 gap-4 rounded-md border bg-white p-4 md:grid-cols-12">
                <div className="flex items-center justify-between border-b pb-2 md:col-span-12">
                  <div>
                    <div className="text-sm font-semibold">Item Row {i + 1}</div>
                    <div className="text-xs text-muted-foreground">{r.category ? `Material ID: ${generateMaterialId(r.category, i, rows, items)}` : "Choose a category to generate a Material ID"}</div>
                  </div>
                  <button
                    className="inline-flex h-9 w-9 items-center justify-center rounded border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-40"
                    disabled={rows.length === 1 || saving}
                    onClick={() => setRows(rows.filter((_, idx) => idx !== i))}
                    title="Remove item row"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <div className="space-y-1 md:col-span-6">
                  <Label>Item Name</Label>
                  <Input
                    list={`existing-items-${i}`}
                    value={r.name}
                    onChange={(e) => update(i, "name", e.target.value)}
                    placeholder={r.category ? "Type to search or enter new" : "Select a category first"}
                  />
                  <datalist id={`existing-items-${i}`}>
                    {items
                      .filter((s) => s.active !== false && (!r.category || s.category === r.category))
                      .map((s) => (
                        <option key={s.id} value={s.name} />
                      ))}
                  </datalist>
                  {match && (
                    <p className="text-xs text-emerald-700">Matches existing item: {match.id} • On Hand {match.onHand} {match.unit} • Expiry {match.expiry}</p>
                  )}
                  {expiryConflict && (
                    <p className="text-xs text-amber-700">Expiry differs from saved record ({match!.expiry}). This batch will be saved as a separate inventory entry.</p>
                  )}
                </div>
                <div className="space-y-1 md:col-span-6">
                  <Label>Category</Label>
                  <CategorySelectWithAdd
                    value={r.category}
                    onChange={(value) => update(i, "category", value)}
                    categories={getSelectableInventoryCategories(draftCategories)}
                    knownCategories={draftCategories}
                    onAddCategory={addDraftCategory}
                    showAddButton={false}
                    showDeleteButtons={false}
                    showConditionalAdd
                  />
                </div>
                <div className="space-y-1 md:col-span-3">
                  <Label>Quantity</Label>
                  <Input value={r.qty} onChange={(e) => update(i, "qty", e.target.value)} placeholder="" />
                </div>
                <div className="space-y-1 md:col-span-3">
                  <Label>Unit</Label>
                  <Select value={r.unit} onValueChange={(v) => update(i, "unit", v)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="kg">kg</SelectItem>
                      <SelectItem value="pcs">pcs</SelectItem>
                      <SelectItem value="liter">liter</SelectItem>
                      <SelectItem value="Pairs">Pairs</SelectItem>
                      <SelectItem value="Sack">Sack</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1 md:col-span-3">
                  <Label>Unit Cost (₱)</Label>
                  <Input value={r.cost} onChange={(e) => update(i, "cost", e.target.value)} placeholder="" />
                </div>
                <div className="space-y-1 md:col-span-3">
                  <Label>Minimum Stock</Label>
                  <Input value={r.minimumStock} onChange={(e) => update(i, "minimumStock", e.target.value)} placeholder="0" />
                </div>
                <div className="space-y-1 md:col-span-6">
                  <Label>Expiration Date</Label>
                  <InventoryDateInput
                    value={r.hasExpiration ? r.expiry : ""}
                    disabled={!r.hasExpiration}
                    min={addDaysInputDate(today, 1)}
                    ariaInvalid={Boolean(expiryError)}
                    className={!r.hasExpiration ? "bg-slate-100 text-muted-foreground" : ""}
                    onChange={(value) => update(i, "expiry", value)}
                  />
                  {expiryError && <p className="text-xs text-red-600" role="alert">{expiryError}</p>}
                  <div className="flex items-center gap-2 pt-2">
                    <Checkbox
                      id={`add-item-has-expiration-${i}`}
                      checked={r.hasExpiration}
                      onCheckedChange={(checked) => updateExpirationFlag(i, checked === true)}
                    />
                    <Label htmlFor={`add-item-has-expiration-${i}`}>This item has an expiration date</Label>
                  </div>
                </div>
                <div className="space-y-1 md:col-span-6">
                  <Label>Supplier</Label>
                  <Input value={r.supplier} onChange={(e) => update(i, "supplier", e.target.value)} placeholder="Supplier name" />
                </div>
              </div>
              );
            })}
            <Button variant="outline" disabled={saving} onClick={() => setRows([...rows, { name: "", category: "", qty: "", unit: "kg", cost: "", expiry: "", hasExpiration: false, minimumStock: "", supplier: "", notes: "" }])}>
              <Plus className="h-4 w-4 mr-1" />Add Item Row
            </Button>
          </div>

          <div className="sticky bottom-0 -mx-1 flex flex-col-reverse gap-2 border-t bg-white/95 px-1 pt-3 sm:flex-row sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={handleSave} disabled={saving}>
              {saving ? "Saving..." : "Save Item"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface StockInBatchRow {
  key: string;
  itemId: string;
  quantity: string;
  unitPrice: string;
  supplier: string;
  expirationDate: string;
}

function createStockInRow(): StockInBatchRow {
  return { key: createInventoryClientId(), itemId: "", quantity: "", unitPrice: "", supplier: "", expirationDate: "" };
}

function createStockInIdempotencyKey(): string {
  return createInventoryClientId();
}

function StockIn({ open, onOpenChange, items, setItems, setHistory, user }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: InventoryItem[];
  setItems: React.Dispatch<React.SetStateAction<InventoryItem[]>>;
  setHistory: React.Dispatch<React.SetStateAction<StockHistoryRow[]>>;
  user: User;
}) {
  const activeItems = items.filter((item) => item.active !== false).slice().sort((a, b) => a.name.localeCompare(b.name));
  const [rows, setRows] = useState<StockInBatchRow[]>(() => [createStockInRow()]);
  const [reference, setReference] = useState(generateStockInReference());
  const [dateReceived, setDateReceived] = useState("");
  const [remarks, setRemarks] = useState("");
  const [saving, setSaving] = useState(false);
  const idempotencyRef = React.useRef<{ fingerprint: string; key: string } | null>(null);

  const updateRow = (rowKey: string, update: Partial<StockInBatchRow>) => {
    setRows((current) => current.map((row) => row.key === rowKey ? { ...row, ...update } : row));
  };

  const handleItemChange = (rowKey: string, value: string) => {
    const item = activeItems.find((inventoryItem) => inventoryItem.id === value);
    updateRow(rowKey, {
      itemId: value,
      unitPrice: item ? String(item.cost || "") : "",
      supplier: item?.supplier ?? "",
      expirationDate: item && !isNoExpiration(item.expiry) ? item.expiry : "",
    });
  };

  const resetForm = () => {
    setRows([createStockInRow()]);
    setReference(generateStockInReference());
    setDateReceived("");
    setRemarks("");
    idempotencyRef.current = null;
  };

  useEffect(() => {
    if (open) {
      setDateReceived("");
      setReference(generateStockInReference());
      setRows([createStockInRow()]);
      setRemarks("");
      idempotencyRef.current = null;
    }
  }, [open]);

  const handleSaveToDatabase = async () => {
    if (!dateReceived) {
      toast.error("Date received is required");
      return;
    }
    if (!reference.trim()) {
      toast.error("Receipt or delivery reference number is required");
      return;
    }

    const selectedRows = rows.map((row) => ({
      row,
      item: activeItems.find((item) => item.id === row.itemId),
      quantity: Number(row.quantity),
      unitPrice: Number(row.unitPrice),
    }));
    if (selectedRows.length === 0 || selectedRows.some(({ item }) => !item)) {
      toast.error("Select an inventory item for every row");
      return;
    }
    if (selectedRows.some(({ quantity }) => !Number.isFinite(quantity) || quantity <= 0)) {
      toast.error("Every quantity must be greater than zero");
      return;
    }
    if (selectedRows.some(({ unitPrice }) => !Number.isFinite(unitPrice) || unitPrice <= 0)) {
      toast.error("Every unit price must be greater than zero");
      return;
    }
    if (selectedRows.some(({ row }) => !row.supplier.trim())) {
      toast.error("Supplier is required for every item");
      return;
    }
    if (selectedRows.some(({ item, row }) => item && isNoExpiration(item.expiry) && row.expirationDate)) {
      toast.error("Items without expiration dates cannot have an expiration date");
      return;
    }
    const itemIds = selectedRows.map(({ item }) => inventoryRecordId(item!));
    if (new Set(itemIds).size !== itemIds.length) {
      toast.error("An inventory item can only appear once in a Stock-In batch");
      return;
    }

    const payload = {
      receipt_no: reference.trim(),
      stock_date: dateReceived,
      notes: remarks.trim() || undefined,
      items: selectedRows.map(({ row, item, quantity, unitPrice }) => ({
        inventory_item_id: inventoryRecordId(item!),
        quantity,
        unit_cost: unitPrice,
        supplier: row.supplier.trim(),
        expiry_date: row.expirationDate || null,
      })),
    };
    const fingerprint = JSON.stringify({
      ...payload,
      items: payload.items.slice().sort((left, right) => left.inventory_item_id - right.inventory_item_id),
    });
    if (idempotencyRef.current?.fingerprint !== fingerprint) {
      idempotencyRef.current = { fingerprint, key: createStockInIdempotencyKey() };
    }
    const idempotencyKey = idempotencyRef.current.key;

    setSaving(true);
    try {
      const saved = await stockInInventoryBatch({
        ...payload,
        idempotency_key: idempotencyKey,
      });
      const historyRows: StockHistoryRow[] = (saved.items ?? []).map((line: any) => {
        const savedItem = mapInventoryItem(line.inventory_item);
        return {
          date: formatDateTime(line.stock_date),
          material: savedItem.name,
          type: "Stock In",
          qty: Number(line.quantity),
          unit: line.unit,
          reason: `${line.reason}${remarks.trim() ? ` Remarks: ${remarks.trim()}` : ""}`,
          account: user.name,
          ref: line.reference_no,
          receiptNo: line.receipt_no,
          unitCost: Number(line.unit_cost),
          totalAmount: Number(line.quantity) * Number(line.unit_cost),
          previousBalance: Number(line.previous_balance),
          updatedBalance: Number(line.updated_balance),
          category: savedItem.category,
        };
      });

      setItems((current) => current.map((item) => {
        const savedLine = saved.items.find((line: any) => Number(line.inventory_item.id) === inventoryRecordId(item));
        return savedLine ? mapInventoryItem(savedLine.inventory_item) : item;
      }));
      setHistory((current) => [...historyRows, ...current]);
      toast.success(`Stock-In batch ${saved.receipt_no} saved with ${historyRows.length} item${historyRows.length === 1 ? "" : "s"}`);
      resetForm();
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to save stock-in transaction.");
    } finally {
      setSaving(false);
    }
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && !saving) {
      resetForm();
    }
    onOpenChange(nextOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="!max-w-[860px] w-[calc(100vw-1rem)] max-h-[86dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-emerald-700">
            <ArrowDownCircle className="h-5 w-5" />Stock-In
          </DialogTitle>
          <DialogDescription>Record received materials and update inventory balances.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="space-y-1">
              <Label>Date Received <span className="text-red-500">*</span></Label>
              <InventoryDateInput value={dateReceived} onChange={setDateReceived} disabled={saving} />
            </div>
            <div className="space-y-1 md:col-span-2">
              <Label>Receipt / Delivery Ref. <span className="text-red-500">*</span></Label>
              <Input value={reference} onChange={(event) => setReference(event.target.value)} placeholder="Receipt or delivery reference" disabled={saving} />
            </div>
          </div>

          <div className="space-y-3">
            {rows.map((row, index) => {
              const selectedItem = activeItems.find((item) => item.id === row.itemId);
              const quantityValue = Number(row.quantity) || 0;
              const unitPriceValue = Number(row.unitPrice) || 0;
              const selectedItemHasExpiration = selectedItem !== undefined && !isNoExpiration(selectedItem.expiry);
              const unavailableItems = activeItems.filter((item) => !rows.some((otherRow) => otherRow.key !== row.key && otherRow.itemId === item.id));

              return (
                <div key={row.key} className="rounded-md border p-3 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold">Item {index + 1}</h3>
                    <Button variant="outline" size="sm" onClick={() => setRows((current) => current.filter((candidate) => candidate.key !== row.key))} disabled={saving || rows.length === 1}>Remove Item Row</Button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div className="space-y-1 md:col-span-2">
                      <Label>Inventory Item <span className="text-red-500">*</span></Label>
                      <Select value={row.itemId} onValueChange={(value) => handleItemChange(row.key, value)} disabled={saving}>
                        <SelectTrigger><SelectValue placeholder="Select inventory item" /></SelectTrigger>
                        <SelectContent>
                          {unavailableItems.map((item) => <SelectItem key={item.id} value={item.id}>{item.name} • {item.id}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label>Quantity Added <span className="text-red-500">*</span></Label>
                      <div className="flex">
                        <Input className="rounded-r-none" type="number" min="0.01" step="0.01" value={row.quantity} onChange={(event) => updateRow(row.key, { quantity: event.target.value })} placeholder="0" disabled={saving} />
                        <span className="inline-flex h-9 min-w-16 items-center justify-center rounded-r-md border border-l-0 bg-muted px-3 text-sm text-muted-foreground">{selectedItem?.unit || "Unit"}</span>
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label>Unit Price (₱) <span className="text-red-500">*</span></Label>
                      <Input type="number" min="0.01" step="0.01" value={row.unitPrice} onChange={(event) => updateRow(row.key, { unitPrice: event.target.value })} placeholder="0.00" disabled={saving} />
                    </div>
                    <div className="space-y-1">
                      <Label>Supplier <span className="text-red-500">*</span></Label>
                      <Input value={row.supplier} onChange={(event) => updateRow(row.key, { supplier: event.target.value })} placeholder="Supplier name" disabled={saving} />
                    </div>
                    <div className="space-y-1 md:col-span-2">
                      <Label>Expiration Date</Label>
                      {selectedItemHasExpiration ? <InventoryDateInput value={row.expirationDate} onChange={(value) => updateRow(row.key, { expirationDate: value })} disabled={saving} /> : (
                        <Input value={selectedItem ? "Not applicable — No expiration date" : ""} placeholder="Select an inventory item" disabled />
                      )}
                    </div>
                  </div>
                  {selectedItem && (
                    <div className="rounded-md bg-slate-50 p-3 text-sm">
                      <div className="font-medium">{selectedItem.name}</div>
                      <div className="text-muted-foreground">Saved unit: {selectedItem.unit} • Current balance: {selectedItem.onHand} {selectedItem.unit} • New balance: {selectedItem.onHand + quantityValue} {selectedItem.unit} • Line amount: ₱{(quantityValue * unitPriceValue).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} • Status: {deriveStatus({ ...selectedItem, onHand: selectedItem.onHand + quantityValue })}</div>
                    </div>
                  )}
                </div>
              );
            })}
            <Button variant="outline" onClick={() => setRows((current) => [...current, createStockInRow()])} disabled={saving || rows.length >= 50}>Add Item Row</Button>
          </div>

          <div className="rounded-md border bg-slate-50 p-3 text-sm">
            <div className="font-medium">Batch Summary</div>
            <div className="mt-1 space-y-1 text-muted-foreground">
              {rows.map((row, index) => {
                const item = activeItems.find((candidate) => candidate.id === row.itemId);
                return <div key={row.key}>{item ? `${index + 1}. ${item.name} — ${Number(row.quantity) || 0} ${item.unit} at ₱${(Number(row.unitPrice) || 0).toFixed(2)}` : `${index + 1}. Select an inventory item`}</div>;
              })}
              <div className="pt-1 font-medium text-foreground">{rows.length} item row{rows.length === 1 ? "" : "s"} • Shared receipt: {reference || "—"}</div>
            </div>
          </div>

          <div className="space-y-1">
            <Label>Remarks</Label>
            <Textarea value={remarks} onChange={(event) => setRemarks(event.target.value)} placeholder="Optional receiving notes, condition, or delivery remarks." disabled={saving} />
          </div>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
            <Button variant="outline" onClick={() => handleOpenChange(false)} disabled={saving}>Cancel</Button>
            <Button variant="outline" onClick={resetForm} disabled={saving}>Clear</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={handleSaveToDatabase} disabled={saving}>
              <ArrowDownCircle className="h-4 w-4 mr-1" />{saving ? "Saving..." : "Save Stock-In"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ReleaseMaterials({ open, onOpenChange, items, setItems, setCredits, setBorrowedRows, setHistory, user, beneficiaries }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: InventoryItem[];
  setItems: React.Dispatch<React.SetStateAction<InventoryItem[]>>;
  setCredits: React.Dispatch<React.SetStateAction<CreditRow[]>>;
  setBorrowedRows: React.Dispatch<React.SetStateAction<BorrowedMaterialRow[]>>;
  setHistory: React.Dispatch<React.SetStateAction<StockHistoryRow[]>>;
  user: User;
  beneficiaries: BeneficiaryOption[];
}) {
  const today = todayInputDate();
  const [type, setType] = useState("direct");
  const [slipNo, setSlipNo] = useState(generateReleaseSlip(today));
  const [date, setDate] = useState(today);
  const [beneficiary, setBeneficiary] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [materialId, setMaterialId] = useState("");
  const [qty, setQty] = useState("");
  const [unitPrice, setUnitPrice] = useState("");
  const [savingRelease, setSavingRelease] = useState(false);
  const selectedItem = items.find((item) => item.id === materialId);
  const selectedBeneficiaryOption = beneficiaries.find((item) => item.id === beneficiary);
  const selectedBeneficiaryName = selectedBeneficiaryOption?.name.trim() ?? "";
  const recipientName = selectedBeneficiaryName || customerName.trim();
  const qtyValue = Number(qty) || 0;
  const unitPriceValue = Number(unitPrice) || 0;
  const totalAmount = qtyValue * unitPriceValue;

  const resetReleaseForm = () => {
    setType("direct");
    setBeneficiary("");
    setCustomerName("");
    setMaterialId("");
    setQty("");
    setUnitPrice("");
    const today = todayInputDate();
    setSlipNo(generateReleaseSlip(today));
    setDate(today);
  };

  useEffect(() => {
    if (open) {
      const today = todayInputDate();
      setSlipNo(generateReleaseSlip(today));
      setDate(today);
    }
  }, [open]);

  const releaseHistoryType = () => {
    if (type === "credit") return "Credit Issued";
    return "Direct Release";
  };

  const handleSaveReleaseToDatabase = async () => {
    if (!slipNo.trim() || !selectedItem || qtyValue <= 0) {
      toast.error("Transaction number, material, and quantity are required");
      return;
    }
    if (type === "credit" && !selectedBeneficiaryName) {
      toast.error("Beneficiary is required for beneficiary credit releases");
      return;
    }
    if (!recipientName) {
      toast.error("Beneficiary or customer name is required");
      return;
    }
    if (unitPriceValue <= 0) {
      toast.error("Unit price must be greater than zero");
      return;
    }
    if (qtyValue > selectedItem.onHand) {
      toast.error(`Only ${selectedItem.onHand} ${selectedItem.unit} available for ${selectedItem.name}`);
      return;
    }

    setSavingRelease(true);
    try {
      const saved = await releaseInventoryItem(inventoryRecordId(selectedItem), {
        quantity: qtyValue,
        unit_cost: unitPriceValue,
        reference_no: slipNo.trim(),
        stock_date: date,
        release_type: type,
        beneficiary_id: selectedBeneficiaryOption?.dbId || undefined,
        beneficiary_account_id: selectedBeneficiaryOption?.code || undefined,
        beneficiary: recipientName,
        purpose: `${type === "credit" ? "Beneficiary credit" : "Cash"} release to ${recipientName}`,
        payment_method: type === "credit" ? "Beneficiary Credit" : "Cash",
        notes: `Payment Method: ${type === "credit" ? "Beneficiary Credit" : "Cash"}.`,
        user_id: currentUserId(user),
        user_name: user.name,
      });
      const savedItem = mapInventoryItem(saved.item ?? saved);

      setItems((current) => current.map((item) => item.id === selectedItem.id ? savedItem : item));

      if (type === "credit") {
        setCredits((current) => [
          saved.credit ? mapCreditTransaction(saved.credit) : {
            receipt: `CR-${date.slice(0, 4)}-${String(current.length + 1).padStart(4, "0")}`,
            date: formatDateLabel(date),
            beneficiary: recipientName,
            beneficiaryId: selectedBeneficiaryOption?.code || beneficiaryAccountId(recipientName),
            material: selectedItem.name,
            qty: qtyValue,
            unit: selectedItem.unit,
            unitCost: unitPriceValue,
            amount: totalAmount,
            status: "Pending",
            remaining: totalAmount,
            slip: slipNo.trim(),
          },
          ...current,
        ]);
      }

      setHistory((current) => [
        {
          date: formatDateTime(date),
          material: selectedItem.name,
          type: releaseHistoryType(),
          qty: -qtyValue,
          unit: selectedItem.unit,
          reason: `Released to ${recipientName}. Payment Method: ${type === "credit" ? "Beneficiary Credit" : "Cash"}. Total amount: PHP ${totalAmount.toLocaleString()}. Audit: material release recorded by ${user.name}.`,
          account: user.name,
          ref: slipNo.trim(),
          beneficiary: recipientName,
          category: selectedItem.category,
          unitCost: unitPriceValue,
          totalAmount,
          paymentMethod: type === "credit" ? "Beneficiary Credit" : "Cash",
          previousBalance: selectedItem.onHand,
          updatedBalance: selectedItem.onHand - qtyValue,
        },
        ...current,
      ]);

      toast.success(type === "credit" ? "Credit release saved to Supabase" : "Release saved to Supabase");
      resetReleaseForm();
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to save material release.");
    } finally {
      setSavingRelease(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="!max-w-[1240px] w-[calc(100vw-1rem)] max-h-[88dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-emerald-700">
            <ArrowUpCircle className="h-5 w-5" />Release Materials
          </DialogTitle>
          <DialogDescription>Record cash and beneficiary credit material releases.</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="space-y-4">
            <section className="space-y-3 rounded-md border p-4">
              <h3 className="text-sm font-semibold text-slate-800">Transaction Information</h3>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="space-y-1">
                  <Label>Transaction Number <span className="text-red-500">*</span></Label>
                  <Input value={slipNo} onChange={(event) => setSlipNo(event.target.value)} placeholder="Auto-generated, e.g. RS-20260603-191245" />
                </div>
                <div className="space-y-1">
                  <Label>Transaction Date <span className="text-red-500">*</span></Label>
                  <InventoryDateInput value={date} onChange={setDate} />
                </div>
                <div className="space-y-2 md:col-span-2">
                  <Label>Payment Method <span className="text-red-500">*</span></Label>
                  <RadioGroup value={type} onValueChange={setType} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {[{ v: "direct", t: "Cash" }, { v: "credit", t: "Beneficiary Credit" }].map((option) => (
                      <label key={option.v} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-sm leading-snug ${type === option.v ? "border-emerald-500 bg-emerald-50 text-emerald-800" : "border-slate-200"}`}>
                        <RadioGroupItem value={option.v} id={`release-${option.v}`} />
                        <span className="min-w-0 whitespace-normal break-words font-medium">{option.t}</span>
                      </label>
                    ))}
                  </RadioGroup>
                </div>
              </div>
            </section>

            <section className="space-y-3 rounded-md border p-4">
              <h3 className="text-sm font-semibold text-slate-800">Beneficiary or Customer Information</h3>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="space-y-1">
                  <Label>Beneficiary or Customer Name <span className="text-red-500">*</span></Label>
                  <Select value={beneficiary} onValueChange={(value) => { setBeneficiary(value); setCustomerName(""); }}>
                    <SelectTrigger><SelectValue placeholder="Select beneficiary account" /></SelectTrigger>
                    <SelectContent>
                      {beneficiaries.length === 0 ? (
                        <SelectItem value="no-beneficiaries" disabled>No beneficiaries available</SelectItem>
                      ) : beneficiaries.map((item) => (
                        <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {type === "direct" && (
                    <Input value={customerName} onChange={(event) => { setCustomerName(event.target.value); setBeneficiary(""); }} placeholder="Or type walk-in customer name" />
                  )}
                </div>
                <div className="space-y-1">
                  <Label>Beneficiary ID</Label>
                  <Input value={selectedBeneficiaryOption?.code ?? ""} placeholder="Not applicable" disabled />
                </div>
              </div>
            </section>

            <section className="space-y-3 rounded-md border p-4">
              <h3 className="text-sm font-semibold text-slate-800">Material Information</h3>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-6">
                <div className="space-y-1 md:col-span-4">
                  <Label>Item Name <span className="text-red-500">*</span></Label>
                  <Select value={materialId} onValueChange={(value) => {
                    setMaterialId(value);
                    const item = items.find((inventoryItem) => inventoryItem.id === value);
                    if (item) setUnitPrice(String(item.cost || ""));
                  }}>
                    <SelectTrigger><SelectValue placeholder="Select an inventory item" /></SelectTrigger>
                    <SelectContent>
                      {items
                        .filter((item) => item.active !== false)
                        .slice()
                        .sort((a, b) => {
                          const av = isNoExpiration(a.expiry) ? "9999-12-31" : a.expiry;
                          const bv = isNoExpiration(b.expiry) ? "9999-12-31" : b.expiry;
                          return av.localeCompare(bv);
                        })
                        .map((item) => (
                          <SelectItem key={item.id} value={item.id}>{item.name} - Expiration: {item.expiry}</SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">Sorted by nearest expiration date.</p>
                </div>
                <div className="space-y-1 md:col-span-2">
                  <Label>Category</Label>
                  <Input value={selectedItem?.category ?? ""} placeholder="Auto-filled" disabled />
                </div>
                <div className="space-y-1 md:col-span-2">
                  <Label>Available Stock</Label>
                  <Input value={selectedItem ? `${selectedItem.onHand} ${selectedItem.unit}` : ""} placeholder="Auto-filled" disabled />
                </div>
                <div className="space-y-1 md:col-span-2">
                  <Label>Quantity to Release <span className="text-red-500">*</span></Label>
                  <Input type="number" min={0} value={qty} onChange={(event) => setQty(event.target.value)} placeholder="0" />
                </div>
                <div className="space-y-1 md:col-span-2">
                  <Label>Unit Price <span className="text-red-500">*</span></Label>
                  <Input type="number" step="0.01" value={unitPrice} onChange={(event) => setUnitPrice(event.target.value)} placeholder="0.00" />
                </div>
                <div className="space-y-1 md:col-span-2">
                  <Label>Total Amount</Label>
                  <Input value={money(totalAmount)} disabled />
                </div>
              </div>
            </section>
          </div>

          <aside className="space-y-4 rounded-md border bg-slate-50 p-4">
            <h3 className="text-sm font-semibold text-slate-800">Transaction Summary</h3>
            <div className="rounded-md border bg-white p-3 text-sm">
              <div className="text-xs text-muted-foreground">Selected Items</div>
              <div className="mt-1 font-medium">{selectedItem?.name ?? "No item selected"}</div>
              {selectedItem && <div className="text-xs text-muted-foreground">{selectedItem.category}</div>}
            </div>
            <div className="space-y-2 text-sm">
              <div className="flex items-start justify-between gap-3">
                <span className="text-muted-foreground">Payment Method</span>
                <span className="text-right font-medium">{type === "credit" ? "Beneficiary Credit" : "Cash"}</span>
              </div>
              <div className="flex items-start justify-between gap-3">
                <span className="text-muted-foreground">Total Quantity</span>
                <span className={`text-right font-medium ${getNegativeNumericTextClass(qtyValue)}`}>{qtyValue} {selectedItem?.unit ?? ""}</span>
              </div>
              <div className="flex items-start justify-between gap-3 border-t pt-3">
                <span className="font-medium">Grand Total</span>
                <span className="text-right text-xl font-semibold text-emerald-800">{money(totalAmount)}</span>
              </div>
            </div>
            <Button className="h-11 w-full bg-emerald-600 hover:bg-emerald-700" onClick={handleSaveReleaseToDatabase} disabled={savingRelease}>
              {savingRelease ? "Saving..." : "Confirm Transaction"}
            </Button>
            <Button variant="outline" className="w-full" onClick={() => { resetReleaseForm(); onOpenChange(false); }} disabled={savingRelease}>Cancel</Button>
          </aside>
        </div>
      </DialogContent>
    </Dialog>
  );

}

type CreditRow = Omit<CreditTransactionDisplayRecord, "items"> & { items?: SalesReceiptItem[] };

interface BorrowedMaterialRow {
  dbId?: number;
  id: string;
  slipNo: string;
  borrower: string;
  materialId: string;
  material: string;
  qtyBorrowed: number;
  qtyReturned: number;
  dateBorrowed: string;
  expectedReturnDate: string;
  actualReturnDate: string;
  unit: string;
  status: "Borrowed" | "Partially Returned" | "Returned" | "Overdue";
  notes?: string;
}

type CreditDeduction = CreditDeductionDisplayRecord;

const credits: CreditRow[] = [];

function beneficiaryAccountId(name: string) {
  const normalized = name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "");
  return normalized ? `BEN-${normalized}` : "";
}

function CashTransactions({ history, salesReceipts, items }: { history: StockHistoryRow[]; salesReceipts: SalesReceipt[]; items: InventoryItem[] }) {
  const [search, setSearch] = useState("");
  const [view, setView] = useState<StockHistoryRow | null>(null);
  const cashRows = [
    ...salesReceipts.filter((receipt) => receipt.payment_method === "Cash").map(salesReceiptHistoryRow),
    ...history.filter((row) => !row.receiptNo && row.qty < 0 && (row.paymentMethod || inferPaymentMethod(row.type, row.reason)) === "Cash"),
  ]
    .filter((row) => {
      const q = search.trim().toLowerCase();
      if (!q) return true;
      return `${row.receiptNo ?? row.ref} ${row.material} ${row.beneficiary ?? ""} ${row.reason}`.toLowerCase().includes(q);
    });
  const totalCollected = cashRows.reduce((sum, row) => sum + (row.totalAmount ?? Math.abs(row.qty) * (row.unitCost ?? 0)), 0);
  const viewCustomer = view ? view.beneficiary || customerFromReason(view.reason) || "-" : "-";
  const viewAmount = view ? view.totalAmount ?? Math.abs(view.qty) * (view.unitCost ?? 0) : 0;
  const viewCategory = view ? view.category || getItemCategory(items, view.material) : "-";

  const printReceipt = () => {
    const node = document.getElementById("cash-receipt-print");
    if (!node) return;
    const win = window.open("", "_blank", "width=720,height=900");
    if (!win) return;
    win.document.write(`<!doctype html><html><head><title>Cash Receipt ${view?.ref ?? ""}</title>
      <style>
        body{font-family:ui-sans-serif,system-ui,sans-serif;padding:24px;color:#0f172a}
        h1{margin:0 0 4px;font-size:18px}
        .muted{color:#64748b;font-size:12px}
        table{width:100%;border-collapse:collapse;margin-top:12px}
        th,td{border:1px solid #e2e8f0;padding:8px;font-size:13px;text-align:left}
        .right{text-align:right}
        .sig{margin-top:48px;display:flex;justify-content:space-between;font-size:12px}
        .sig div{border-top:1px solid #94a3b8;padding-top:6px;width:45%;text-align:center}
      </style></head><body>${node.innerHTML}</body></html>`);
    win.document.close();
    win.focus();
    win.print();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2"><Banknote className="h-6 w-6 text-emerald-700" />Cash Transactions</h1>
          <p className="text-muted-foreground">Completed cash payments from Sales.</p>
        </div>
        <div className="flex w-full items-center justify-end gap-3 sm:w-auto">
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="h-9 pl-8" placeholder="Search cash transactions..." value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
        <NotificationBellSlot />
        </div>
      </div>

      <Card>
        <CardContent className="p-4">
          <div className="overflow-x-auto">
            <Table className="w-full table-fixed min-w-[1050px]">
              <colgroup>
                <col style={{ width: "22%" }} />
                <col style={{ width: "18%" }} />
                <col style={{ width: "21%" }} />
                <col style={{ width: "10%" }} />
                <col style={{ width: "14%" }} />
                <col style={{ width: "9%" }} />
                <col style={{ width: "6%" }} />
              </colgroup>
              <TableHeader>
                <TableRow>
                  <TableHead className="whitespace-normal px-3 py-3">Transaction No.</TableHead>
                  <TableHead className="whitespace-normal px-3 py-3">Date &amp; Time</TableHead>
                  <TableHead className="whitespace-normal px-3 py-3">Beneficiary / Customer</TableHead>
                  <TableHead className="whitespace-normal px-3 py-3 text-center">Items</TableHead>
                  <TableHead className="whitespace-normal px-3 py-3 text-right">Total Amount</TableHead>
                  <TableHead className="whitespace-normal px-3 py-3">Processed By</TableHead>
                  <TableHead className="whitespace-normal px-3 py-3 text-center">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {cashRows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="whitespace-normal px-3 py-6 text-center text-muted-foreground">No completed cash transactions found.</TableCell>
                  </TableRow>
                ) : cashRows.map((row) => {
                  const itemCount = getSalesTransactionItemCount(row);
                  return (
                    <TableRow key={`${row.receiptNo ?? row.ref}-${row.material}-${row.date}`}>
                      <TableCell className="whitespace-normal break-words px-3 py-3 font-medium text-xs sm:text-sm">{row.receiptNo ?? row.ref}</TableCell>
                      <TableCell className="whitespace-normal px-3 py-3 text-xs sm:text-sm">{row.date || "Not recorded"}</TableCell>
                      <TableCell className="whitespace-normal break-words px-3 py-3">{row.beneficiary || customerFromReason(row.reason) || "—"}</TableCell>
                      <TableCell className="whitespace-nowrap px-3 py-3 text-center">{itemCount} {itemCount === 1 ? "item" : "items"}</TableCell>
                      <TableCell className="whitespace-nowrap px-3 py-3 text-right font-medium tabular-nums">{money(row.totalAmount ?? Math.abs(row.qty) * (row.unitCost ?? 0))}</TableCell>
                      <TableCell className="whitespace-normal break-words px-3 py-3">{row.account || "—"}</TableCell>
                      <TableCell className="px-3 py-3 text-center">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 border border-sky-100 bg-sky-50 text-sky-700 hover:bg-sky-100 hover:text-sky-800 focus-visible:ring-2 focus-visible:ring-sky-500"
                          aria-label={`View receipt ${row.receiptNo ?? row.ref}`}
                          title="View Receipt"
                          onClick={() => setView(row)}
                        >
                          <Eye className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={!!view} onOpenChange={(open) => !open && setView(null)}>
        <DialogContent className="!max-w-[calc(100vw-1rem)] w-[calc(100vw-1rem)] sm:!max-w-[640px]">
          {view && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-emerald-700">
                  <Banknote className="h-5 w-5" />Cash Receipt
                </DialogTitle>
              </DialogHeader>
              <div id="cash-receipt-print" className="space-y-4 text-sm">
                <div className="text-center space-y-1 pb-3 border-b">
                  <h1 className="text-emerald-700">DARBCO - Davao Abaca Banana Cooperative</h1>
                  <div className="text-xs text-muted-foreground">Panabo City, Davao del Norte</div>
                  <div className="text-xs text-muted-foreground">Completed Cash Transaction Receipt</div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 p-4 bg-slate-50 rounded-md">
                  <div><div className="text-xs text-muted-foreground mb-0.5">Transaction No.</div><div>{view.receiptNo ?? view.ref}</div></div>
                  <div><div className="text-xs text-muted-foreground mb-0.5">Date</div><div>{view.date}</div></div>
                  <div><div className="text-xs text-muted-foreground mb-0.5">Beneficiary / Customer</div><div>{viewCustomer}</div></div>
                  <div><div className="text-xs text-muted-foreground mb-0.5">Processed By</div><div>{view.account || "-"}</div></div>
                  <div><div className="text-xs text-muted-foreground mb-0.5">Payment Method</div><div>Cash</div></div>
                  <div><div className="text-xs text-muted-foreground mb-0.5">Status</div><div className="text-emerald-700">Completed</div></div>
                </div>
                <table className="w-full border-collapse">
                  <thead>
                    <tr className="border-b bg-slate-50">
                      <th className="text-left p-2">Item</th>
                      <th className="text-left p-2">Category</th>
                      <th className="text-right p-2">Qty</th>
                      <th className="text-left p-2">Unit</th>
                      <th className="text-right p-2">Unit Price</th>
                      <th className="text-right p-2">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(view.items?.length ? view.items : [{ item_name: view.material, category: viewCategory, quantity: Math.abs(view.qty), unit: view.unit, unit_price: view.unitCost ?? 0, total_amount: viewAmount }]).map((line, index) => (
                      <tr className="border-b" key={`${line.inventory_item_id ?? line.item_name}-${index}`}>
                        <td className="p-2">{line.item_name}</td>
                        <td className="p-2">{line.category || "-"}</td>
                        <td className="text-right p-2">{line.quantity}</td>
                        <td className="p-2">{line.unit}</td>
                        <td className="text-right p-2">{money(line.unit_price)}</td>
                        <td className="text-right p-2">{money(line.total_amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="space-y-1.5 pt-2">
                  <div className="flex justify-between"><span className="text-muted-foreground">Subtotal</span><span>{money(viewAmount)}</span></div>
                  <div className="flex justify-between border-t pt-2"><span className="text-muted-foreground">Amount Paid</span><span className="font-semibold text-emerald-700">{money(viewAmount)}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Balance</span><span>{money(0)}</span></div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-8 pt-6 sm:pt-8">
                  <div className="text-center">
                    <div className="border-t pt-2 text-xs text-muted-foreground">Received By (Bookkeeper)</div>
                  </div>
                  <div className="text-center">
                    <div className="border-t pt-2 text-xs text-muted-foreground">Paid By (Customer)</div>
                  </div>
                </div>
              </div>
              <div className="flex flex-col-reverse gap-2 pt-2 border-t sm:flex-row sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
                <Button variant="outline" onClick={() => setView(null)}>Close</Button>
                <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={printReceipt}>Print Receipt</Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

const borrowedMaterials: BorrowedMaterialRow[] = [];

function borrowedRemaining(row: BorrowedMaterialRow) {
  return Math.max(0, row.qtyBorrowed - row.qtyReturned);
}

function borrowedStatus(row: BorrowedMaterialRow): BorrowedMaterialRow["status"] {
  const remaining = borrowedRemaining(row);
  if (remaining <= 0) return "Returned";
  if (row.expectedReturnDate < todayInputDate()) return "Overdue";
  if (row.qtyReturned > 0) return "Partially Returned";
  return "Borrowed";
}

function borrowedStatusBadge(status: BorrowedMaterialRow["status"]) {
  if (status === "Returned") return "bg-emerald-100 text-emerald-800";
  if (status === "Partially Returned") return "bg-sky-100 text-sky-800";
  if (status === "Overdue") return "bg-red-100 text-red-800";
  return "bg-violet-100 text-violet-800";
}

function StockAdjustmentDialog({ open, onOpenChange, items, setItems, setHistory, user }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: InventoryItem[];
  setItems: React.Dispatch<React.SetStateAction<InventoryItem[]>>;
  setHistory: React.Dispatch<React.SetStateAction<StockHistoryRow[]>>;
  user: User;
}) {
  const activeItems = items.filter((item) => item.active !== false).slice().sort((a, b) => a.name.localeCompare(b.name));
  const [itemId, setItemId] = useState("");
  const [correctedQty, setCorrectedQty] = useState("");
  const [date, setDate] = useState(todayInputDate());
  const [reason, setReason] = useState("");
  const [savingAdjustment, setSavingAdjustment] = useState(false);
  const selectedItem = activeItems.find((item) => item.id === itemId);
  const correctedValue = Number(correctedQty);
  const systemQty = selectedItem?.onHand ?? 0;
  const difference = selectedItem && Number.isFinite(correctedValue) ? correctedValue - systemQty : 0;
  const adjustmentType = difference > 0 ? "Increase" : difference < 0 ? "Decrease" : "No Change";

  const resetForm = () => {
    setItemId("");
    setCorrectedQty("");
    setDate(todayInputDate());
    setReason("");
  };

  const saveAdjustment = async () => {
    if (!selectedItem) {
      toast.error("Please select an inventory item");
      return;
    }
    if (!Number.isFinite(correctedValue) || correctedValue < 0) {
      toast.error("Corrected quantity must be zero or greater");
      return;
    }
    if (difference === 0) {
      toast.error("Corrected quantity must differ from the system quantity");
      return;
    }
    if (!reason.trim()) {
      toast.error("Reason for adjustment is required");
      return;
    }

    setSavingAdjustment(true);
    try {
      const reference = generateAdjustmentReference(date);
      const saved = await adjustInventoryItem(inventoryRecordId(selectedItem), {
        corrected_quantity: correctedValue,
        reference_no: reference,
        stock_date: date,
        reason: reason.trim(),
        user_id: currentUserId(user),
        user_name: user.name,
      });
      const savedItem = mapInventoryItem(saved);

      setItems((current) => current.map((item) => item.id === selectedItem.id ? savedItem : item));

      setHistory((current) => [
        {
          date: formatDateTime(date),
          material: selectedItem.name,
          type: "Adjustment",
          qty: difference,
          unit: selectedItem.unit,
          reason: `${adjustmentType} adjustment. System quantity: ${systemQty} ${selectedItem.unit}. Corrected quantity: ${correctedValue} ${selectedItem.unit}. Reason: ${reason.trim()}. Audit: stock adjustment recorded by ${user.name}.`,
          account: user.name,
          ref: reference,
          previousBalance: systemQty,
          updatedBalance: correctedValue,
        },
        ...current,
      ]);

      toast.success("Stock adjustment saved to Supabase");
      resetForm();
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to save stock adjustment.");
    } finally {
      setSavingAdjustment(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => {
      if (!nextOpen) resetForm();
      onOpenChange(nextOpen);
    }}>
      <DialogContent className="!max-w-[calc(100vw-1rem)] w-[calc(100vw-1rem)] sm:!max-w-[560px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-emerald-700">
            <Edit className="h-5 w-5" />Stock Adjustment
          </DialogTitle>
          <DialogDescription>Correct inventory balances and record the adjustment in the stock history audit trail.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1">
            <Label>Inventory Item <span className="text-red-500">*</span></Label>
            <Select value={itemId} onValueChange={(value) => {
              setItemId(value);
              const item = activeItems.find((inventoryItem) => inventoryItem.id === value);
              setCorrectedQty(item ? String(item.onHand) : "");
            }}>
              <SelectTrigger><SelectValue placeholder="Select inventory item" /></SelectTrigger>
              <SelectContent>
                {activeItems.map((item) => (
                  <SelectItem key={item.id} value={item.id}>{item.name} - {item.id}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label>Adjustment Date <span className="text-red-500">*</span></Label>
              <InventoryDateInput value={date} onChange={setDate} />
            </div>
            <div className="space-y-1">
              <Label>Adjustment Type</Label>
              <Input value={adjustmentType} disabled className={
                difference > 0 ? "bg-emerald-50 text-emerald-800"
                : difference < 0 ? "bg-red-50 text-red-800"
                : "bg-slate-50"
              } />
            </div>
            <div className="space-y-1">
              <Label>System Quantity</Label>
              <Input value={selectedItem ? `${systemQty} ${selectedItem.unit}` : ""} disabled />
            </div>
            <div className="space-y-1">
              <Label>Corrected Quantity <span className="text-red-500">*</span></Label>
              <Input type="number" min="0" step="0.01" value={correctedQty} onChange={(event) => setCorrectedQty(event.target.value)} />
            </div>
          </div>
          <div className="rounded-md border bg-slate-50 p-3 text-sm">
            <div className="font-medium">Quantity Difference</div>
            <div className={difference > 0 ? "text-emerald-700" : difference < 0 ? "text-red-700" : "text-muted-foreground"}>
              {selectedItem ? `${difference > 0 ? "+" : ""}${difference} ${selectedItem.unit}` : "Select an item to compute difference."}
            </div>
          </div>
          <div className="space-y-1">
            <Label>Reason <span className="text-red-500">*</span></Label>
            <Textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Explain the count correction, damage, expiry, or reconciliation reason." />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => { resetForm(); onOpenChange(false); }} disabled={savingAdjustment}>Cancel</Button>
          <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={saveAdjustment} disabled={savingAdjustment}>
            {savingAdjustment ? "Saving..." : "Save Adjustment"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BorrowedMaterialsDialog({ open, onOpenChange, items, rows, setRows, setItems, setHistory, user }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: InventoryItem[];
  rows: BorrowedMaterialRow[];
  setRows: React.Dispatch<React.SetStateAction<BorrowedMaterialRow[]>>;
  setItems: React.Dispatch<React.SetStateAction<InventoryItem[]>>;
  setHistory: React.Dispatch<React.SetStateAction<StockHistoryRow[]>>;
  user: User;
}) {
  const [returning, setReturning] = useState<BorrowedMaterialRow | null>(null);
  const [returnQty, setReturnQty] = useState("");
  const [returnDate, setReturnDate] = useState(todayInputDate());
  const [savingReturn, setSavingReturn] = useState(false);

  const displayRows = rows.map((row) => ({ ...row, status: borrowedStatus(row) }));

  const openReturn = (row: BorrowedMaterialRow) => {
    setReturning(row);
    setReturnQty(String(borrowedRemaining(row)));
    setReturnDate(todayInputDate());
  };

  const saveReturn = async () => {
    if (!returning) return;
    const qty = Number(returnQty) || 0;
    const remaining = borrowedRemaining(returning);
    if (qty <= 0) {
      toast.error("Returned quantity must be greater than zero");
      return;
    }
    if (qty > remaining) {
      toast.error(`Only ${remaining} ${returning.unit} is still borrowed`);
      return;
    }
    const itemBeforeReturn = items.find((item) => item.id === returning.materialId);

    setSavingReturn(true);
    try {
      const saved = await returnBorrowedMaterial(returning.dbId ?? returning.id, {
        quantity: qty,
        return_date: returnDate,
        user_id: currentUserId(user),
        user_name: user.name,
      });
      const returnedRow = mapBorrowedMaterial(saved.borrowed);
      const returnedItem = mapInventoryItem(saved.item);

      setRows((current) => current.map((row) => row.id === returning.id ? returnedRow : row));
      setItems((current) => current.map((item) => item.id === returnedItem.id ? returnedItem : item));

      setHistory((current) => [
        {
          date: formatDateTime(returnDate),
          material: returning.material,
          type: "Returned Material",
          qty,
          unit: returning.unit,
          reason: `Returned by ${returning.borrower}. Borrow record: ${returning.id}. Audit: borrowed material return recorded by ${user.name}.`,
          account: user.name,
          ref: `RET-${returnDate.slice(0, 4)}-${String(current.length + 1).padStart(4, "0")}`,
          previousBalance: itemBeforeReturn?.onHand ?? 0,
          updatedBalance: (itemBeforeReturn?.onHand ?? 0) + qty,
        },
        ...current,
      ]);

      toast.success("Borrowed material return saved to Supabase");
      setReturning(null);
      setReturnQty("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to save borrowed material return.");
    } finally {
      setSavingReturn(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="!max-w-[calc(100vw-1rem)] w-[calc(100vw-1rem)] max-h-[88dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-emerald-700">
            <History className="h-5 w-5" />Borrowed Materials
          </DialogTitle>
          <DialogDescription>Track borrowed materials, expected returns, actual returns, and remaining quantities.</DialogDescription>
        </DialogHeader>

        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Borrow ID</TableHead>
              <TableHead>Borrower</TableHead>
              <TableHead>Material</TableHead>
              <TableHead className="text-right">Borrowed</TableHead>
              <TableHead className="text-right">Returned</TableHead>
              <TableHead className="text-right">Remaining</TableHead>
              <TableHead>Date Borrowed</TableHead>
              <TableHead>Expected Return</TableHead>
              <TableHead>Actual Return</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {displayRows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={11} className="text-center text-muted-foreground py-6">No borrowed material records yet.</TableCell>
              </TableRow>
            ) : displayRows.map((row) => {
              const remaining = borrowedRemaining(row);
              return (
                <TableRow key={row.id}>
                  <TableCell className="font-medium">{row.id}</TableCell>
                  <TableCell>{row.borrower}</TableCell>
                  <TableCell>{row.material}</TableCell>
                  <TableCell className="text-right">{row.qtyBorrowed} {row.unit}</TableCell>
                  <TableCell className="text-right">{row.qtyReturned} {row.unit}</TableCell>
                  <TableCell className="text-right">{remaining} {row.unit}</TableCell>
                  <TableCell>{formatDateLabel(row.dateBorrowed)}</TableCell>
                  <TableCell>{formatDateLabel(row.expectedReturnDate)}</TableCell>
                  <TableCell>{row.actualReturnDate ? formatDateLabel(row.actualReturnDate) : "-"}</TableCell>
                  <TableCell><Badge className={borrowedStatusBadge(row.status)}>{row.status}</Badge></TableCell>
                  <TableCell>
                    {remaining > 0 ? (
                      <Button size="sm" variant="outline" onClick={() => openReturn(row)}>
                        <ArrowDownCircle className="h-4 w-4 mr-1" />Return
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">Complete</span>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
        </DialogFooter>
      </DialogContent>

      <Dialog open={!!returning} onOpenChange={(nextOpen) => !nextOpen && setReturning(null)}>
        <DialogContent className="!max-w-[calc(100vw-1rem)] w-[calc(100vw-1rem)] sm:!max-w-[460px]">
          {returning && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-emerald-700">
                  <ArrowDownCircle className="h-5 w-5" />Record Borrowed Material Return
                </DialogTitle>
                <DialogDescription>Add returned quantity back to available inventory stock.</DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                <div className="rounded-md border bg-slate-50 p-3 text-sm">
                  <div className="font-medium">{returning.material}</div>
                  <div className="text-muted-foreground">Borrower: {returning.borrower}</div>
                  <div className="mt-2 flex justify-between">
                    <span>Remaining to return</span>
                    <span className="font-semibold">{borrowedRemaining(returning)} {returning.unit}</span>
                  </div>
                </div>
                <div className="space-y-1">
                  <Label>Actual Return Date <span className="text-red-500">*</span></Label>
                  <InventoryDateInput value={returnDate} onChange={setReturnDate} />
                </div>
                <div className="space-y-1">
                  <Label>Quantity Returned <span className="text-red-500">*</span></Label>
                  <Input type="number" min="0" step="0.01" value={returnQty} onChange={(event) => setReturnQty(event.target.value)} />
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setReturning(null)} disabled={savingReturn}>Cancel</Button>
                <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={saveReturn} disabled={savingReturn}>
                  {savingReturn ? "Saving..." : "Save Return"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}

function CreditLedgerDialog({ credits, open, onOpenChange }: {
  credits: CreditRow[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const displayCredits = normalizeCreditTransactionRows(credits, beneficiaryAccountId);
  const [ledgerSearch, setLedgerSearch] = useState("");
  const [ledgerStatus, setLedgerStatus] = useState("all");
  const query = ledgerSearch.trim().toLowerCase();
  const ledgerRows = displayCredits.filter((credit) => {
    const matchesSearch = !query
      || credit.receipt.toLowerCase().includes(query)
      || credit.beneficiary.toLowerCase().includes(query)
      || (credit.beneficiaryId ?? "").toLowerCase().includes(query)
      || credit.material.toLowerCase().includes(query)
      || credit.slip.toLowerCase().includes(query);
    const matchesStatus = ledgerStatus === "all" || credit.status === ledgerStatus;
    return matchesSearch && matchesStatus;
  });
  const ledgerCharged = ledgerRows.reduce((sum, credit) => sum + credit.amount, 0);
  const ledgerRemaining = ledgerRows.reduce((sum, credit) => sum + credit.remaining, 0);
  const ledgerDeducted = ledgerRows.reduce((sum, credit) => sum + (credit.amount - credit.remaining), 0);

  const printLedger = () => {
    const node = document.getElementById("credit-ledger-print");
    if (!node) return;
    const win = window.open("", "_blank", "width=1100,height=800");
    if (!win) return;
    win.document.write(`<!doctype html><html><head><title>Credit Ledger</title>
      <style>
        body{font-family:ui-sans-serif,system-ui,sans-serif;padding:24px;color:#0f172a}
        h1{margin:0 0 4px;font-size:20px}
        .muted{color:#64748b;font-size:12px}
        table{width:100%;border-collapse:collapse;margin-top:12px}
        th,td{border:1px solid #e2e8f0;padding:8px;font-size:12px;text-align:left}
        th{background:#f8fafc}
        .right{text-align:right}
      </style></head><body>${node.innerHTML}</body></html>`);
    win.document.close();
    win.focus();
    win.print();
  };

  const exportLedgerCsv = () => {
    const headers = ["Receipt No.", "Date", "Beneficiary", "Beneficiary ID", "Material", "Qty", "Unit", "Unit Cost", "Amount Charged", "Deducted", "Remaining", "Status"];
    const lines = ledgerRows.map((credit) => [
      credit.receipt,
      credit.date,
      credit.beneficiary,
      credit.beneficiaryId ?? "",
      credit.material,
      String(credit.qty),
      credit.unit,
      credit.unitCost.toFixed(2),
      credit.amount.toFixed(2),
      (credit.amount - credit.remaining).toFixed(2),
      credit.remaining.toFixed(2),
      credit.status,
    ]);
    const csv = [headers, ...lines]
      .map((row) => row.map((value) => `"${value.replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "credit-ledger.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="!max-w-[calc(100vw-1rem)] w-[calc(100vw-1rem)] max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-emerald-700">
            <CreditCard className="h-5 w-5" />Full Credit Ledger
          </DialogTitle>
          <DialogDescription>
            Complete ledger of beneficiary credit releases and remaining balances.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4" id="credit-ledger-print">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="rounded-md border bg-slate-50 p-3">
              <div className="text-xs text-muted-foreground">Total Charged</div>
              <div className={`text-lg font-semibold ${getNegativeNumericTextClass(ledgerCharged)}`}>₱{ledgerCharged.toLocaleString()}.00</div>
            </div>
            <div className="rounded-md border bg-emerald-50 p-3">
              <div className="text-xs text-muted-foreground">Total Deducted</div>
              <div className={`text-lg font-semibold text-emerald-700 ${getNegativeNumericTextClass(ledgerDeducted)}`}>₱{ledgerDeducted.toLocaleString()}.00</div>
            </div>
            <div className="rounded-md border bg-amber-50 p-3">
              <div className="text-xs text-muted-foreground">Remaining Balance</div>
              <div className={`text-lg font-semibold text-amber-700 ${getNegativeNumericTextClass(ledgerRemaining)}`}>₱{ledgerRemaining.toLocaleString()}.00</div>
            </div>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <div className="relative min-w-0 flex-1 sm:min-w-[240px]">
              <Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" />
              <Input
                value={ledgerSearch}
                onChange={(event) => setLedgerSearch(event.target.value)}
                placeholder="Search receipt, beneficiary, material..."
                className="h-9 pl-8"
              />
            </div>
            <Select value={ledgerStatus} onValueChange={setLedgerStatus}>
              <SelectTrigger className="h-9 w-full sm:w-48"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                <SelectItem value="Pending">Pending</SelectItem>
                <SelectItem value="Partially Deducted">Partially Deducted</SelectItem>
                <SelectItem value="Fully Deducted">Fully Deducted</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Receipt No.</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Beneficiary</TableHead>
                <TableHead>Beneficiary ID</TableHead>
                <TableHead>Material</TableHead>
                <TableHead className="text-right">Qty</TableHead>
                <TableHead className="text-right">Unit Cost</TableHead>
                <TableHead className="text-right">Charged</TableHead>
                <TableHead className="text-right">Deducted</TableHead>
                <TableHead className="text-right">Remaining</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ledgerRows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={11} className="text-center text-muted-foreground py-6">No credit ledger records match the selected filters.</TableCell>
                </TableRow>
              ) : ledgerRows.map((credit) => (
                <TableRow key={`${credit.creditNo ?? credit.receipt}-${credit.dbId ?? ""}`}>
                  <TableCell className="font-medium">{credit.receipt}</TableCell>
                  <TableCell>{credit.date}</TableCell>
                  <TableCell>{credit.beneficiary}</TableCell>
                  <TableCell>{credit.beneficiaryId}</TableCell>
                  <TableCell>{credit.material}</TableCell>
                  <TableCell className="text-right">{credit.qty} {credit.unit}</TableCell>
                  <TableCell className="text-right">₱{credit.unitCost.toFixed(2)}</TableCell>
                  <TableCell className="text-right">₱{credit.amount.toLocaleString()}.00</TableCell>
                  <TableCell className="text-right">₱{(credit.amount - credit.remaining).toLocaleString()}.00</TableCell>
                  <TableCell className="text-right">₱{credit.remaining.toLocaleString()}.00</TableCell>
                  <TableCell>
                    <Badge className={
                      credit.status === "Fully Deducted" ? "bg-emerald-100 text-emerald-800"
                      : "bg-amber-100 text-amber-800"
                    }>{credit.status}</Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          <Button variant="outline" onClick={exportLedgerCsv}>Export CSV</Button>
          <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={printLedger}>Print Ledger</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CreditTransactions({ credits, setCredits, salesReceipts, user }: { credits: CreditRow[]; setCredits: React.Dispatch<React.SetStateAction<CreditRow[]>>; salesReceipts: SalesReceipt[]; user: User }) {
  const displayCredits = normalizeCreditTransactionRows(credits, beneficiaryAccountId);
  const total = displayCredits.reduce((s, c) => s + c.remaining, 0);
  const receiptDisplayRows = buildCreditReceiptRows(displayCredits, salesReceipts, formatDateTime);
  const [view, setView] = useState<CreditTransactionDisplayRecord | null>(null);
  const [ledgerOpen, setLedgerOpen] = useState(false);


  const printReceipt = () => {
    const node = document.getElementById("credit-receipt-print");
    if (!node) return;
    const win = window.open("", "_blank", "width=720,height=900");
    if (!win) return;
    win.document.write(`<!doctype html><html><head><title>Receipt ${view?.receipt}</title>
      <style>
        body{font-family:ui-sans-serif,system-ui,sans-serif;padding:24px;color:#0f172a}
        h1{margin:0 0 4px;font-size:18px}
        .muted{color:#64748b;font-size:12px}
        table{width:100%;border-collapse:collapse;margin-top:12px}
        th,td{border:1px solid #e2e8f0;padding:8px;font-size:13px;text-align:left}
        .right{text-align:right}
        .totals{margin-top:12px;display:flex;justify-content:space-between;font-weight:600}
        .sig{margin-top:48px;display:flex;justify-content:space-between;font-size:12px}
        .sig div{border-top:1px solid #94a3b8;padding-top:6px;width:45%;text-align:center}
      </style></head><body>${node.innerHTML}</body></html>`);
    win.document.close();
    win.focus();
    win.print();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2"><CreditCard className="h-6 w-6 text-emerald-700" />Credit Transactions</h1>
          <p className="text-muted-foreground">Review beneficiary credit releases and remaining balances.</p>
        </div>
        <NotificationBellSlot />
      </div>

      <Card>
        <CardContent className="p-4">
          <div className="overflow-x-auto">
            <Table className="w-full table-fixed min-w-[1050px]">
              <colgroup>
                <col style={{ width: "21%" }} />
                <col style={{ width: "21%" }} />
                <col style={{ width: "10%" }} />
                <col style={{ width: "13%" }} />
                <col style={{ width: "16%" }} />
                <col style={{ width: "13%" }} />
                <col style={{ width: "6%" }} />
              </colgroup>
              <TableHeader>
                <TableRow>
                  <TableHead className="whitespace-normal px-3 py-3">Receipt No.</TableHead>
                  <TableHead className="whitespace-normal px-3 py-3">Beneficiary Name</TableHead>
                  <TableHead className="whitespace-normal px-3 py-3 text-center">Items</TableHead>
                  <TableHead className="whitespace-normal px-3 py-3 text-right">Amount Charged</TableHead>
                  <TableHead className="whitespace-normal px-3 py-3 text-center">Deduction Status</TableHead>
                  <TableHead className="whitespace-normal px-3 py-3 text-right">Remaining Balance</TableHead>
                  <TableHead className="whitespace-normal px-3 py-3 text-center">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {receiptDisplayRows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="whitespace-normal px-3 py-6 text-center text-muted-foreground">
                      No credit transactions found.
                    </TableCell>
                  </TableRow>
                ) : receiptDisplayRows.map((c, i) => {
                  const itemCount = getSalesTransactionItemCount(c);
                  return (
                    <TableRow key={`${c.receipt}-${i}`}>
                      <TableCell className="whitespace-normal break-words px-3 py-3 font-medium text-xs sm:text-sm">{c.receipt}</TableCell>
                      <TableCell className="whitespace-normal break-words px-3 py-3">
                        <div className="font-medium">{c.beneficiary}</div>
                        <div className="text-xs leading-tight text-muted-foreground">{c.beneficiaryId}</div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap px-3 py-3 text-center">{itemCount} {itemCount === 1 ? "item" : "items"}</TableCell>
                      <TableCell className="whitespace-nowrap px-3 py-3 text-right font-medium tabular-nums">{money(c.amount)}</TableCell>
                      <TableCell className="px-3 py-3 text-center">
                        <Badge className={
                          c.status === "Partially Deducted" ? "bg-amber-100 text-amber-800"
                          : c.status === "Pending" ? "bg-amber-100 text-amber-800"
                          : "bg-emerald-100 text-emerald-800"
                        }>{c.status}</Badge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap px-3 py-3 text-right font-medium tabular-nums">{money(c.remaining)}</TableCell>
                      <TableCell className="px-3 py-3 text-center">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 border border-sky-100 bg-sky-50 text-sky-700 hover:bg-sky-100 hover:text-sky-800 focus-visible:ring-2 focus-visible:ring-sky-500"
                          aria-label={`View credit receipt ${c.receipt}`}
                          title="View Receipt"
                          onClick={() => setView(c)}
                        >
                          <Eye className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <div className="mt-2 border-t border-slate-200 pt-3">
            <div className="flex items-center justify-between">
              <strong>Total Outstanding Balance</strong>
              <strong className="text-emerald-700">₱ {total.toLocaleString()}.00</strong>
            </div>
            <div className="mt-1 flex justify-end">
              <Button variant="link" className="h-auto px-0 py-1 text-emerald-700" onClick={() => setLedgerOpen(true)}>View full credit ledger →</Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <CreditLedgerDialog credits={credits} open={ledgerOpen} onOpenChange={setLedgerOpen} />

      <Dialog open={!!view} onOpenChange={(o) => !o && setView(null)}>
        <DialogContent className="!max-w-[calc(100vw-1rem)] w-[calc(100vw-1rem)] sm:!max-w-[640px]">
          {view && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-emerald-700">
                  <CreditCard className="h-5 w-5" />Credit Receipt
                </DialogTitle>
              </DialogHeader>
              <div id="credit-receipt-print" className="space-y-4 text-sm">
                <div className="text-center space-y-1 pb-3 border-b">
                  <h1 className="text-emerald-700">DARBCO — Davao Abaca Banana Cooperative</h1>
                  <div className="text-xs text-muted-foreground">Panabo City, Davao del Norte</div>
                  <div className="text-xs text-muted-foreground">Credit Release Receipt</div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 p-4 bg-slate-50 rounded-md">
                  <div><div className="text-xs text-muted-foreground mb-0.5">Receipt No.</div><div>{view.receipt}</div></div>
                  <div><div className="text-xs text-muted-foreground mb-0.5">Date</div><div>{view.date}</div></div>
                  <div><div className="text-xs text-muted-foreground mb-0.5">Beneficiary</div><div>{view.beneficiary}</div></div>
                  <div><div className="text-xs text-muted-foreground mb-0.5">Beneficiary ID</div><div>{view.beneficiaryId}</div></div>
                  <div><div className="text-xs text-muted-foreground mb-0.5">Payment Method</div><div>Beneficiary Credit</div></div>
                  <div><div className="text-xs text-muted-foreground mb-0.5">Processed By</div><div>{view.processedBy ?? "Inventory Bookkeeper"}</div></div>
                </div>
                <table className="w-full border-collapse">
                  <thead>
                    <tr className="border-b bg-slate-50">
                      <th className="text-left p-2">Item</th>
                      <th className="text-left p-2">Category</th>
                      <th className="text-right p-2">Qty</th>
                      <th className="text-left p-2">Unit</th>
                      <th className="text-right p-2">Unit Cost</th>
                      <th className="text-right p-2">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(view.items?.length ? view.items : [{ item_name: view.material, category: "", quantity: view.qty, unit: view.unit, unit_price: view.unitCost, total_amount: view.amount }]).map((line, index) => (
                      <tr className="border-b" key={`${line.inventory_item_id ?? line.item_name}-${index}`}>
                        <td className="p-2">{line.item_name}</td>
                        <td className="p-2">{line.category || "-"}</td>
                        <td className={`text-right p-2 ${getNegativeNumericTextClass(line.quantity)}`}>{line.quantity}</td>
                        <td className="p-2">{line.unit}</td>
                        <td className={`text-right p-2 ${getNegativeNumericTextClass(line.unit_price)}`}>{money(line.unit_price)}</td>
                        <td className={`text-right p-2 ${getNegativeNumericTextClass(line.total_amount)}`}>{money(line.total_amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="space-y-1.5 pt-2">
                  <div className="flex justify-between"><span className="text-muted-foreground">Total Charged: </span><span className={getNegativeNumericTextClass(view.amount)}>₱{view.amount.toLocaleString()}.00</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Remaining Balance: </span><span className={getNegativeNumericTextClass(view.remaining)}>₱{view.remaining.toLocaleString()}.00</span></div>
                  <div className="flex justify-between border-t pt-2"><span className="text-muted-foreground">Status: </span><span className="text-emerald-700">{view.status}</span></div>
                </div>
                <div className="space-y-2">
                  <div className="font-medium">Deduction History</div>
                  {(view.deductionHistory ?? []).length === 0 ? (
                    <div className="rounded-md border bg-slate-50 p-3 text-muted-foreground">No deductions have been recorded yet.</div>
                  ) : (
                    <div className="rounded-md border overflow-hidden">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Date</TableHead>
                            <TableHead>Recorded By</TableHead>
                            <TableHead className="text-right">Amount</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {(view.deductionHistory ?? []).map((entry, index) => (
                            <TableRow key={`${entry.date}-${index}`}>
                              <TableCell>{entry.date}</TableCell>
                              <TableCell>{entry.recordedBy}</TableCell>
                              <TableCell className="text-right">₱{entry.amount.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-8 pt-6 sm:pt-8">
                  <div className="text-center">
                    <div className="border-t pt-2 text-xs text-muted-foreground">Released By (Bookkeeper)</div>
                  </div>
                  <div className="text-center">
                    <div className="border-t pt-2 text-xs text-muted-foreground">Received By (Beneficiary)</div>
                  </div>
                </div>
              </div>
              <div className="flex flex-col-reverse gap-2 pt-2 border-t sm:flex-row sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
                <Button variant="outline" onClick={() => setView(null)}>Close</Button>
                <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={printReceipt}>Print Receipt</Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

    </div>
  );
}

interface StockHistoryRow {
  movementId?: string;
  recordedAt?: string;
  date: string;
  material: string;
  type: string;
  qty: number;
  unit: string;
  reason: string;
  account: string;
  ref: string;
  receiptNo?: string;
  beneficiary?: string;
  category?: string;
  unitCost?: number;
  totalAmount?: number;
  paymentMethod?: "Cash" | "Beneficiary Credit" | string;
  previousBalance?: number;
  updatedBalance?: number;
  balanceSnapshotsReliable?: boolean;
  quantityRecorded?: boolean;
  responsibleStaff?: string;
  items?: SalesReceiptItem[];
}

const stockHistory: StockHistoryRow[] = [];

function parseHistoryDate(s: string): Date {
  // e.g. "May 20, 2025 09:30 AM"
  const d = new Date(s);
  return isNaN(d.getTime()) ? new Date(0) : d;
}

function formatDateLabel(value: string) {
  return formatSystemDate(value);
}

function formatDateTime(value: string) {
  if (/\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(value)) {
    return formatDatabaseDateTime(value);
  }
  const date = new Date(`${value}T${currentSystemTime()}`);
  return Number.isNaN(date.getTime()) ? formatSystemDateTime() : formatSystemDateTime(date);
}

const TXN_TYPES = ["Stock In", "Direct Release", "Credit Issued"];

const stockMovementBadgeClasses: Record<StockMovementTone, string> = {
  emerald: "border-emerald-200 bg-emerald-50 text-emerald-800",
  blue: "border-blue-200 bg-blue-50 text-blue-800",
  amber: "border-amber-200 bg-amber-50 text-amber-800",
  red: "border-red-200 bg-red-50 text-red-800",
  purple: "border-purple-200 bg-purple-50 text-purple-800",
  teal: "border-teal-200 bg-teal-50 text-teal-800",
  slate: "border-slate-200 bg-slate-50 text-slate-700",
};

const stockMovementSummaryClasses: Record<StockMovementTone, string> = {
  emerald: "border-emerald-200 bg-emerald-50/70",
  blue: "border-blue-200 bg-blue-50/60",
  amber: "border-amber-200 bg-amber-50/70",
  red: "border-red-200 bg-red-50/70",
  purple: "border-purple-200 bg-purple-50/70",
  teal: "border-teal-200 bg-teal-50/70",
  slate: "border-slate-200 bg-slate-50/80",
};

function StockHistory({ history }: { history: StockHistoryRow[] }) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [type, setType] = useState("all");
  const [material, setMaterial] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [viewing, setViewing] = useState<StockHistoryRow | null>(null);

  const materialOptions = Array.from(new Set(history.map((r) => r.material))).sort();
  const movementTypeOptions = Array.from(new Set([...TXN_TYPES, ...history.map((row) => row.type).filter(Boolean)]));

  const filtered = history.filter((r) => {
    const d = parseHistoryDate(r.date);
    if (from && d < new Date(from + "T00:00:00")) return false;
    if (to && d > new Date(to + "T23:59:59")) return false;
    if (type !== "all" && r.type !== type) return false;
    if (material !== "all" && r.material !== material) return false;
    return matchesStockHistorySearch(r, search);
  });
  const pageSize = 10;
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageRows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const firstVisibleRow = filtered.length === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const lastVisibleRow = Math.min(currentPage * pageSize, filtered.length);
  const pageNumbers = Array.from(new Set([1, currentPage - 1, currentPage, currentPage + 1, pageCount]))
    .filter((pageNumber) => pageNumber >= 1 && pageNumber <= pageCount)
    .sort((left, right) => left - right);
  const viewingMovement = viewing ? getStockMovementDisplay(viewing.type, viewing.paymentMethod ?? "") : null;
  const hasReliableBalanceSnapshots = Boolean(
    viewing?.balanceSnapshotsReliable
    && viewing.previousBalance !== undefined
    && viewing.updatedBalance !== undefined,
  );

  const updateFilter = (setter: (value: string) => void, value: string) => {
    setter(value);
    setPage(1);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2"><History className="h-6 w-6 text-emerald-700" />Stock History / Audit Trail</h1>
          <p className="text-muted-foreground">Complete read-only audit trail of all inventory transactions.</p>
        </div>
        <NotificationBellSlot />
      </div>

      <Card>
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center">
            <DateInput value={from} onChange={(e) => updateFilter(setFrom, e.target.value)} className="w-full sm:w-44" />
            <span className="self-center text-muted-foreground">—</span>
            <DateInput value={to} onChange={(e) => updateFilter(setTo, e.target.value)} className="w-full sm:w-44" />
            <Select value={type} onValueChange={(value) => updateFilter(setType, value)}>
              <SelectTrigger className="h-9 w-full sm:w-52"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Movement Types</SelectItem>
                {movementTypeOptions.map((movementType) => (
                  <SelectItem key={movementType} value={movementType}>
                    {getStockMovementDisplay(movementType, inferPaymentMethod(movementType, "")).label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={material} onValueChange={(value) => updateFilter(setMaterial, value)}>
              <SelectTrigger className="h-9 w-full sm:w-56"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Materials</SelectItem>
                {materialOptions.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
              </SelectContent>
            </Select>
            <div className="relative w-full sm:w-60 lg:flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(event) => updateFilter(setSearch, event.target.value)}
                placeholder="Search stock history..."
                aria-label="Search stock history"
                className="h-9 pl-9"
              />
            </div>
          </div>

          <Table className="w-full table-fixed min-w-[1100px]">
            <colgroup>
              <col style={{ width: "21%" }} />
              <col style={{ width: "21%" }} />
              <col style={{ width: "15%" }} />
              <col style={{ width: "13%" }} />
              <col style={{ width: "24%" }} />
              <col style={{ width: "6%" }} />
            </colgroup>
            <TableHeader>
              <TableRow>
                <TableHead className="whitespace-normal px-3 py-3">Date &amp; Time</TableHead>
                <TableHead className="whitespace-normal px-3 py-3">Material</TableHead>
                <TableHead className="whitespace-normal px-3 py-3">Movement</TableHead>
                <TableHead className="whitespace-normal py-3 pl-3 pr-5 text-right">Quantity Change</TableHead>
                <TableHead className="whitespace-normal py-3 pl-5 pr-3">Reference No.</TableHead>
                <TableHead className="whitespace-normal px-3 py-3 text-center">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="whitespace-normal px-3 py-6 text-center text-muted-foreground">
                    No inventory transactions found for the selected filters.
                  </TableCell>
                </TableRow>
              ) : pageRows.map((row, index) => {
                const movement = getStockMovementDisplay(row.type, row.paymentMethod ?? "");
                const isQuantityRecorded = row.quantityRecorded !== false;
                return (
                  <TableRow key={`${row.ref || `${row.date}-${row.material}`}-${index}`}>
                    <TableCell className="whitespace-normal px-3 py-3 text-xs sm:text-sm">{row.date || "Not recorded"}</TableCell>
                    <TableCell className="min-w-0 whitespace-normal break-words px-3 py-3 font-medium">{row.material || "Not recorded"}</TableCell>
                    <TableCell className="whitespace-normal px-3 py-3">
                      <Badge className={stockMovementBadgeClasses[movement.tone]}>{movement.label}</Badge>
                    </TableCell>
                    <TableCell className={`py-3 pl-3 pr-5 text-right font-medium tabular-nums ${row.qty > 0 ? "text-emerald-700" : row.qty < 0 ? "text-red-600" : "text-foreground"}`}>
                      {formatStockQuantityChange(row.qty, row.unit, isQuantityRecorded)}
                    </TableCell>
                    <TableCell className="min-w-0 py-3 pl-5 pr-3">
                      <span className="block truncate" title={row.ref || "Reference not recorded"}>{row.ref || "Not recorded"}</span>
                    </TableCell>
                    <TableCell className="px-3 py-3 text-center">
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        onClick={() => setViewing(row)}
                        aria-label={`View details for ${row.ref || row.material}`}
                        title="View movement details"
                        className="h-8 w-8 border-sky-200 bg-sky-50 text-sky-700 hover:border-sky-300 hover:bg-sky-100 hover:text-sky-800 focus-visible:ring-sky-500"
                      >
                        <Eye className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>

          <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-sm text-muted-foreground">Showing {firstVisibleRow} to {lastVisibleRow} of {filtered.length} records</span>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 w-8 p-0"
                disabled={currentPage <= 1}
                onClick={() => setPage((currentPage) => Math.max(1, currentPage - 1))}
                aria-label="Previous page"
              ><ChevronLeft className="h-4 w-4" /></Button>
              {pageNumbers.map((pageNumber, index) => (
                <React.Fragment key={pageNumber}>
                  {index > 0 && pageNumber - pageNumbers[index - 1] > 1 && (
                    <span className="px-1 text-sm text-muted-foreground" aria-hidden="true">…</span>
                  )}
                  <Button
                    type="button"
                    variant={pageNumber === currentPage ? "default" : "outline"}
                    size="sm"
                    className={pageNumber === currentPage ? "h-8 min-w-8 bg-emerald-600 px-2 hover:bg-emerald-700" : "h-8 min-w-8 px-2"}
                    onClick={() => setPage(pageNumber)}
                    aria-label={`Page ${pageNumber}`}
                    aria-current={pageNumber === currentPage ? "page" : undefined}
                  >{pageNumber}</Button>
                </React.Fragment>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 w-8 p-0"
                disabled={currentPage >= pageCount}
                onClick={() => setPage((currentPage) => Math.min(pageCount, currentPage + 1))}
                aria-label="Next page"
              ><ChevronRight className="h-4 w-4" /></Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Dialog open={!!viewing} onOpenChange={(open) => !open && setViewing(null)}>
        <DialogContent className="!flex max-h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] !max-w-[min(680px,calc(100vw-1rem))] flex-col gap-0 overflow-hidden p-0">
          {viewing && viewingMovement && (
            <>
              <DialogHeader className="shrink-0 border-b border-slate-200 px-5 pb-4 pt-5 pr-16 text-left sm:px-6 sm:pb-4 sm:pt-5 sm:pr-20">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
                    <Package className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <DialogTitle className="text-lg font-semibold text-slate-900">Stock Movement Details</DialogTitle>
                    <DialogDescription className="mt-1 break-all text-sm text-slate-500">
                      Reference No. {viewing.ref || "Reference number unavailable"}
                    </DialogDescription>
                  </div>
                  <Badge className={`max-w-full whitespace-normal ${stockMovementBadgeClasses[viewingMovement.tone]}`}>
                    {viewingMovement.label}
                  </Badge>
                </div>
              </DialogHeader>

              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 sm:px-6">
                <section className={`rounded-xl border p-4 sm:p-5 ${stockMovementSummaryClasses[viewingMovement.tone]}`} aria-label="Movement summary">
                  <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                    <div className="min-w-0">
                      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Material</p>
                      <p className="mt-1 break-words text-base font-semibold text-slate-900">{viewing.material || "Not recorded"}</p>
                      {viewing.category?.trim() && (
                        <p className="mt-1 break-words text-sm text-slate-600">{viewing.category}</p>
                      )}
                    </div>
                    <div className="min-w-0 sm:shrink-0 sm:text-right">
                      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Quantity Change</p>
                      <p className={`mt-1 break-words text-2xl font-semibold leading-tight tabular-nums ${viewing.qty > 0 ? "text-emerald-700" : viewing.qty < 0 ? "text-red-700" : "text-slate-800"}`}>
                        {formatStockQuantityChange(viewing.qty, viewing.unit, viewing.quantityRecorded !== false)}
                      </p>
                    </div>
                  </div>
                </section>

                <section aria-labelledby="stock-balance-heading" className="space-y-2">
                  <h3 id="stock-balance-heading" className="text-sm font-semibold text-slate-900">Stock Balance</h3>
                  {hasReliableBalanceSnapshots ? (
                    <dl className="grid grid-cols-2 divide-x divide-slate-200 border-y border-slate-200">
                      <div className="min-w-0 py-2.5 pr-4">
                        <dt className="text-xs font-medium text-slate-500">Previous Balance</dt>
                        <dd className={`mt-1 break-words text-sm font-medium tabular-nums text-slate-800 ${getNegativeNumericTextClass(viewing.previousBalance)}`}>
                          {`${viewing.previousBalance?.toLocaleString("en-US")} ${viewing.unit}`.trim()}
                        </dd>
                      </div>
                      <div className="min-w-0 py-2.5 pl-4">
                        <dt className="text-xs font-medium text-slate-500">Updated Balance</dt>
                        <dd className={`mt-1 break-words text-sm font-medium tabular-nums text-slate-800 ${getNegativeNumericTextClass(viewing.updatedBalance)}`}>
                          {`${viewing.updatedBalance?.toLocaleString("en-US")} ${viewing.unit}`.trim()}
                        </dd>
                      </div>
                    </dl>
                  ) : (
                    <p className="text-sm leading-relaxed text-slate-600">
                      Verified historical stock balance snapshots are unavailable for this transaction.
                    </p>
                  )}
                </section>

                <section aria-labelledby="transaction-information-heading">
                  <h3 id="transaction-information-heading" className="text-sm font-semibold text-slate-900">Transaction Information</h3>
                  <dl className="mt-1 grid grid-cols-1 gap-x-8 sm:grid-cols-2">
                    <StockHistoryDetailRow label="Date & Time" value={viewing.date || "Not recorded"} />
                    {viewing.receiptNo && viewing.receiptNo !== viewing.ref && (
                      <StockHistoryDetailRow label="Receipt Number" value={viewing.receiptNo} />
                    )}
                    {["Direct Release", "Credit Issued", "Sale"].includes(viewing.type) && viewing.paymentMethod && (
                      <StockHistoryDetailRow label="Payment Method" value={viewing.paymentMethod} />
                    )}
                    {viewing.beneficiary && (
                      <StockHistoryDetailRow label="Beneficiary / Customer" value={viewing.beneficiary} />
                    )}
                    {viewing.responsibleStaff && (
                      <StockHistoryDetailRow label="Responsible Staff / Bookkeeper" value={viewing.responsibleStaff} />
                    )}
                    <StockHistoryDetailRow label="Reason / Details" value={viewing.reason || "Not recorded"} className="sm:col-span-2" />
                  </dl>
                </section>
              </div>

              <DialogFooter className="shrink-0 border-t border-slate-200 px-5 py-4 sm:px-6">
                <Button type="button" variant="outline" onClick={() => setViewing(null)}>Close</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function StockHistoryDetailRow({ label, value, className = "" }: {
  label: string;
  value: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`min-w-0 border-b border-slate-100 py-2.5 ${className}`}>
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="mt-1 break-words text-sm leading-relaxed text-slate-800">{value}</dd>
    </div>
  );
}

function RestockRequests({ user, items, setItems, requests, setRequests, suggestedItemId, onSuggestionHandled, openRequestId, onNotificationRequestOpened, onConfirmDelivery, selectedTab, onTabChange }: {
  user: User;
  items: InventoryItem[];
  setItems: React.Dispatch<React.SetStateAction<InventoryItem[]>>;
  requests: RestockRequest[];
  setRequests: React.Dispatch<React.SetStateAction<RestockRequest[]>>;
  suggestedItemId?: string | null;
  onSuggestionHandled?: () => void;
  openRequestId?: number | null;
  onNotificationRequestOpened?: () => void;
  onConfirmDelivery: (requestId: string) => void;
  selectedTab: RestockManagementTab;
  onTabChange: (tab: RestockManagementTab) => void;
}) {
  const [openCreate, setOpenCreate] = useState(false);
  const [search, setSearch] = useState("");
  const [viewing, setViewing] = useState<RestockRequest | null>(null);
  const [editing, setEditing] = useState<RestockRequest | null>(null);
  const [cancelling, setCancelling] = useState<RestockRequest | null>(null);
  const [duplicateRequest, setDuplicateRequest] = useState<RestockRequest | null>(null);
  const [savingCancel, setSavingCancel] = useState(false);

  useEffect(() => {
    if (openRequestId == null) return;
    const request = requests.find((item) => item.dbId === openRequestId);
    if (!request) return;
    setViewing(request);
    onNotificationRequestOpened?.();
  }, [openRequestId, onNotificationRequestOpened, requests]);

  useEffect(() => {
    if (!suggestedItemId) return;
    const suggestedItem = items.find((item) => item.id === suggestedItemId);
    const existingRequest = findPendingRestockRequest(requests, suggestedItem);
    if (existingRequest) {
      setDuplicateRequest(existingRequest);
      setOpenCreate(false);
      onSuggestionHandled?.();
      return;
    }
    setDuplicateRequest(null);
    setOpenCreate(true);
  }, [suggestedItemId, items, requests, onSuggestionHandled]);

  const getStatusClass = (status: string) => {
    switch (status) {
      case "Pending": return "bg-amber-100 text-amber-800";
      case "Approved": return "bg-emerald-100 text-emerald-800";
      case "Returned":
      case "Rejected": return "bg-red-100 text-red-800";
      case "Cancelled": return "bg-slate-100 text-slate-700";
      case "Completed": return "bg-sky-100 text-sky-800";
      default: return "bg-slate-100 text-slate-800";
    }
  };

  const renderActiveRequestTable = (tab: "pending-approval" | "awaiting-delivery") => {
    const tabRequests = getRestockRequestsForManagementTab(requests, tab);
    const normalizedSearch = search.trim().toLowerCase();
    const filtered = tabRequests.filter((request) => !normalizedSearch
      || request.id.toLowerCase().includes(normalizedSearch)
      || request.material.toLowerCase().includes(normalizedSearch));

    return (
      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="relative min-w-0">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input aria-label="Search restock requests" placeholder="Search restock requests..." className="h-9 pl-8" value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>

          <Table className="table-fixed min-w-[852px]">
            <colgroup>
              <col className="w-[280px]" />
              <col className="w-[150px]" />
              <col className="w-[100px]" />
              <col className="w-[100px]" />
              <col className="w-[110px]" />
              <col className="w-[112px]" />
            </colgroup>
            <TableHeader>
              <TableRow>
                <TableHead className="px-3">Requested Material</TableHead>
                <TableHead className="px-3">Date</TableHead>
                <TableHead className="px-3 text-right">Initial Stock</TableHead>
                <TableHead className="px-3 text-right">Requested Quantity</TableHead>
                <TableHead className="align-middle px-3 text-center">Status</TableHead>
                <TableHead className="align-middle px-2 text-center">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground">
                    No requests match the current search.
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((request) => (
                  <TableRow key={request.id}>
                    <TableCell className="whitespace-normal px-3 py-2">
                      <div className="break-words font-medium text-slate-900">{request.material}</div>
                      <div className="break-all text-xs text-muted-foreground">{request.id}</div>
                    </TableCell>
                    <TableCell className="px-3 py-2 text-sm">{request.dateRequested}</TableCell>
                    <TableCell className="px-3 py-2 text-right tabular-nums">{request.currentAtRequest ?? "N/A"}</TableCell>
                    <TableCell className="px-3 py-2 text-right font-medium tabular-nums">{request.requested}</TableCell>
                    <TableCell className="align-middle px-3 py-2 text-center">
                      <Badge className={getStatusClass(request.status)}>{getRestockStatusDisplayLabel(request.status)}</Badge>
                    </TableCell>
                    <TableCell className="align-middle px-2 py-2 text-center">
                      <div className="inline-flex items-center justify-center gap-1 whitespace-nowrap">
                        <button className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded bg-sky-100 text-sky-700 hover:bg-sky-200" title="View" aria-label={`View ${request.id}`} onClick={() => setViewing(request)}>
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        {request.status === "Pending" && (
                          <button className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded bg-emerald-100 text-emerald-700 hover:bg-emerald-200" title="Edit pending request" aria-label={`Edit ${request.id}`} onClick={() => setEditing(request)}>
                            <Edit className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {request.status === "Approved" ? (
                          <button className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded bg-emerald-100 text-emerald-700 hover:bg-emerald-200" title="Confirm Delivery" aria-label={`Confirm Delivery ${request.id}`} onClick={() => onConfirmDelivery(request.id)}>
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          </button>
                        ) : request.status === "Pending" ? (
                          <button className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded bg-red-100 text-red-700 hover:bg-red-200" title="Cancel Request" aria-label={`Cancel Request ${request.id}`} onClick={() => setCancelling(request)}>
                            <XCircle className="h-3.5 w-3.5" />
                          </button>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>

          <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-sm text-muted-foreground">Showing {filtered.length ? 1 : 0} to {filtered.length} of {tabRequests.length} requests</span>
            <div className="flex gap-1">
              <Button variant="outline" size="sm" className="h-8 w-8 p-0"><ChevronLeft className="h-4 w-4" /></Button>
              <Button size="sm" className="h-8 w-8 bg-emerald-600 p-0 hover:bg-emerald-700">1</Button>
              <Button variant="outline" size="sm" className="h-8 w-8 p-0"><ChevronRight className="h-4 w-4" /></Button>
            </div>
          </div>
        </CardContent>
      </Card>
    );
  };

  const handleCreate = async (requestInput: RestockRequestDraft | RestockRequestDraft[]) => {
    const requestList = Array.isArray(requestInput) ? requestInput : [requestInput];
    const existingRequest = requestList.map((request) => findPendingRestockRequest(requests, request)).find(Boolean);
    if (existingRequest) {
      setDuplicateRequest(existingRequest);
      setOpenCreate(false);
      toast.info("You have already submitted a request for this item.");
      return;
    }

    try {
      const payloads = requestList.map((request) => ({
          item_id: request.itemDbId,
          material_name: request.material,
          category: request.category,
          current_quantity: request.current,
          minimum_stock: request.minimumStock,
          requested_quantity: request.requested,
          priority: request.priority,
          reason: request.reason,
          notes: request.notes,
          user_id: currentUserId(user),
          user_name: user.name,
        }));
      const created = payloads.length === 1
        ? [await createRestockRequest(payloads[0])]
        : await createRestockRequests(payloads);
      const savedRequests = created.map(mapRestockRequest);
      setRequests((current) => [...savedRequests, ...current]);
      toast.success(requestList.length > 1 ? `${requestList.length} restock requests submitted for approval` : "Restock request submitted for approval");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to submit restock request.");
      throw error;
    }
  };

  const handleUpdate = async (updatedRequest: RestockRequest) => {
    if (updatedRequest.status !== "Pending") {
      toast.error("This restock request is locked after manager action");
      return;
    }

    try {
      const saved = await updateRestockRequest(updatedRequest.dbId ?? updatedRequest.id, {
        item_id: updatedRequest.itemDbId,
        material_name: updatedRequest.material,
        category: updatedRequest.category,
        current_quantity: updatedRequest.current,
        minimum_stock: updatedRequest.minimumStock,
        requested_quantity: updatedRequest.requested,
        priority: updatedRequest.priority,
        reason: updatedRequest.reason,
        notes: updatedRequest.notes,
        user_id: currentUserId(user),
        user_name: user.name,
      });
      const mapped = mapRestockRequest(saved);
      setRequests((current) => current.map((request) => request.id === updatedRequest.id ? mapped : request));
      setDuplicateRequest((current) => current?.id === updatedRequest.id ? mapped : current);
      toast.success(`${updatedRequest.id} updated`);
      setEditing(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to update restock request.");
      throw error;
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelling) return;
    if (savingCancel) return;
    if (cancelling.status !== "Pending") {
      toast.error("This restock request is locked after manager action");
      setCancelling(null);
      return;
    }

    setSavingCancel(true);
    try {
      const saved = await cancelRestockRequest(cancelling.dbId ?? cancelling.id, {
        user_id: currentUserId(user),
        user_name: user.name,
      });
      const mapped = { ...mapRestockRequest(saved), reviewedBy: user.name, finalizedAt: saved.reviewed_at ?? todayInputDate() };
      setRequests((current) => current.map((r) => r.id === cancelling.id ? mapped : r));
      setDuplicateRequest((current) => current?.id === cancelling.id ? null : current);
      toast.success("Restock request cancelled");
      setCancelling(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to cancel restock request.");
    } finally {
      setSavingCancel(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2"><FileBarChart2 className="h-6 w-6 text-emerald-700" />Restock Management</h1>
          <p className="text-muted-foreground">Create requests, review approvals, and confirm deliveries.</p>
        </div>
        <div className="flex items-center justify-end gap-3">
          <Button className="w-full bg-emerald-600 hover:bg-emerald-700 sm:w-auto" onClick={() => setOpenCreate(true)}>
            <Plus className="h-4 w-4 mr-1" />Create Restock Request
          </Button>
          <NotificationBellSlot />
        </div>
      </div>

      {duplicateRequest && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-4 text-amber-950">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="flex gap-3">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-amber-100 text-amber-700">
                <AlertTriangle className="h-4 w-4" />
              </span>
              <div>
                <div className="font-semibold">You have already submitted a request.</div>
                <div className="mt-1 text-sm text-amber-900">
                  Request {duplicateRequest.id} for {duplicateRequest.material} is still pending. Would you like to edit your request?
                </div>
              </div>
            </div>
            <div className="flex shrink-0 gap-2 md:justify-end">
              <Button
                variant="outline"
                className="border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
                onClick={() => setDuplicateRequest(null)}
              >
                Dismiss
              </Button>
              <Button
                className="bg-emerald-600 hover:bg-emerald-700"
                onClick={() => {
                  setEditing(duplicateRequest);
                  setDuplicateRequest(null);
                }}
              >
                <Edit className="mr-1 h-4 w-4" />Edit Request
              </Button>
            </div>
          </div>
        </div>
      )}

      <Tabs value={selectedTab} onValueChange={(value) => onTabChange(value as RestockManagementTab)} className="space-y-3">
        <div className="overflow-x-auto pb-1">
          <TabsList aria-label="Inventory Bookkeeper restock sections" className="grid w-full min-w-[720px] max-w-none grid-cols-3 items-stretch gap-2 rounded-none bg-transparent p-0">
            <TabsTrigger value="pending-approval" className="h-10 min-h-10 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-slate-900 transition-colors hover:bg-slate-50 data-[state=active]:border-emerald-600 data-[state=active]:bg-emerald-600 data-[state=active]:text-white">Pending Approval</TabsTrigger>
            <TabsTrigger value="awaiting-delivery" className="h-10 min-h-10 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-slate-900 transition-colors hover:bg-slate-50 data-[state=active]:border-emerald-600 data-[state=active]:bg-emerald-600 data-[state=active]:text-white">Awaiting Delivery</TabsTrigger>
            <TabsTrigger value="history" className="h-10 min-h-10 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-slate-900 transition-colors hover:bg-slate-50 data-[state=active]:border-emerald-600 data-[state=active]:bg-emerald-600 data-[state=active]:text-white">Restock History</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="pending-approval" className="mt-0">{renderActiveRequestTable("pending-approval")}</TabsContent>
        <TabsContent value="awaiting-delivery" className="mt-0">{renderActiveRequestTable("awaiting-delivery")}</TabsContent>
        <TabsContent value="history" className="mt-0">
          <RestockHistory records={requests.map(toRestockHistoryRecord).filter((record): record is RestockHistoryRecord => record !== null)} compact showPageHeader={false} />
        </TabsContent>
      </Tabs>

      <CreateRestockRequestDialog
        open={openCreate}
        onOpenChange={(open) => {
          setOpenCreate(open);
          if (!open) onSuggestionHandled?.();
        }}
        items={items}
        requests={requests}
        suggestedItemId={suggestedItemId}
        onCreate={handleCreate}
        onEditExisting={(request) => {
          setOpenCreate(false);
          setDuplicateRequest(null);
          setEditing(request);
          onSuggestionHandled?.();
        }}
      />
      <EditRestockRequestDialog request={editing} onOpenChange={(open) => !open && setEditing(null)} onUpdate={handleUpdate} />
      <Dialog open={!!viewing} onOpenChange={(o) => !o && setViewing(null)}>
        <DialogContent className="w-[calc(100vw-1rem)] sm:!max-w-[760px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-emerald-800">
              <span className="flex h-9 w-9 items-center justify-center rounded-md bg-emerald-100 text-emerald-700">
                <Eye className="h-5 w-5" />
              </span>
              Restock Request Details
            </DialogTitle>
            <DialogDescription>
              Review the material request information before manager approval.
            </DialogDescription>
          </DialogHeader>
          {viewing && (
            <div className="space-y-4">
              <div className="rounded-md border border-emerald-200 bg-emerald-50/70 p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1">
                    <div className="text-xs font-medium uppercase tracking-wide text-emerald-700">Request ID</div>
                    <div className="break-words text-lg font-semibold text-slate-950">{viewing.id}</div>
                    <div className="text-sm text-slate-600">Requested by {viewing.requestedBy} on {viewing.dateRequested}</div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Badge className={restockStatusBadgeClass(viewing.status)}>{getRestockStatusDisplayLabel(viewing.status)}</Badge>
                    <Badge className={restockPriorityBadgeClass(viewing.priority)}>{viewing.priority || "Normal"} Priority</Badge>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_220px]">
                <section className="rounded-md border bg-white p-4">
                  <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-800">
                    <Package className="h-4 w-4 text-emerald-700" />Material Information
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <RestockInfo label="Material" value={viewing.material} />
                    <RestockInfo label="Category" value={viewing.category || "Not specified"} />
                    <RestockInfo label="Initial Stock" value={String(viewing.currentAtRequest ?? "N/A")} />
                    <RestockInfo label="Minimum Stock at Request" value={String(viewing.minimumStockAtRequest ?? "N/A")} />
                  </div>
                </section>

                <section className="rounded-md border bg-slate-50 p-4">
                  <div className="mb-3 text-sm font-semibold text-slate-800">Request Summary</div>
                  <div className="space-y-3">
                    <div>
                      <div className="text-xs text-muted-foreground">Requested Quantity</div>
                      <div className="text-2xl font-semibold text-emerald-700">{viewing.requested}</div>
                    </div>
                    <div>
                      <div className="text-xs text-muted-foreground">Stock Gap</div>
                      <div className="font-medium text-slate-900">{viewing.minimumStockAtRequest == null || viewing.currentAtRequest == null ? "N/A" : Math.max(0, viewing.minimumStockAtRequest - viewing.currentAtRequest)}</div>
                    </div>
                  </div>
                </section>
              </div>

              <section className="rounded-md border bg-white p-4">
                <div className="mb-2 text-sm font-semibold text-slate-800">Reason for Restock</div>
                <p className="whitespace-pre-wrap rounded-md bg-slate-50 p-3 text-sm leading-relaxed text-slate-700">{viewing.reason || "No reason provided."}</p>
                {viewing.notes && (
                  <div className="mt-3">
                    <div className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Additional Notes</div>
                    <p className="whitespace-pre-wrap rounded-md border bg-white p-3 text-sm text-slate-700">{viewing.notes}</p>
                  </div>
                )}
              </section>

              {viewing.managerDecision && (
                <section className="rounded-md border border-red-200 bg-red-50/50 p-4">
                  <div className="mb-3 text-sm font-semibold text-red-800">Manager Decision</div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <RestockInfo label="Decision" value={viewing.managerDecision.decision} />
                    <RestockInfo label="Returned By" value={viewing.managerDecision.returnedBy || "N/A"} />
                    <RestockInfo label="Date Returned" value={viewing.managerDecision.dateReturned || "N/A"} />
                  </div>
                  <div className="mt-3">
                    <div className="mb-2 text-sm font-semibold text-slate-800">Reason for Return</div>
                    <p className="whitespace-pre-wrap break-words rounded-md bg-white p-3 text-sm leading-relaxed text-slate-700">{viewing.managerDecision.reason || "N/A"}</p>
                  </div>
                </section>
              )}

              {viewing.status !== "Pending" && (
                <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">
                  This request is locked because it is no longer awaiting approval.
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setViewing(null)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!cancelling} onOpenChange={(o) => !o && !savingCancel && setCancelling(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-700">
              <AlertTriangle className="h-5 w-5" />Cancel Restock Request?
            </DialogTitle>
            <DialogDescription>
              Are you sure you want to cancel this restock request? It will appear in Restock History as Cancelled and remain available for record-keeping.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelling(null)} disabled={savingCancel}>Keep Request</Button>
            <Button className="bg-red-600 hover:bg-red-700 text-white" onClick={handleConfirmCancel} disabled={savingCancel}>
              {savingCancel && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
              {savingCancel ? "Cancelling..." : "Yes, Cancel Request"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

type RestockRequest = {
  dbId?: number;
  itemDbId?: number;
  id: string;
  dateRequested: string;
  material: string;
  category: string;
  current: number;
  minimumStock?: number;
  currentAtRequest?: number | null;
  minimumStockAtRequest?: number | null;
  requested: number;
  reason: string;
  requestedBy: string;
  status: "Pending" | "Approved" | "Rejected" | "Cancelled" | "Returned" | "Completed";
  priority?: string;
  notes?: string;
  reviewedBy?: string;
  finalizedAt?: string;
  reviewNotes?: string;
  managerDecision?: {
    decision: "Returned";
    returnedBy: string;
    dateReturned: string;
    reason: string;
  };
  actualQuantityReceived?: number | null;
  deliveryReference?: string;
  deliveryNotes?: string;
};

type RestockRequestDraft = Omit<RestockRequest, "id" | "dateRequested" | "requestedBy" | "status">;

function toRestockHistoryRecord(request: RestockRequest): RestockHistoryRecord | null {
  const finalStatus = getRestockHistoryStatus(request.status);
  if (!finalStatus) {
    return null;
  }

  return {
    id: request.id,
    materialName: request.material || "N/A",
    category: request.category || "N/A",
    requestedQuantity: request.requested,
    currentQuantityAtRequest: request.currentAtRequest,
    minimumStockAtRequest: request.minimumStockAtRequest,
    priority: request.priority,
    actualQuantityReceived: request.actualQuantityReceived,
    requestedBy: request.requestedBy || "N/A",
    reviewedBy: request.reviewedBy || "N/A",
    dateRequested: request.dateRequested || "N/A",
    dateFinalized: request.finalizedAt ? formatDateLabel(databaseDateKey(request.finalizedAt)) : "N/A",
    finalStatus,
    reason: request.reason || "N/A",
    notes: request.notes || "N/A",
    decisionNotes: request.reviewNotes || "N/A",
    managerDecision: request.managerDecision,
    deliveryReference: request.deliveryReference || "N/A",
    deliveryNotes: request.deliveryNotes || "N/A",
  };
}

function initialRestockRequests(_userName: string): RestockRequest[] {
  return [];
}

function Detail({ label, value, className = "" }: { label: string; value: string; className?: string }) {
  return (
    <div className={`rounded-md border bg-slate-50 px-3 py-2 ${className}`}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="font-medium text-slate-900">{value}</div>
    </div>
  );
}

function RestockInfo({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-slate-50 px-3 py-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="font-medium text-slate-900">{value}</div>
    </div>
  );
}

function restockStatusBadgeClass(status: RestockRequest["status"]) {
  switch (status) {
    case "Approved":
    case "Completed":
      return "bg-emerald-100 text-emerald-800";
    case "Rejected":
    case "Cancelled":
    case "Returned":
      return "bg-red-100 text-red-800";
    default:
      return "bg-amber-100 text-amber-800";
  }
}

function restockPriorityBadgeClass(priority?: string) {
  return priority === "Urgent" ? "bg-red-100 text-red-800" : "bg-sky-100 text-sky-800";
}

function ConfirmRestockDeliveryDialog({ request, currentStock, currentStockLoading, saving, onOpenChange, onConfirm }: {
  request: RestockRequest | null;
  currentStock: number | null;
  currentStockLoading: boolean;
  saving: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (quantityReceived: number, deliveryReference: string) => Promise<void> | void;
}) {
  const [quantityReceived, setQuantityReceived] = useState("");
  const [deliveryReference, setDeliveryReference] = useState("");

  useEffect(() => {
    if (!request) return;
    setQuantityReceived(String(request.requested));
    setDeliveryReference(`DEL-${request.id}`);
  }, [request]);

  const handleConfirm = async () => {
    if (!request || saving) return;
    const quantity = Number(quantityReceived);
    if (!quantity || quantity <= 0) {
      toast.error("Received quantity must be greater than zero.");
      return;
    }
    await onConfirm(quantity, deliveryReference.trim());
  };

  return (
    <Dialog open={!!request} onOpenChange={(open) => !saving && onOpenChange(open)}>
      <DialogContent className="w-[calc(100vw-1rem)] sm:!max-w-[620px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-emerald-800">
            <CheckCircle2 className="h-5 w-5" />Confirm Restock Delivery
          </DialogTitle>
          <DialogDescription>
            Inventory stock will increase only after this delivery is confirmed.
          </DialogDescription>
        </DialogHeader>
        {request && (
          <div className="space-y-4">
            <div className="rounded-md border bg-slate-50 p-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <RestockInfo label="Request ID" value={request.id} />
                <RestockInfo label="Material" value={request.material} />
                <RestockInfo label="Requested Quantity" value={String(request.requested)} />
                <RestockInfo
                  label="Current Stock"
                  value={currentStockLoading ? "Loading current stock…" : currentStock === null ? "Unavailable" : String(currentStock)}
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Quantity Received <span className="text-red-500">*</span></Label>
                <Input
                  className="appearance-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={quantityReceived}
                  onChange={(event) => setQuantityReceived(event.target.value)}
                  onWheel={(event) => event.currentTarget.blur()}
                  disabled={saving}
                />
              </div>
              <div className="space-y-1">
                <Label>Delivery Reference</Label>
                <Input value={deliveryReference} onChange={(event) => setDeliveryReference(event.target.value)} disabled={saving} />
              </div>
            </div>
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Confirm only after the delivered materials are physically received and checked.
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button className="bg-emerald-600 hover:bg-emerald-700" disabled={saving} onClick={handleConfirm}>
            {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
            {saving ? "Confirming..." : "Confirm Delivery"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type RestockFormRow = {
  key: string;
  material: string;
  category: string;
  currentQty: string;
  minStock: string;
  requestedQty: string;
  priority: string;
};

function blankRestockFormRow(): RestockFormRow {
  return {
    key: String(Date.now() + Math.random()),
    material: "",
    category: "",
    currentQty: "",
    minStock: "",
    requestedQty: "",
    priority: "normal",
  };
}

function CreateRestockRequestDialog({ open, onOpenChange, items, requests, suggestedItemId, onCreate, onEditExisting }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  items: InventoryItem[];
  requests: RestockRequest[];
  suggestedItemId?: string | null;
  onCreate: (request: RestockRequestDraft | RestockRequestDraft[]) => Promise<void> | void;
  onEditExisting: (request: RestockRequest) => void;
}) {
  const [rows, setRows] = useState<RestockFormRow[]>([blankRestockFormRow()]);
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const activeItems = items.filter((item) => item.active !== false);
  const eligibleItems = activeItems.filter((item) => item.onHand <= getMinimumStock(item));
  const hasAvailableMaterials = hasAvailableRestockMaterials(eligibleItems, rows);
  const canAddRow = canAddRestockRequestRow(eligibleItems, rows);
  const selectedItems = rows.map((row) => eligibleItems.find((item) => item.id === row.material));
  const existingPendingRequests = selectedItems.map((item) => findPendingRestockRequest(requests, item)).filter(Boolean) as RestockRequest[];
  const hasDuplicateInForm = rows.some((row, index) => row.material && rows.findIndex((candidate) => candidate.material === row.material) !== index);
  const canRequestRestock = rows.some((row) => row.material) && rows.every((row) => {
    if (!row.material) return false;
    return (Number(row.currentQty) || 0) <= (Number(row.minStock) || 0) && (Number(row.requestedQty) || 0) > 0;
  });

  const rowFromItem = (item: InventoryItem): RestockFormRow => ({
    key: String(Date.now() + Math.random()),
    material: item.id,
    category: item.category ?? "",
    currentQty: String(item.onHand),
    minStock: String(getMinimumStock(item)),
    requestedQty: "",
    priority: deriveStatus(item) === "Out of Stock" ? "urgent" : "normal",
  });

  const applyItemSuggestion = (item?: InventoryItem) => {
    if (!item) return;
    setRows([rowFromItem(item)]);
    setReason(`Automatic low-stock suggestion: current stock is ${item.onHand} ${item.unit}, minimum stock is ${getMinimumStock(item)} ${item.unit}.`);
  };

  useEffect(() => {
    if (!open || !suggestedItemId) return;
    applyItemSuggestion(eligibleItems.find((item) => item.id === suggestedItemId));
  }, [open, suggestedItemId, items]);

  const handleMaterialChange = (rowKey: string, itemId: string) => {
    const item = eligibleItems.find((option) => option.id === itemId);
    setRows((current) => {
      if (item && current.some((row) => row.key !== rowKey && row.material === itemId)) {
        return current;
      }

      return current.map((row) => row.key === rowKey
        ? item
          ? rowFromItem(item)
          : { ...row, material: "", category: "", currentQty: "", minStock: "", requestedQty: "", priority: "normal" }
        : row);
    });
  };

  const updateRow = (rowKey: string, patch: Partial<RestockFormRow>) => {
    setRows((current) => current.map((row) => row.key === rowKey ? { ...row, ...patch } : row));
  };

  const handleSubmit = async () => {
    if (saving) return;
    if (!canRequestRestock || !reason.trim()) {
      toast.error("Please fill in all required fields");
      return;
    }
    if (hasDuplicateInForm) {
      toast.error("Each restock request row must use a different item.");
      return;
    }
    if (existingPendingRequests.length) {
      toast.info("You have already submitted a request for this item.");
      return;
    }

    setSaving(true);
    try {
      const requestDrafts = rows.map((row) => {
        const selectedItem = eligibleItems.find((item) => item.id === row.material)!;
        return {
          itemDbId: Number(inventoryRecordId(selectedItem)) || undefined,
          material: selectedItem.name,
          category: row.category || "Not specified",
          current: Number(row.currentQty) || 0,
          minimumStock: Number(row.minStock) || 0,
          requested: Number(row.requestedQty) || 0,
          reason: reason.trim(),
          priority: row.priority === "urgent" ? "Urgent" : "Normal",
          notes,
        };
      });
      await onCreate(requestDrafts);
      onOpenChange(false);
      setRows([blankRestockFormRow()]);
      setReason("");
      setNotes("");
    } catch {
      // Parent handler already shows the database error toast.
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !saving && onOpenChange(nextOpen)}>
      <DialogContent className="w-[calc(100vw-1rem)] sm:!max-w-[920px] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-emerald-700">
            <Plus className="h-5 w-5" />Create Restock Request
          </DialogTitle>
          <DialogDescription>
            Submit one or more requests only for materials at or below minimum stock.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-3">
            {rows.map((row, index) => {
              const selectedItem = eligibleItems.find((item) => item.id === row.material);
              const existingPendingRequest = findPendingRestockRequest(requests, selectedItem);
              return (
                <div key={row.key} className="rounded-md border bg-white p-3">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold">Request Item {index + 1}</div>
                      <div className="text-xs text-muted-foreground">Only low-stock items are selectable.</div>
                    </div>
                    {rows.length > 1 && (
                      <Button type="button" variant="outline" size="sm" className="text-red-600" disabled={saving} onClick={() => setRows((current) => current.filter((candidate) => candidate.key !== row.key))}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
                    <div className="space-y-1 lg:col-span-2">
                      <Label>Material Name <span className="text-red-500">*</span></Label>
                      <Select value={row.material} onValueChange={(value) => handleMaterialChange(row.key, value)} disabled={saving}>
                        <SelectTrigger disabled={saving}><SelectValue placeholder="Select inventory item" /></SelectTrigger>
                        <SelectContent>
                          {getRestockMaterialOptionsForRow(eligibleItems, rows, row.key).map((item) => (
                            <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label>Category</Label>
                      <Input value={row.category} placeholder="Auto-filled" disabled />
                    </div>
                    <div className="space-y-1">
                      <Label>Priority Level</Label>
                      <Select value={row.priority} onValueChange={(value) => updateRow(row.key, { priority: value })} disabled={saving}>
                        <SelectTrigger disabled={saving}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="normal">Normal</SelectItem>
                          <SelectItem value="urgent">Urgent</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label>Current Quantity</Label>
                      <Input type="number" value={row.currentQty} placeholder="0" disabled />
                    </div>
                    <div className="space-y-1">
                      <Label>Minimum Stock Level</Label>
                      <Input type="number" value={row.minStock} placeholder="0" disabled />
                    </div>
                    <div className="space-y-1 md:col-span-2">
                      <Label>Requested Quantity <span className="text-red-500">*</span></Label>
                      <Input type="number" value={row.requestedQty} onChange={(event) => updateRow(row.key, { requestedQty: event.target.value })} placeholder="Enter quantity to request" disabled={saving} />
                    </div>
                  </div>
                  {existingPendingRequest && (
                    <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
                  <div className="font-semibold">You have already submitted a request.</div>
                  <div className="mt-1 text-amber-900">
                    Request {existingPendingRequest.id} for {existingPendingRequest.material} is still pending. Would you like to edit your request?
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    className="mt-3 bg-emerald-600 hover:bg-emerald-700"
                    onClick={() => onEditExisting(existingPendingRequest)}
                  >
                    <Edit className="mr-1 h-4 w-4" />Edit Request
                  </Button>
                </div>
                  )}
                </div>
              );
            })}
            {eligibleItems.length === 0 && (
              <p className="rounded-md border bg-slate-50 p-3 text-sm text-muted-foreground">No inventory items are currently at or below minimum stock.</p>
            )}
            {eligibleItems.length > 0 && !hasAvailableMaterials && (
              <p className="text-sm text-muted-foreground">All eligible materials have been selected.</p>
            )}
            <Button type="button" variant="outline" disabled={saving || !canAddRow} onClick={() => setRows((current) => [...current, blankRestockFormRow()])}>
              <Plus className="mr-1 h-4 w-4" />Add Item Request
            </Button>
          </div>

          <div className="space-y-1">
            <Label>Reason for Restock <span className="text-red-500">*</span></Label>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Below minimum stock level, high demand expected" rows={2} disabled={saving} />
          </div>

          <div className="space-y-1">
            <Label>Additional Notes</Label>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional additional information" rows={2} disabled={saving} />
          </div>

          <div className="text-xs text-muted-foreground bg-sky-50 border border-sky-200 rounded-md p-3">
            <strong>Note:</strong> This request will be sent to the Manager/Admin only when current stock is at or below the minimum stock level.
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={handleSubmit} disabled={saving || !canRequestRestock || hasDuplicateInForm || existingPendingRequests.length > 0}>
              {saving ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <FileBarChart2 className="h-4 w-4 mr-1" />}
              {saving ? "Submitting..." : rows.length > 1 ? "Submit Requests" : "Submit Request"}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EditRestockRequestDialog({ request, onOpenChange, onUpdate }: {
  request: RestockRequest | null;
  onOpenChange: (open: boolean) => void;
  onUpdate: (request: RestockRequest) => Promise<void> | void;
}) {
  const [material, setMaterial] = useState("");
  const [category, setCategory] = useState("");
  const [currentQty, setCurrentQty] = useState("");
  const [minStock, setMinStock] = useState("");
  const [requestedQty, setRequestedQty] = useState("");
  const [reason, setReason] = useState("");
  const [priority, setPriority] = useState("normal");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  React.useEffect(() => {
    if (!request) return;

    setMaterial(request.material);
    setCategory(request.category === "Not specified" ? "" : request.category);
    setCurrentQty(request.currentAtRequest == null ? "" : String(request.currentAtRequest));
    setMinStock(request.minimumStock == null ? "" : String(request.minimumStock));
    setRequestedQty(String(request.requested));
    setReason(request.reason);
    setPriority(request.priority === "Urgent" ? "urgent" : "normal");
    setNotes(request.notes || "");
  }, [request]);

  const handleSubmit = async () => {
    if (!request) return;
    if (saving) return;

    if (request.status !== "Pending") {
      toast.error("This restock request is locked after manager action");
      onOpenChange(false);
      return;
    }

    if (!material || !requestedQty || !reason) {
      toast.error("Please fill in all required fields");
      return;
    }
    if ((Number(requestedQty) || 0) <= 0) {
      toast.error("Requested quantity must be greater than zero");
      return;
    }

    setSaving(true);
    try {
      await onUpdate({
        ...request,
        material,
        category: category || "Not specified",
        current: Number(currentQty) || 0,
        minimumStock: Number(minStock) || 0,
        requested: Number(requestedQty) || 0,
        reason,
        priority: priority === "urgent" ? "Urgent" : "Normal",
        notes,
      });
    } catch {
      // Parent handler already shows the database error toast.
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!request} onOpenChange={(nextOpen) => !saving && onOpenChange(nextOpen)}>
      <DialogContent className="w-[calc(100vw-1rem)] sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-emerald-700">
            <Edit className="h-5 w-5" />Edit Restock Request
          </DialogTitle>
          <DialogDescription>
            Pending requests can be corrected before manager approval.
          </DialogDescription>
        </DialogHeader>
        {request && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Detail label="Request ID" value={request.id} />
              <Detail label="Date Requested" value={request.dateRequested} />
              <div className="space-y-1">
                <Label>Material Name <span className="text-red-500">*</span></Label>
                <Input value={material} placeholder="Selected material" disabled />
              </div>
              <div className="space-y-1">
                <Label>Category</Label>
                <Input value={category} placeholder="Auto-filled" disabled />
              </div>
              <div className="space-y-1">
                <Label>Current Quantity</Label>
                <Input type="number" value={currentQty} placeholder="N/A" disabled />
              </div>
              <div className="space-y-1">
                <Label>Minimum Stock Level</Label>
                <Input type="number" value={minStock} placeholder="N/A" disabled />
              </div>
              <div className="space-y-1">
                <Label>Requested Quantity <span className="text-red-500">*</span></Label>
                <Input type="number" value={requestedQty} onChange={(e) => setRequestedQty(e.target.value)} placeholder="Enter quantity to request" disabled={saving} />
              </div>
              <div className="space-y-1">
                <Label>Priority Level</Label>
                <Select value={priority} onValueChange={setPriority} disabled={saving}>
                  <SelectTrigger disabled={saving}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="normal">Normal</SelectItem>
                    <SelectItem value="urgent">Urgent</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1">
              <Label>Reason for Restock <span className="text-red-500">*</span></Label>
              <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Below minimum stock level, high demand expected" rows={2} disabled={saving} />
            </div>

            <div className="space-y-1">
              <Label>Additional Notes</Label>
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional additional information" rows={2} disabled={saving} />
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
              <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={handleSubmit} disabled={saving}>
                {saving ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Edit className="h-4 w-4 mr-1" />}
                {saving ? "Saving..." : "Save Changes"}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

void TrendingUp;
void ArrowDownCircle;


