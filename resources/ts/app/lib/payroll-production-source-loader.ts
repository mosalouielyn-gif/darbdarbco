export interface PayrollProductionSourceCursor {
  source_table: "production_records" | "production_box_records";
  id: number;
}

interface PayrollProductionSourcePage<T> {
  data: T[];
  has_more: boolean;
  next_cursor: PayrollProductionSourceCursor | null;
}

export async function fetchAllPayrollProductionSources<T>(
  beneficiaryId: number,
  payrollPeriod: string,
  fetchPage: (url: string, signal?: AbortSignal) => Promise<Response>,
  signal?: AbortSignal,
  currentPayrollSlipId?: number,
): Promise<T[]> {
  const sources: T[] = [];
  const visitedCursors = new Set<string>();
  let cursor: PayrollProductionSourceCursor | null = null;

  while (true) {
    const query = new URLSearchParams({
      beneficiary_id: String(beneficiaryId),
      payroll_period: payrollPeriod,
      per_page: "100",
      _: String(Date.now()),
    });

    if (currentPayrollSlipId !== undefined) {
      query.set("current_payroll_slip_id", String(currentPayrollSlipId));
    }

    if (cursor) {
      query.set("after_source_table", cursor.source_table);
      query.set("after_id", String(cursor.id));
    }

    const response = await fetchPage(`/api/payroll-production-sources?${query.toString()}`, signal);
    const page = await response.json().catch(() => ({})) as Partial<PayrollProductionSourcePage<T>> & { message?: string };

    if (!response.ok) {
      throw new Error(page.message || "Unable to load production records for payroll.");
    }

    if (!Array.isArray(page.data) || typeof page.has_more !== "boolean") {
      throw new Error("The production records response was incomplete.");
    }

    sources.push(...page.data);
    if (!page.has_more) {
      return sources;
    }

    const nextCursor = page.next_cursor;
    if (!nextCursor
      || !["production_records", "production_box_records"].includes(nextCursor.source_table)
      || !Number.isInteger(nextCursor.id)
      || nextCursor.id < 1) {
      throw new Error("The production records response could not continue loading.");
    }

    const cursorKey = `${nextCursor.source_table}:${nextCursor.id}`;
    if (visitedCursors.has(cursorKey)) {
      throw new Error("The production records response repeated a page cursor.");
    }

    visitedCursors.add(cursorKey);
    cursor = nextCursor;
  }
}
