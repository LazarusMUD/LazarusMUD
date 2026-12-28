/** The game's port when PORT is unset or not a number (the one every deploy file and client names). */
export const DEFAULT_PORT = 3400;

/** PORT as the engine listens on it: 0 = any free port (the start line names it), unset, blank or not a number = 3400. */
export function listenPort(value: string | undefined): number {
  const n = value?.trim() ? Number(value) : NaN;
  return Number.isNaN(n) ? DEFAULT_PORT : n;
}
