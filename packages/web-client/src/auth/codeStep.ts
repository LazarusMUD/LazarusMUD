/**
 * The email-code step a page reload keeps (SYS-platform-beta/email-code-signup): the ticket the server gave, the address the
 * code went to and what the step is for. The ticket is not a secret that signs anyone in (a right code is still needed), and
 * the password is never stored. Every access is guarded: storage can be missing or blocked, and the step is then lost on reload.
 */
export const CODE_STEP_KEY = "codeStep";

export type CodePurpose = "signup" | "signin";

export interface CodeStepData {
  purpose: CodePurpose;
  ticket: string;
  /** The address the code went to; null = the account has none yet (sign-in only: ask for one). */
  email: string | null;
  expiresAt: number | null;
  /** The account name the step is for (shown, and used to sign in once the code is right). */
  name: string;
}

export function saveCodeStep(step: CodeStepData): void {
  try {
    sessionStorage.setItem(CODE_STEP_KEY, JSON.stringify(step));
  } catch {
    /* blocked or full: a reload loses the step */
  }
}

export function loadCodeStep(): CodeStepData | null {
  try {
    const raw = sessionStorage.getItem(CODE_STEP_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<CodeStepData> | null;
    if (v && (v.purpose === "signup" || v.purpose === "signin") && typeof v.ticket === "string" && v.ticket && typeof v.name === "string"
      && (v.email === null || typeof v.email === "string")) {
      return { purpose: v.purpose, ticket: v.ticket, email: v.email, expiresAt: typeof v.expiresAt === "number" ? v.expiresAt : null, name: v.name };
    }
    sessionStorage.removeItem(CODE_STEP_KEY);
  } catch {
    /* unreadable: no step */
  }
  return null;
}

export function clearCodeStep(): void {
  try {
    sessionStorage.removeItem(CODE_STEP_KEY);
  } catch {
    /* nothing stored that we could reach */
  }
}
