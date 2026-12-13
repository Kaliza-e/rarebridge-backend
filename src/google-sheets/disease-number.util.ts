/**
 * Dynamic Disease No. indexing utilities.
 *
 * Ensures newly added diseases always continue sequentially from the highest
 * existing numeric Disease No. without resetting to 1 or creating duplicates,
 * while preserving all existing identifiers (numeric or legacy non-numeric).
 */

export interface DiseaseNumberAllocator {
  /** Highest positive integer Disease No. found in existing records (0 if none). */
  readonly highestExisting: number;
  /** Allocates and returns the next available sequential Disease No. as a string. */
  next(): string;
  /** Checks whether a Disease No. is already in use. */
  has(value: unknown): boolean;
  /** Registers an existing or newly assigned Disease No. to prevent duplicates. */
  register(value: unknown): void;
}

/**
 * Extracts a positive integer index from a Disease No. value.
 *
 * Accepts pure positive integers with optional whitespace, leading "#", or
 * trailing "." (e.g., "1", " 17 ", "#5", "12.").
 * Returns null for empty values or non-numeric legacy IDs (e.g., "RB1A2B3C4D").
 */
export function extractNumericDiseaseIndex(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value !== 'string') {
    return null;
  }
  const match = value.match(/^\s*#?(\d+)\.?\s*$/);
  if (!match) {
    return null;
  }
  const parsed = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Creates a dynamic sequential Disease No. allocator initialized from existing
 * records. Every call to `next()` returns a unique integer strictly greater
 * than the highest existing numeric Disease No.
 */
export function createDiseaseNumberAllocator(
  existingValues: Iterable<unknown>,
): DiseaseNumberAllocator {
  let highest = 0;
  const used = new Set<string>();

  const register = (value: unknown): void => {
    if (value === undefined || value === null) return;
    const raw = String(value).trim();
    if (!raw) return;

    used.add(raw.toLowerCase());

    const numeric = extractNumericDiseaseIndex(raw);
    if (numeric !== null) {
      used.add(String(numeric));
      if (numeric > highest) {
        highest = numeric;
      }
    }
  };

  for (const value of existingValues) {
    register(value);
  }

  return {
    get highestExisting(): number {
      return highest;
    },
    has(value: unknown): boolean {
      if (value === undefined || value === null) return false;
      const raw = String(value).trim();
      if (!raw) return false;
      if (used.has(raw.toLowerCase())) return true;
      const numeric = extractNumericDiseaseIndex(raw);
      return numeric !== null && used.has(String(numeric));
    },
    register,
    next(): string {
      let candidate = highest + 1;
      while (used.has(String(candidate))) {
        candidate++;
      }
      highest = candidate;
      const assigned = String(candidate);
      used.add(assigned);
      return assigned;
    },
  };
}
