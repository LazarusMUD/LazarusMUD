/**
 * Debug tooling (Stream Tap) is visible only in dev builds or with `?debug=1`
 * (client-ui-spec §2). `?debug=1` stays live in production so testers can attach
 * their own stream output to bug reports.
 */
export function debugEnabled(isDevBuild: boolean, search: string): boolean {
  return isDevBuild || new URLSearchParams(search).get("debug") === "1";
}

export function isDebugEnabled(): boolean {
  return debugEnabled(import.meta.env.DEV, window.location.search);
}
