/**
 * SYS-platform-beta/email-pack: outgoing mail (mmud/docs/ideas/email-pack.md §5). Host plumbing, not game content (ADR-0021).
 * `nodemailer` talks to the sysop's SMTP server; `SMTP_HOST=file:<dir>` writes each message as JSON instead (dev and live
 * passes). The credentials come from the environment only; nothing here is ever shown in the console.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createTransport } from "nodemailer";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** Extra headers, e.g. `List-Unsubscribe` on a notice. */
  headers?: Record<string, string>;
}

export interface Mailer {
  /** SMTP host and sender are set. A mailer that is not configured refuses to send. */
  readonly configured: boolean;
  /** The From address, or null when not configured. */
  readonly from: string | null;
  /** Where verify / reset / unsubscribe links point (no trailing slash), or null. */
  readonly linkBase: string | null;
  /** The host shown in the console's status, or null. Never the user or the password. */
  readonly host: string | null;
  /** The game's name in mails: MAIL_FROM's display name, else the link base's host (s299). Absent = "the game". */
  readonly name?: string;
  /** The settings still missing, in env-file words, when not configured (s299: errors name each one). */
  readonly missing?: string[];
  send(m: MailMessage): Promise<void>;
}

/** `"Dark Realms <noreply@x>"` -> "Dark Realms"; else the link base's host name; else "the game". */
export function mailerName(from: string, linkBase: string): string {
  const m = /^\s*"?([^"<]*?)"?\s*</.exec(from);
  if (m && m[1].trim()) return m[1].trim();
  try { if (linkBase) return new URL(linkBase).hostname; } catch { /* fall through */ }
  return "the game";
}

/** Each setting a working mailer needs and lacks (the key; `notConfiguredText` names it as the console's Settings tab does). */
export function missingMailSettings(env: NodeJS.ProcessEnv): string[] {
  const out: string[] = [];
  if (!(env.SMTP_HOST ?? "").trim()) out.push("SMTP_HOST");
  if (!(env.MAIL_FROM ?? "").trim()) out.push("MAIL_FROM");
  if (!(env.MAIL_LINK_BASE || env.CLIENT_ORIGIN || "").trim() && !(env.SMTP_HOST ?? "").trim().startsWith("file:")) {
    out.push("MAIL_LINK_BASE");
  }
  return out;
}

/** Where each mail setting is filled in: the console's Settings tab (SYS-platform-beta/console-settings). */
const MAIL_SETTING_WORDS: Record<string, string> = { SMTP_HOST: "SMTP Host", MAIL_FROM: "From Address", MAIL_LINK_BASE: "Email Link Domain" };

/** "mail is not set up: fill in SMTP Host and From Address in the console (Server › Settings › Mail Server), then save and restart". */
export const notConfiguredText = (missing: readonly string[]): string => {
  const words = missing.map((k) => MAIL_SETTING_WORDS[k] ?? k);
  return `mail is not set up: fill in ${words.length ? words.join(words.length === 2 ? " and " : ", ") : "the Mail Server card"} in the console (Server › Settings › Mail Server), then save and restart`;
};

/**
 * SYS-platform-beta/console-mail-labels (owner s405): implicit TLS (encrypted from the first byte) on port 465, STARTTLS on
 * any other. The console no longer asks; an SMTP_SECURE already in engine.env ("1" or "0") still overrides the port.
 */
export function smtpSecure(env: Record<string, string | undefined>, port: number): boolean {
  const set = (env.SMTP_SECURE ?? "").trim();
  return set === "1" ? true : set === "0" ? false : port === 465;
}

/** Read the SMTP_* / MAIL_* variables (engine.env, written by the console's Settings tab). Returns a mailer whose `configured` is false when the basics are missing. */
export function mailerFromEnv(env: NodeJS.ProcessEnv): Mailer {
  const host = (env.SMTP_HOST ?? "").trim();
  const from = (env.MAIL_FROM ?? "").trim();
  const linkBase = (env.MAIL_LINK_BASE || env.CLIENT_ORIGIN || "").trim().replace(/\/+$/, "");
  const missing = missingMailSettings(env);
  if (!host || !from) {
    return { configured: false, from: null, linkBase: linkBase || null, host: null, missing,
      send: () => Promise.reject(new Error(notConfiguredText(missing))) };
  }
  if (host.startsWith("file:")) return fileMailer(resolve(host.slice(5)), from, linkBase || "http://localhost:3500");
  const port = Number(env.SMTP_PORT) || 587;
  const transport = createTransport({
    host, port,
    secure: smtpSecure(env, port),
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS ?? "" } : undefined,
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
  });
  return {
    configured: linkBase !== "", from, linkBase: linkBase || null, host: `${host}:${port}`, missing,
    name: mailerName(from, linkBase),
    send: async (m) => { await transport.sendMail({ from, to: m.to, subject: m.subject, text: m.text, html: m.html, headers: m.headers }); },
  };
}

/** `SMTP_HOST=file:<dir>`: one JSON file per message, named by arrival order. */
export function fileMailer(dir: string, from: string, linkBase: string): Mailer {
  let n = 0;
  return {
    configured: true, from, linkBase, host: `file:${dir}`, missing: [], name: mailerName(from, linkBase),
    send: async (m) => {
      mkdirSync(dir, { recursive: true });
      const name = `${process.hrtime.bigint().toString()}-${String(++n).padStart(4, "0")}.json`;
      writeFileSync(resolve(dir, name), JSON.stringify({ from, ...m }, null, 2));
    },
  };
}
