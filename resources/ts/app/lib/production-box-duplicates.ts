export interface ProductionDuplicateCandidate {
  id: number;
  date: string;
  beneficiaryId: number | null;
}

export function findPossibleProductionDuplicates<T extends ProductionDuplicateCandidate>(
  records: T[],
  beneficiaryId: number | null,
  productionDate: string,
): T[] {
  if (beneficiaryId === null || productionDate === "") {
    return [];
  }

  const dateKey = productionDate.slice(0, 10);

  return records.filter((record) => (
    record.beneficiaryId === beneficiaryId
    && record.date.slice(0, 10) === dateKey
  ));
}
