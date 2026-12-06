interface ProductionSourceReference {
  source_table?: unknown;
  id?: unknown;
}

interface PayrollProductionReferenceRow {
  production_sources?: unknown;
  production_record_id?: unknown;
  production_box_record_id?: unknown;
}

function isProductionSourceReference(value: unknown): value is ProductionSourceReference {
  return typeof value === "object" && value !== null;
}

function formatSourceReference(source: ProductionSourceReference): string {
  const sourceId = String(source.id ?? "").trim();
  if (!sourceId) {
    return "";
  }

  if (source.source_table === "production_records") {
    return `Production Record #${sourceId}`;
  }

  if (source.source_table === "production_box_records") {
    return `Production Box Record #${sourceId}`;
  }

  return typeof source.source_table === "string" && source.source_table
    ? `${source.source_table} #${sourceId}`
    : sourceId;
}

export function mapProductionRecordReference(row: PayrollProductionReferenceRow): string {
  const sources = Array.isArray(row.production_sources)
    ? row.production_sources.filter(isProductionSourceReference)
    : [];

  if (sources.length > 0) {
    return sources.map(formatSourceReference).filter(Boolean).join(", ") || "N/A";
  }

  if (row.production_record_id != null && String(row.production_record_id).trim()) {
    return `Production Record #${row.production_record_id}`;
  }

  if (row.production_box_record_id != null && String(row.production_box_record_id).trim()) {
    return `Production Box Record #${row.production_box_record_id}`;
  }

  return "N/A";
}
