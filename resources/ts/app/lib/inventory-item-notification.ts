export function getInventoryItemAuditId(notificationType: string, data: Record<string, unknown>): number | null {
  if (!notificationType.endsWith("InventoryItemUpdated")) return null;

  const auditId = Number(data.audit_log_id);
  return Number.isSafeInteger(auditId) && auditId > 0 ? auditId : null;
}
