/**
 * Whether any pattern grants `permission`. Patterns are an exact name,
 * `"prefix.*"` (any permission starting with `"prefix."`) or `"*"` (all).
 */
export function allows(
  patterns: readonly string[],
  permission: string,
): boolean {
  for (const pattern of patterns) {
    if (pattern === "*" || pattern === permission) return true;
    if (pattern.endsWith(".*") && permission.startsWith(pattern.slice(0, -1))) {
      return true;
    }
  }
  return false;
}
