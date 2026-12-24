// The request webhook card's state line (ported from the old console.js loadWebhook).

export interface WebhookLast { id?: number; ok?: boolean; test?: boolean; at: string; detail?: string }

/** The saved URL as its site and last 4 characters, never the secret path. */
export function maskUrl(url: string): string {
  try { const u = new URL(url); return `${u.origin}/…${url.slice(-4)}`; } catch { return `…${String(url).slice(-4)}`; }
}

export function webhookState(r: { url?: string | null; last?: WebhookLast | null }, when: (iso: string) => string): { text: string; result?: string; failed?: boolean } {
  if (!r || !r.url) return { text: "Not set, so no posts go out until you paste a webhook URL and press Save Webhook." };
  const last = r.last;
  const what = last && last.test ? "Last post (your test post)" : last ? `Last post (for request #${last.id})` : "";
  const result = !last ? "Nothing posted yet."
    : last.ok ? `${what} worked, ${when(last.at)}.`
      : last.test ? `${what} failed, ${when(last.at)}. Reason: ${last.detail || "no answer"}. Check the URL.`
        : `${what} failed, ${when(last.at)}. Reason: ${last.detail || "no answer"}. The request is safe under Players › Reports. Check the URL.`;
  return { text: `Set: ${maskUrl(r.url)}. `, result, failed: !!last && !last.ok };
}
