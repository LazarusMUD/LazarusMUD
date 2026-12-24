import type { ManualSection } from "./types.js";

/**
 * Section 10 of the client manual (SYS-platform-beta/client-manual). Every claim, and the code that does it:
 * - Account button, the card order (Account, Email, Change password, Signed-in devices, Recovery code, Download my data,
 *   Delete account), the Back to characters button: pages/LobbyScreen.tsx tabs, components/AccountPanel.tsx.
 * - The Account card (name, Created, Last sign-in, Character slots, characters with level and played time): AccountPanel.tsx.
 * - Email card appears only when the server offers email (`info.email` is null otherwise, AccountPanel.tsx); Add/Change
 *   email address, Confirm this address, Remove email address (hidden when `info.email.required`), "Email me server
 *   notices" (needs a confirmed address), the unconfirmed warning text: AccountPanel.tsx. Password asked to save or remove.
 *   A new or changed address waits for a 6-digit code (Send a new code, Cancel; the old address stays meanwhile):
 *   components/EmailChangeCode.tsx, components/CodeInput.tsx. The first-time prompt "Add an email address..." with Not Now:
 *   components/EmailPrompt.tsx (Optional mode; never blocks play).
 *   The sign-up code step ("We sent a 6-digit code to ...", Send a new code, Wrong address?, Sign up without email) and the
 *   sign-in code step of an account whose address is not confirmed (Change address): components/CodeStepCard.tsx,
 *   pages/LoginPage.tsx.
 * - Change password needs your present password and a repeat: AccountPanel.tsx `changePassword`, accountFormat.ts
 *   `passwordProblem`; the length hint is in the form; the server checks it again: engine net/accountSettings.ts
 *   `newPasswordProblem`.
 * - Sysop password reset notice (a choose-a-new-one prompt shown before play): LobbyScreen.tsx (`mustChangePassword`).
 * - Forgot password? link and its two routes (Reset with a recovery code / Email me a reset link, the second only when the
 *   server offers email): pages/LoginPage.tsx `ForgotPassword`. A fresh code is shown after a recovery-code reset.
 * - Recovery code: shown once, "I have written it down": components/RecoveryCodeNotice.tsx; Get a new recovery code asks for
 *   the password, the old code stops working: AccountPanel.tsx "Recovery code" card, engine `newRecoveryCode` ack text.
 * - A password change or reset hangs up a character in the game on a signed-out device (engine `hangUpRevoked`,
 *   SYS-platform-beta/auth-live-sessions-on-revoke).
 * - Download my data: password, one file named lazarusmud-<account>-<date>.json: AccountPanel.tsx `downloadData`. The file
 *   opens with a short note (field names are the server's own, times in UTC, secrets left out): engine database.ts `EXPORT_ABOUT`.
 * - Delete account: password plus typing the account name; scheduled DELETE_GRACE_MS (7 days, a fixed engine constant,
 *   net/accountSettings.ts); Cancel deletion on the character list; sign-in tokens end; entering a character is refused
 *   while waiting; must leave the game first: AccountPanel.tsx "Delete Account", LobbyScreen.tsx `deletingAt`,
 *   engine net/server.ts `deleteAccount`, `cancelDelete`, and the "can't enter" refusal text.
 * - Privacy: Privacy notice link in the Download my data card and the character list footer; the tick and Accept and
 *   continue card (a page older than the server's build asks for a reload first): components/PrivacyCard.tsx; the notice itself reads the server's own settings: pages/PrivacyPage.tsx; the sign-up tick and the sign-in page link:
 *   pages/LoginPage.tsx (`PrivacyTick`, `<Link to="/privacy">`).
 */
export const ACCOUNT: ManualSection = {
  id: "account",
  title: "Your Account",
  summary: "Email, password, recovery code, your data, deleting the account, and privacy.",
  blocks: () => [
    { kind: "p", text: "Open Account on the character list (on a phone, it's in the Menu). Press Back to Characters to leave it." },
    { kind: "h", text: "Email" },
    { kind: "p", text: "If there is no Email card, this server doesn't use email." },
    { kind: "p", text: "Press Add Email Address… or Change Email Address…, enter the address and your password, and press Send Code. The server sends a 6-digit code to the new address. Type it in the box before its time runs out. Your current address stays in use until you do." },
    { kind: "p", text: "Press Resend Code if the mail doesn't come, or Cancel to drop the change." },
    { kind: "p", text: "Until you confirm an address, you can't reset your password by mail or get server notices." },
    { kind: "p", text: "If this server requires email, sign-up sends a code, and the account exists once you type it. An older account without a confirmed address asks for the code at its next sign-in." },
    { kind: "p", text: "Tick Email Me Server Notices to get the sysop's notices by mail. The box works once your address is confirmed." },
    { kind: "p", text: "To stop all mail, press Remove Email Address…, enter your password, and press Remove Email Address. If the sysop requires email, the button isn't there." },
    { kind: "p", text: "If your account has no address, the character list may ask you to add one. Press Not Now to hide the prompt until you sign in again or reload the page. An address that isn't confirmed yet gets a reminder instead." },
    { kind: "h", text: "Password" },
    { kind: "p", text: "On the Change Password card, enter your current password, then the new one twice, and press Change Password." },
    { kind: "p", text: "Changing it signs out every other device, and a character in the game on one of them is disconnected." },
    { kind: "p", text: "If the sysop resets your password, the character list tells you to choose a new one before you play." },
    { kind: "h", text: "If You Forget Your Password" },
    { kind: "p", text: "On the sign-in page, press Forgot Password?. To reset with a recovery code, enter your account name, the code, and a new password. The client then shows your new recovery code." },
    { kind: "p", text: "If this server uses email, you can press Reset by Email instead, enter your address, and press Send Reset Link. This route keeps your recovery code." },
    { kind: "p", text: "Either reset signs out every device." },
    { kind: "h", text: "Recovery Code" },
    { kind: "p", text: "A recovery code lets you set a new password. The client shows it once: write it down, then press I Have Written It Down." },
    { kind: "p", text: "To get another, press Replace Recovery Code… on the Recovery Code card and enter your password. The new code replaces the old one." },
    { kind: "h", text: "Download My Data" },
    { kind: "p", text: "On the Download My Data card, enter your password and press Download My Data. You get one file of your account data, such as your characters, settings, sign-ins, and requests. Secrets such as your password and recovery code stay out." },
    { kind: "h", text: "Delete Account" },
    { kind: "p", text: "Leave the game first. On the Delete Account card, press Delete Account…, enter your password, type your account name, and press Delete My Account." },
    { kind: "p", text: "You are signed out, and the server erases the account and its characters for good 7 days later. Until then you can't enter a character. To keep the account, sign in and press Cancel Deletion on the character list." },
    { kind: "h", text: "Privacy" },
    { kind: "p", text: "The Privacy Notice says what this server keeps and who handles it. Find it at the bottom of the character list and the sign-in page, and on the Download My Data card." },
    { kind: "p", text: "If the notice changes, the character list asks you to tick that you've read it, then press Accept and Continue. If the game was updated since you opened the page, the card asks you to reload the page first." },
    { kind: "see", id: "settings-and-devices", text: "Settings and Devices" },
  ],
};
