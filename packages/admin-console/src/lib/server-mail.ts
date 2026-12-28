// Server › Settings › Email: the mail status card's words (ported from the old console.js paintMail).
import { arrOf, isBool, isNum, isStr, lit, opt, optNul, shape, type Guard } from "./reply";
import { plural } from "./format";

export type MailMode = "off" | "optional" | "required";
/** engine platform/emailPack.ts MailStatus (`mail`; sysop, host and from are null when not set). */
export interface MailStatus {
  modeSetting?: MailMode;
  packSetting?: boolean;
  sysop?: string | null;
  counts?: { withAddress: number; verified: number; optedIn: number };
  missing?: string[];
  smtpConfigured?: boolean;
  host?: string | null;
  from?: string | null;
  name?: string;
  pack?: boolean;
  contact?: boolean;
  onePerAddress?: boolean;
  onePerAddressSetting?: boolean;
  shared?: { email: string; accounts: string[] }[];
}
export const isMailStatus: Guard<MailStatus> = shape({
  modeSetting: opt(lit("off", "optional", "required")), packSetting: opt(isBool), sysop: optNul(isStr),
  counts: opt(shape({ withAddress: isNum, verified: isNum, optedIn: isNum })), missing: opt(arrOf(isStr)), smtpConfigured: opt(isBool),
  host: optNul(isStr), from: optNul(isStr), name: opt(isStr), pack: opt(isBool), contact: opt(isBool), onePerAddress: opt(isBool), onePerAddressSetting: opt(isBool),
  shared: opt(arrOf(shape({ email: isStr, accounts: arrOf(isStr) }))),
});

export const MAIL_MODE_NAME: Record<MailMode, string> = { off: "Off", optional: "Optional", required: "Required" };
export const MAIL_MODE_MEANS: Record<MailMode, string> = {
  off: "Off: the game never asks players for an address.",
  optional: "Optional: players may add an address when they sign up or later.",
  required: "Required: players must give an address to sign up, and they can change it but not remove it.",
};
const MISSING_WORDS: Record<string, string> = {
  SMTP_HOST: "SMTP Host",
  MAIL_FROM: "From Address",
  MAIL_LINK_BASE: "Email Link Domain (or Game Domain, on the Domain & Tunnel card)",
};

export const modeOf = (st: MailStatus): MailMode => st.modeSetting || (st.packSetting ? "optional" : "off");

/** "Still missing: ..." in the words the guide uses, or null. */
export const missingLine = (st: MailStatus): string | null =>
  st.missing?.length ? `Still missing: ${st.missing.map((k) => MISSING_WORDS[k] ?? k).join(", ")}.` : null;

export function stateLine(st: MailStatus): string {
  const mode = modeOf(st);
  const c = st.counts || { withAddress: 0, verified: 0, optedIn: 0 };
  const setup = st.smtpConfigured
    ? `Set up. Mail goes through ${st.host || "your SMTP host"}${st.from ? `, from ${st.from}` : ""}${st.name ? `, as "${st.name}"` : ""}. `
    : "Not set up. Fill in the Mail Server card above, save, and restart. ";
  const pack = st.pack ? "" : mode !== "off" ? `Email is set to ${MAIL_MODE_NAME[mode]}, but the SMTP settings are missing. ` : "";
  return `${setup}${pack}${plural(c.withAddress, "account")} ${c.withAddress === 1 ? "has" : "have"} an email address. ${c.verified} of them confirmed it, and ${c.optedIn} ${c.optedIn === 1 ? "wants" : "want"} server notices.`;
}

/** Email is asked of players (Optional or Required) but the SMTP settings are missing: the state line shows as an error. */
export const mailBad = (st: MailStatus): boolean => !st.pack && modeOf(st) !== "off";

export const contactLine = (st: MailStatus): string => !st.smtpConfigured ? "Off. Set up the Mail Server card first."
  : st.contact ? `On. Each new player request is mailed to ${st.sysop}.` : "Off. Type your address and press Save to turn it on.";

export const oneLine = (st: MailStatus): string => !st.pack ? "Off. Set up the Mail Server card first." : st.onePerAddress
  ? "On. A confirmed address can be on one account only." : "Off. Several accounts can share one address.";
