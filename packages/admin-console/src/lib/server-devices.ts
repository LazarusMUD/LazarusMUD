// Server > Devices & alerts: words for the Phones card (ported from the old console.js phone* code).
import { fmtTime, plural } from "./format";

export const phoneWhen = (t?: string | null): string => fmtTime(t);

export function phoneTestText(r: { sent?: number; failed?: number; gone?: number }): string {
  const sent = r.sent ?? 0, failed = r.failed ?? 0, gone = r.gone ?? 0;
  if (!sent && !failed) return "There is no device to send to yet.";
  return `Test alert sent to ${plural(sent, "device")}.${failed ? ` ${plural(failed, "device")} did not get it.` : ""}${gone ? ` ${plural(gone, "device")} no longer answered and ${gone === 1 ? "was" : "were"} removed.` : ""}`;
}

/** A pairing code as "123 456". */
export const pairCode = (c: string): string => c.replace(/^(\d{3})(\d{3})$/, "$1 $2");

/** A web-push public key (base64url) as the bytes subscribe() wants. */
export function b64ToBytes(b64: string): Uint8Array {
  const raw = atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** What the "This Device" section says (and whether it offers the button) for this browser. */
export function deviceHint(env: { ios: boolean; standalone: boolean; canPush: boolean }): { hint: string; canEnable: boolean } {
  if (env.ios && !env.standalone) return { hint: "On an iPhone or iPad, first add this page to your Home Screen with Share › Add to Home Screen, then open it from there.", canEnable: false };
  if (!env.canPush) return { hint: "This browser cannot get alerts, so open the console on your phone at the URL above.", canEnable: false };
  return { hint: "", canEnable: true };
}
