import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Avatar, AvatarFallback } from "./ui/avatar";
import { Bell, Check, CheckCheck, ExternalLink, Leaf, Loader2, LogOut, Menu, RefreshCw, X } from "lucide-react";
import { ROLE_LABELS, User } from "./types";
import { useAppData } from "../lib/app-data-context";
import { getAppNotifications, markAllAppNotificationsAsRead, markAppNotificationAsRead, type AppNotification } from "../lib/api";
import { getInventoryItemAuditId } from "../lib/inventory-item-notification";
import { getReturnedPayrollNotificationAction } from "../lib/payroll-return-notification";
import { getPayrollApprovalNotificationAction } from "../lib/payroll-approval-notification";
import { getPayrollManagerReturnNotificationAction } from "../lib/payroll-manager-return-notification";
import { getProductionSourceCorrectionAction } from "../lib/payroll-production-correction-notification";

interface NavItem {
  id: string;
  label: string;
  icon: ReactNode;
  section?: string;
  separatorBefore?: boolean;
}

interface Props {
  user: User;
  onLogout: () => void;
  navItems: NavItem[];
  active: string;
  onChange: (id: string) => void;
  children: ReactNode;
  onNotificationNavigate?: (notification: AppNotification) => void | Promise<boolean>;
}

const NotificationContext = createContext<{ user: User; onNavigate?: Props["onNotificationNavigate"] } | null>(null);

