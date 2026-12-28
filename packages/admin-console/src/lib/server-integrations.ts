// Server › Settings › Integrations: the state line on the GitHub and Uptime check cards, read from the saved settings, so
// every card on the page says what is true now (s421 cold read: only the webhook card had one).
import type { SettingField } from "./server-settings";

const byKey = (fields: SettingField[], key: string) => fields.find((f) => f.key === key);
const isSet = (f: SettingField | undefined) => !!f && (f.secret ? !!f.set : !!f.value);

export function githubState(fields: SettingField[]): string {
  const repo = byKey(fields, "GITHUB_REPO");
  const token = isSet(byKey(fields, "GITHUB_TOKEN"));
  // the title chip says Set / Incomplete / Not set (console-help-four-parts), so this line gives only the detail
  if (isSet(repo) && token) return `Bug reports and alerts go to ${repo!.value}.`;
  if (isSet(repo)) return "The GitHub token is missing: fill in Fine-Grained Token on this card.";
  if (token) return "The repository is missing.";
  return "Bug reports stay in the console.";
}

/** The GitHub card's title chip (board 1): Set, Incomplete (one of the two missing) or Not set. */
export function githubChip(fields: SettingField[]): { tone?: "ok" | "warn"; text: string } {
  const repo = isSet(byKey(fields, "GITHUB_REPO"));
  const token = isSet(byKey(fields, "GITHUB_TOKEN"));
  if (repo && token) return { tone: "ok", text: "Set" };
  return repo || token ? { tone: "warn", text: "Incomplete" } : { text: "Not set" };
}

export function uptimeChip(fields: SettingField[]): { tone?: "ok"; text: string } {
  return isSet(byKey(fields, "HEALTHCHECK_PING_URL")) ? { tone: "ok", text: "Set" } : { text: "Not set" };
}

export function uptimeState(fields: SettingField[]): string {
  return isSet(byKey(fields, "HEALTHCHECK_PING_URL"))
    ? "The watchdog pings healthchecks.io once a minute."
    : "Nobody is told if the whole computer goes down.";
}
