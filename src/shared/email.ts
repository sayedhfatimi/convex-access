/** Canonical form used for invitation matching: trimmed and lowercased. */
export function normalizeEmail(s: string): string {
  return s.trim().toLowerCase();
}