export function DarbcoLayout({ user, onLogout, navItems, active, onChange, children, onNotificationNavigate }: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const { loading, error } = useAppData();
  const initials = user.name.split(" ").map((n) => n[0]).join("").slice(0, 2);
  const handleMobileNav = (id: string) => {
    onChange(id);
    setMenuOpen(false);
  };

  return (
    <div className="min-h-screen overflow-x-clip bg-slate-50 xl:flex">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col bg-gradient-to-b from-emerald-900 to-emerald-950 text-emerald-50 xl:flex 2xl:w-72">
        <div className="p-5 border-b border-emerald-800">
          <div className="flex items-center gap-2">
            <div className="h-9 w-9 rounded-full bg-emerald-500/20 flex items-center justify-center">
              <Leaf className="h-5 w-5 text-emerald-300" />
            </div>
            <div>
              <div className="tracking-wide">DARBCO</div>
              <div className="text-[10px] text-emerald-300/80 leading-tight">
                Banana Production<br />Management System
              </div>
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto p-3">
          {navItems.map((item, index) => {
            const startsSection = Boolean(item.section && navItems[index - 1]?.section !== item.section);

            return (
              <div key={item.id} className={item.separatorBefore ? "border-t border-emerald-800/70 pt-2" : undefined}>
                {startsSection && (
                  <div className="px-3 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-emerald-300/70">
                    {item.section}
                  </div>
                )}
                <button
                  onClick={() => onChange(item.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-left transition ${
                    active === item.id
                      ? "bg-emerald-500 text-white shadow"
                      : "text-emerald-100/90 hover:bg-emerald-800/60"
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              </div>
            );
          })}
        </nav>

        <div className="p-3 border-t border-emerald-800">
          <div className="flex items-center gap-3 p-2 rounded-md bg-emerald-800/40">
            <Avatar className="h-9 w-9">
              <AvatarFallback className="bg-emerald-500 text-white">{initials}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm">{user.name}</div>
              <div className="text-[11px] text-emerald-300/80">{ROLE_LABELS[user.role]}</div>
            </div>
            <button
              onClick={onLogout}
              className="p-1.5 rounded hover:bg-emerald-700/60"
              title="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      <main className="min-w-0 flex-1 overflow-x-clip xl:ml-64 2xl:ml-72">
        <header className="sticky top-0 z-30 relative border-b border-emerald-900/10 bg-white/95 backdrop-blur xl:hidden">
          <div className="flex items-center gap-3 px-3 py-3 sm:px-4 xl:h-14 xl:justify-end xl:px-5 xl:py-0 2xl:px-8">
            <button
              type="button"
              onClick={() => setMenuOpen((open) => !open)}
              className="shrink-0 rounded-md border p-2 text-slate-700 hover:bg-slate-50 xl:hidden"
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              aria-expanded={menuOpen}
            >
              {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
            <div className="h-9 w-9 shrink-0 rounded-full bg-emerald-100 flex items-center justify-center xl:hidden">
              <Leaf className="h-5 w-5 text-emerald-700" />
            </div>
            <div className="min-w-0 flex-1 xl:hidden">
              <div className="truncate text-sm font-medium">DARBCO</div>
              <div className="truncate text-xs text-muted-foreground">{ROLE_LABELS[user.role]}</div>
            </div>
            <button
              onClick={onLogout}
              className="shrink-0 rounded-md border px-2.5 py-2 text-sm hover:bg-slate-50 xl:hidden"
              title="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </header>

        {menuOpen && (
          <div className="fixed inset-0 z-40 xl:hidden">
            <button
              type="button"
              aria-label="Close navigation menu"
              className="absolute inset-0 bg-slate-950/40"
              onClick={() => setMenuOpen(false)}
            />
            <aside className="relative flex h-full w-[min(18rem,calc(100vw-1rem))] flex-col bg-white shadow-xl">
              <div className="flex items-center gap-3 border-b px-4 py-3">
                <button
                  type="button"
                  onClick={() => setMenuOpen(false)}
                  className="shrink-0 rounded-md border p-2 text-slate-700 hover:bg-slate-50"
                  aria-label="Close menu"
                >
                  <X className="h-5 w-5" />
                </button>
                <div className="h-9 w-9 shrink-0 rounded-full bg-emerald-100 flex items-center justify-center">
                  <Leaf className="h-5 w-5 text-emerald-700" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">DARBCO</div>
                  <div className="truncate text-xs text-muted-foreground">{ROLE_LABELS[user.role]}</div>
                </div>
              </div>

              <nav className="flex-1 space-y-2 overflow-y-auto px-3 py-4">
                {navItems.map((item, index) => {
                  const startsSection = Boolean(item.section && navItems[index - 1]?.section !== item.section);

                  return (
                    <div key={item.id} className={item.separatorBefore ? "border-t border-slate-200 pt-2" : undefined}>
                      {startsSection && (
                        <div className="px-3 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                          {item.section}
                        </div>
                      )}
                      <button
                        onClick={() => handleMobileNav(item.id)}
                        className={`flex min-h-11 w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm transition ${
                          active === item.id
                            ? "bg-emerald-600 text-white shadow-sm"
                            : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                        }`}
                      >
                        {item.icon}
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      </button>
                    </div>
                  );
                })}
              </nav>

              <div className="border-t p-3">
                <div className="flex items-center gap-3 rounded-md bg-emerald-50 p-2">
                  <Avatar className="h-9 w-9">
                    <AvatarFallback className="bg-emerald-500 text-white">{initials}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{user.name}</div>
                    <div className="truncate text-xs text-muted-foreground">{ROLE_LABELS[user.role]}</div>
                  </div>
                  <button
                    onClick={onLogout}
                    className="shrink-0 rounded-md border bg-white px-2.5 py-2 text-sm hover:bg-slate-50"
                    title="Sign out"
                  >
                    <LogOut className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </aside>
          </div>
        )}

        {loading && (
          <div className="border-b border-sky-200 bg-sky-50 px-4 py-2 text-sm text-sky-800">
            Syncing the latest records in the background...
          </div>
        )}
        {error && (
          <div className="border-b border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
            {error}
          </div>
        )}
        <NotificationContext.Provider value={{ user, onNavigate: onNotificationNavigate }}>
          <div className="mx-auto w-full max-w-[1920px] p-3 sm:p-4 md:p-5 lg:p-6 2xl:p-8">{children}</div>
        </NotificationContext.Provider>
      </main>
    </div>
  );
}

export function NotificationBellSlot() {
  const context = useContext(NotificationContext);
  if (!context) return null;

  return (
    <div className="relative z-40 ml-auto flex shrink-0 items-center border-l border-slate-200 pl-3">
      <NotificationBell user={context.user} onNavigate={context.onNavigate} />
    </div>
  );
}

function NotificationBell({ user, onNavigate }: { user: User; onNavigate?: (notification: AppNotification) => void | Promise<boolean> }) {
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [retryVersion, setRetryVersion] = useState(0);
  const popoverRef = useRef<HTMLDivElement>(null);
  const isSupportedDashboard = [
    "production_clerk",
    "inventory_bookkeeper",
    "payroll_personnel",
    "finance_officer",
    "manager_admin",
  ].includes(user.role);

  useEffect(() => {
    if (!isSupportedDashboard) {
      setLoading(false);
      return;
    }

    let mounted = true;
    let requestInFlight = false;
    const loadNotifications = async (showLoading = false) => {
      if (requestInFlight) return;
      requestInFlight = true;
      if (showLoading) {
        setLoading(true);
        setError(null);
      }

      try {
        const response = await getAppNotifications();
        if (mounted) {
          setNotifications(response.notifications);
          setUnreadCount(response.unread_count);
          setError(null);
        }
      } catch (loadError) {
        if (mounted) {
          setError(loadError instanceof Error ? loadError.message : "Unable to load notifications.");
        }
      } finally {
        requestInFlight = false;
        if (mounted && showLoading) setLoading(false);
      }
    };

    void loadNotifications(true);
    const interval = window.setInterval(() => void loadNotifications(), 30_000);
    return () => {
      mounted = false;
      window.clearInterval(interval);
    };
  }, [isSupportedDashboard, retryVersion]);

  useEffect(() => {
    if (!isOpen) return;

    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!popoverRef.current?.contains(event.target as Node)) setIsOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsOpen(false);
    };

    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [isOpen]);

  const markOneAsRead = useCallback(async (notification: AppNotification) => {
    if (notification.read_at || markingId || markingAll) return;
    setMarkingId(notification.id);
    setActionError(null);
    try {
      await markAppNotificationAsRead(notification.id);
      setNotifications((current) => current.map((item) => item.id === notification.id
        ? { ...item, read_at: new Date().toISOString() }
        : item));
      setUnreadCount((current) => Math.max(0, current - 1));
    } catch (markError) {
      setActionError(markError instanceof Error ? markError.message : "Unable to mark the notification as read.");
    } finally {
      setMarkingId(null);
    }
  }, [markingAll, markingId]);

  const markAllAsRead = useCallback(async () => {
    if (unreadCount === 0 || markingAll || markingId) return;
    setMarkingAll(true);
    setActionError(null);
    try {
      const response = await markAllAppNotificationsAsRead();
      setNotifications((current) => current.map((item) => item.read_at
        ? item
        : { ...item, read_at: response.read_at }));
      setUnreadCount(response.unread_count);
    } catch (markError) {
      setActionError(markError instanceof Error ? markError.message : "Unable to mark notifications as read.");
    } finally {
      setMarkingAll(false);
    }
  }, [markingAll, markingId, unreadCount]);

  const handleNavigate = async (notification: AppNotification) => {
    if (!getNotificationDestinationLabel(user, notification) || !onNavigate) return;
    setActionError(null);
    try {
      const navigated = await onNavigate(notification);
      if (navigated === false) {
        setActionError("This record is no longer available to review.");
        return;
      }
      setIsOpen(false);
      void markOneAsRead(notification);
    } catch (navigationError) {
      setActionError(navigationError instanceof Error ? navigationError.message : "Unable to open this record.");
    }
  };

  if (!isSupportedDashboard) return null;

  return (
    <div className="relative shrink-0" ref={popoverRef}>
      <button
        type="button"
        className="relative inline-flex h-10 w-10 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
        aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ""}`}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        onClick={() => setIsOpen((open) => !open)}
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-600 px-1 text-[10px] font-semibold text-white">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <section role="dialog" aria-label="Notifications" className="absolute right-0 top-full z-50 mt-2 w-[min(24rem,calc(100vw-1.5rem))] overflow-hidden rounded-lg border border-slate-200 bg-white text-slate-900 shadow-xl">
          <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold">Notifications</h2>
              <p className="text-xs text-slate-500">{unreadCount} unread</p>
            </div>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded px-2 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:text-slate-400 disabled:hover:bg-transparent"
              disabled={unreadCount === 0 || markingAll || markingId !== null}
              onClick={() => void markAllAsRead()}
            >
              {markingAll ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCheck className="h-3.5 w-3.5" />}
              Mark All as Read
            </button>
          </div>

          {error && (
            <div role="alert" className="m-3 flex items-start justify-between gap-3 rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800">
              <span>{error}</span>
              <button type="button" className="inline-flex shrink-0 items-center gap-1 font-medium" onClick={() => setRetryVersion((current) => current + 1)}>
                <RefreshCw className="h-3 w-3" /> Retry
              </button>
            </div>
          )}
          {actionError && <p role="alert" className="mx-3 mt-3 rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-800">{actionError}</p>}

          <div className="max-h-[min(65vh,28rem)] overflow-y-auto p-2">
            {loading ? (
              <div className="flex items-center justify-center gap-2 p-6 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Loading notifications...</div>
            ) : !error && notifications.length === 0 ? (
              <p className="p-6 text-center text-sm text-slate-500">You’re all caught up. No notifications yet.</p>
            ) : notifications.map((notification) => {
              const destinationLabel = onNavigate ? getNotificationDestinationLabel(user, notification) : null;
              return (
                <article key={notification.id} className={`mb-1 rounded-md border p-3 ${notification.read_at ? "border-transparent bg-white" : "border-emerald-100 bg-emerald-50/70"}`}>
                  <div className="flex items-start gap-3">
                    <div className={`mt-1 h-2 w-2 shrink-0 rounded-full ${notification.read_at ? "bg-slate-300" : "bg-emerald-600"}`} aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-medium">{getNotificationTitle(notification)}</p>
                        {notification.created_at && <time className="shrink-0 text-[10px] text-slate-500">{formatNotificationDate(notification.created_at)}</time>}
                      </div>
                      <p className="mt-1 break-words text-xs text-slate-600">{getNotificationMessage(notification)}</p>
                      {destinationLabel && (
                        <button type="button" className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline" onClick={() => void handleNavigate(notification)}>
                          {destinationLabel} <ExternalLink className="h-3 w-3" />
                        </button>
                      )}
                      {!notification.read_at && (
                        <button
                          type="button"
                          className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-emerald-700 disabled:opacity-50"
                          disabled={markingId === notification.id || markingAll}
                          onClick={() => void markOneAsRead(notification)}
                        >
                          {markingId === notification.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                          Mark as Read
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

function getNotificationDestinationLabel(user: User, notification: AppNotification): string | null {
  const productionCorrectionAction = getProductionSourceCorrectionAction(notification, user.role);
  if (productionCorrectionAction) return productionCorrectionAction;

  if (user.role === "inventory_bookkeeper" && notification.type.endsWith("RestockRequestDecision")) {
    const requestId = Number(notification.data.restock_request_id);
    const status = notification.data.status;
    if (!Number.isSafeInteger(requestId) || requestId <= 0) return null;
    return status === "Rejected" || status === "Returned" || status === "Approved"
      ? "View restock request"
      : null;
  }

  if (user.role === "manager_admin" && notification.type.endsWith("RestockRequestSubmitted")) {
    const requestId = Number(notification.data.restock_request_id);
    return Number.isSafeInteger(requestId) && requestId > 0 ? "View restock request" : null;
  }

  if (user.role === "manager_admin" && getInventoryItemAuditId(notification.type, notification.data) !== null) {
    return "View audit details";
  }

  const payrollApprovalAction = getPayrollApprovalNotificationAction(notification, user.role);
  if (payrollApprovalAction) return payrollApprovalAction;

  const managerReturnAction = getPayrollManagerReturnNotificationAction(notification, user.role);
  if (managerReturnAction) return managerReturnAction;

  if (user.role === "finance_officer" && notification.type.endsWith("PayrollSubmittedForValidation")) {
    if (notification.data.status !== "Submitted for Validation") return null;
    const payrollSlipId = Number(notification.data.payroll_slip_id);
    return Number.isSafeInteger(payrollSlipId) && payrollSlipId > 0 ? "View pending payroll" : null;
  }

  const returnedPayrollAction = getReturnedPayrollNotificationAction(notification, user.role);
  if (returnedPayrollAction) return returnedPayrollAction;

  return null;
}

function getNotificationTitle(notification: AppNotification): string {
  if (notification.type.endsWith("RestockRequestDecision")) {
    const isDeclined = notification.data.status === "Rejected" || notification.data.status === "Returned";
    const status = isDeclined ? "declined" : "approved";
    const material = typeof notification.data.material_name === "string" ? notification.data.material_name : "restock request";
    return `Restock request ${status}: ${material}`;
  }

  if (notification.type.endsWith("PayrollSubmittedForValidation")) {
    if (typeof notification.data.title === "string" && notification.data.title.trim()) return notification.data.title;
    return "Payroll Submitted for Validation";
  }

  if (typeof notification.data.title === "string" && notification.data.title.trim()) return notification.data.title;
  const className = notification.type.split("\\").pop() ?? "Notification";
  return className.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/Notification$/, "notification") || "Notification";
}

function getNotificationMessage(notification: AppNotification): string {
  if (notification.type.endsWith("RestockRequestSubmitted")) {
    const message = typeof notification.data.message === "string" ? notification.data.message : "A new restock request is awaiting review.";
    const requestNo = typeof notification.data.request_id === "string" ? notification.data.request_id : "Request ID unavailable";
    const material = typeof notification.data.material_name === "string" ? notification.data.material_name : "Material unavailable";
    const quantity = typeof notification.data.requested_quantity === "number" || typeof notification.data.requested_quantity === "string"
      ? String(notification.data.requested_quantity)
      : "N/A";
    const requester = typeof notification.data.requester_name === "string" ? notification.data.requester_name : "N/A";
    return `${message} · ${requestNo} · ${material} · Qty ${quantity} · Requested by ${requester}`;
  }

  if (notification.type.endsWith("RestockRequestDecision")) {
    const requestNo = typeof notification.data.request_id === "string" ? notification.data.request_id : "Request details unavailable";
    const quantity = typeof notification.data.requested_quantity === "number" || typeof notification.data.requested_quantity === "string"
      ? ` · Qty ${notification.data.requested_quantity}`
      : "";
    const notes = typeof notification.data.review_notes === "string" && notification.data.review_notes.trim()
      ? ` · ${notification.data.review_notes}`
      : "";
    return `${requestNo}${quantity}${notes}`;
  }

  if (notification.type.endsWith("PayrollSubmittedForValidation")) {
    if (notification.data.status === "Validated") {
      const message = typeof notification.data.message === "string" ? notification.data.message : "This payroll was validated and is awaiting Manager approval.";
      const slipNo = typeof notification.data.slip_no === "string" ? notification.data.slip_no : "Payroll slip unavailable";
      const beneficiary = typeof notification.data.beneficiary_name === "string" ? notification.data.beneficiary_name : "Beneficiary unavailable";
      const financeOfficer = typeof notification.data.validated_by_name === "string" ? notification.data.validated_by_name : "Finance Officer";
      const validatedAt = typeof notification.data.validated_at === "string"
        ? formatNotificationTimestamp(notification.data.validated_at)
        : "Validation time unavailable";
      return `${message} · ${slipNo} · ${beneficiary} · Validated by ${financeOfficer} · ${validatedAt}`;
    }

    if (notification.data.status !== "Submitted for Validation") {
      const message = typeof notification.data.message === "string" ? notification.data.message : "This payroll is no longer awaiting validation.";
      const slipNo = typeof notification.data.slip_no === "string" ? notification.data.slip_no : "Payroll slip unavailable";
      const beneficiary = typeof notification.data.beneficiary_name === "string" ? notification.data.beneficiary_name : "Beneficiary unavailable";
      const returnedBy = typeof notification.data.returned_by_name === "string" ? notification.data.returned_by_name : "Finance Officer";
      const returnedAt = typeof notification.data.returned_at === "string"
        ? formatNotificationTimestamp(notification.data.returned_at)
        : "Return time unavailable";
      return `${message} · ${slipNo} · ${beneficiary} · Returned by ${returnedBy} · ${returnedAt}`;
    }

    const message = typeof notification.data.message === "string" ? notification.data.message : "A payroll slip is awaiting Finance Officer validation.";
    const slipNo = typeof notification.data.slip_no === "string" ? notification.data.slip_no : "Payroll slip unavailable";
    const beneficiary = typeof notification.data.beneficiary_name === "string" ? notification.data.beneficiary_name : "Beneficiary unavailable";
    const submitter = typeof notification.data.submitter_name === "string" ? notification.data.submitter_name : "N/A";
    const submittedAt = typeof notification.data.submitted_at === "string"
      ? formatNotificationTimestamp(notification.data.submitted_at)
      : "Submission time unavailable";
    return `${message} · ${slipNo} · ${beneficiary} · Submitted by ${submitter} · ${submittedAt}`;
  }

  if (notification.type.endsWith("PayrollReturnedForCorrection")) {
    const slipNo = typeof notification.data.slip_no === "string" ? notification.data.slip_no : "Payroll slip unavailable";
    const beneficiary = typeof notification.data.beneficiary_name === "string" ? notification.data.beneficiary_name : "Beneficiary unavailable";
    const areaCount = Number(notification.data.correction_area_count);
    const areas = Number.isSafeInteger(areaCount) && areaCount >= 0
      ? `${areaCount} correction ${areaCount === 1 ? "area" : "areas"}`
      : "Correction areas unavailable";
    const financeOfficer = typeof notification.data.finance_officer_name === "string" ? notification.data.finance_officer_name : "Finance Officer";
    const returnedAt = typeof notification.data.returned_at === "string"
      ? formatNotificationTimestamp(notification.data.returned_at)
      : "Return time unavailable";
    return `${slipNo} · ${beneficiary} · ${areas} · Returned by ${financeOfficer} · ${returnedAt}`;
  }

  if (notification.type.endsWith("PayrollAwaitingApproval")) {
    const message = typeof notification.data.message === "string" ? notification.data.message : "A payroll slip is awaiting final Manager approval.";
    const slipNo = typeof notification.data.slip_no === "string" ? notification.data.slip_no : "Payroll slip unavailable";
    const beneficiary = typeof notification.data.beneficiary_name === "string" ? notification.data.beneficiary_name : "Beneficiary unavailable";
    const payrollPeriod = typeof notification.data.payroll_period === "string" ? notification.data.payroll_period : "Payroll period unavailable";
    const financeOfficer = typeof notification.data.finance_officer_name === "string" ? notification.data.finance_officer_name : "Finance Officer";
    const validatedAt = typeof notification.data.validated_at === "string"
      ? formatNotificationTimestamp(notification.data.validated_at)
      : "Validation time unavailable";
    return `${message} · ${slipNo} · ${beneficiary} · ${payrollPeriod} · Validated by ${financeOfficer} · ${validatedAt}`;
  }

  if (notification.type.endsWith("PayrollReturnedByManager")) {
    const slipNo = typeof notification.data.slip_no === "string" ? notification.data.slip_no : "Payroll slip unavailable";
    const beneficiary = typeof notification.data.beneficiary_name === "string" ? notification.data.beneficiary_name : "Beneficiary unavailable";
    const payrollPeriod = typeof notification.data.payroll_period === "string" ? notification.data.payroll_period : "Payroll period unavailable";
    const manager = typeof notification.data.manager_name === "string" ? notification.data.manager_name : "Manager/Admin";
    const reason = typeof notification.data.reason === "string" ? notification.data.reason : "No return reason provided.";
    const returnedAt = typeof notification.data.returned_at === "string"
      ? formatNotificationTimestamp(notification.data.returned_at)
      : "Return time unavailable";
    return `${slipNo} · ${beneficiary} · ${payrollPeriod} · Returned by ${manager} · ${reason} · ${returnedAt}`;
  }

  if (typeof notification.data.message === "string" && notification.data.message.trim()) return notification.data.message;
  if (typeof notification.data.description === "string" && notification.data.description.trim()) return notification.data.description;
  return "You have a notification.";
}

function formatNotificationDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

function formatNotificationTimestamp(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}
