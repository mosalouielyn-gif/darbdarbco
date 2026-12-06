export interface StructuredPersonName {
  first_name?: unknown;
  middle_name?: unknown;
  last_name?: unknown;
  name?: unknown;
  full_name?: unknown;
}

function normalizedNamePart(value: unknown): string {
  return String(value ?? "").trim().replace(/\s+/g, " ");
}

const middleInitialPattern = /^\p{L}\p{M}*\.?$/u;

export function isSingleMiddleInitial(value: unknown): boolean {
  return middleInitialPattern.test(normalizedNamePart(value));
}

export function isValidMiddleInitial(value: unknown): boolean {
  const middleInitial = normalizedNamePart(value);
  return !middleInitial || middleInitialPattern.test(middleInitial);
}

export function normalizeMiddleInitial(value: unknown): string {
  const middleInitial = normalizedNamePart(value);

  if (!middleInitial || !middleInitialPattern.test(middleInitial)) {
    return middleInitial;
  }

  return `${middleInitial.replace(/\.$/u, "").toUpperCase()}.`;
}

export function composeCanonicalFullName(firstName: unknown, middleName: unknown, lastName: unknown): string {
  return [firstName, middleName, lastName]
    .map(normalizedNamePart)
    .filter(Boolean)
    .join(" ");
}

export function formatStructuredPersonName(person: StructuredPersonName): string {
  const firstName = normalizedNamePart(person.first_name);
  const savedMiddleName = String(person.middle_name ?? "");
  const middleName = normalizedNamePart(savedMiddleName);
  const lastName = normalizedNamePart(person.last_name);

  if (!firstName || !lastName) {
    return String(person.name ?? person.full_name ?? "");
  }

  const middleNameForDisplay = isSingleMiddleInitial(middleName)
    ? normalizeMiddleInitial(middleName)
    : savedMiddleName.trim();

  return `${lastName}, ${firstName}${middleNameForDisplay ? ` ${middleNameForDisplay}` : ""}`;
}
