export const MAX_NAME_LENGTH = 255;

export interface NamedEntity {
  id: string;
  name: string;
}

export function sortByNameAlphabetically<T extends NamedEntity>(
  items: T[],
): T[] {
  return [...items].sort((a, b) => {
    const aName = a.name.toLowerCase();
    const bName = b.name.toLowerCase();
    if (aName < bName) return -1;
    if (aName > bName) return 1;
    return a.id.localeCompare(b.id);
  });
}

export type NameValidationResult =
  { ok: true; value: string } | { ok: false; error: string };

export function validateName(
  rawName: string,
  label: string,
): NameValidationResult {
  const trimmed = rawName.trim();
  if (!trimmed) {
    return { ok: false, error: `${label} name is required.` };
  }
  if (trimmed.length > MAX_NAME_LENGTH) {
    return {
      ok: false,
      error: `${label} name must be at most ${MAX_NAME_LENGTH} characters.`,
    };
  }
  return { ok: true, value: trimmed };
}
