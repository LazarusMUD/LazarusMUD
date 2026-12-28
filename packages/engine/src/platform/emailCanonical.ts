/**
 * SYS-platform-beta/email-alias-uniqueness: the form two addresses are compared in for the one-account-per-address rule.
 * Lower-case; the `+tag` of the local part dropped for every domain; for gmail.com and googlemail.com the dots of the local
 * part dropped too and googlemail.com read as gmail.com. Only for comparing: mail still goes to the address as typed and
 * the stored address is never rewritten. Input is expected to be `normalizeEmail` output (one `@`); anything else is
 * returned lower-cased and otherwise untouched.
 */
export function canonicalEmail(email: string): string {
  const e = email.trim().toLowerCase();
  const at = e.lastIndexOf("@");
  if (at < 1) return e;
  let local = e.slice(0, at);
  let domain = e.slice(at + 1);
  const plus = local.indexOf("+");
  if (plus > 0) local = local.slice(0, plus);
  if (domain === "googlemail.com") domain = "gmail.com";
  if (domain === "gmail.com") local = local.replace(/\./g, "");
  return `${local}@${domain}`;
}
