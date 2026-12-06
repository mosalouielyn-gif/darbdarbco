export function formatProductionBoxRecordReference(recordNo: string | null, id: number): string {
  const savedReference = recordNo?.trim();

  return savedReference || `Production Box Record #${id}`;
}

export function matchesProductionBoxRecordSearch(
  record: { beneficiary: string; date: string; id: number; recordNo: string | null },
  search: string,
): boolean {
  const query = search.trim().toLowerCase();

  if (!query) {
    return true;
  }

  return [record.recordNo ?? "", record.beneficiary, record.date, String(record.id)]
    .some((value) => value.toLowerCase().includes(query));
}
