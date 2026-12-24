/**
 * Audit gap 8 (SYS-platform-beta/ban-and-revoke-messaging): the server marks a refusal whose stored sign-in no longer
 * works with `expired: true` and words it by cause ("The sysop reset this account's password…", a ban text). The short
 * sockets note each such text here, so the page that gets it back as a plain error string still knows to return to
 * the sign-in form.
 */
export const SESSION_EXPIRED_TEXT = "Session expired. Please sign in again.";

const expiredTexts = new Set<string>([SESSION_EXPIRED_TEXT]);

/** Called on every `error` frame of a short socket. */
export function noteErrorFrame(msg: { readonly [key: string]: unknown }): void {
  if (msg.expired === true && typeof msg.text === "string") expiredTexts.add(msg.text);
}

/** The error means "sign in again" (the plain expiry, or a reason the server flagged as one). */
export function isExpiredText(text: string | null | undefined): boolean {
  return typeof text === "string" && expiredTexts.has(text);
}
