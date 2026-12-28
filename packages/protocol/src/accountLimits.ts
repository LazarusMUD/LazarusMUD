/** The longest request text and contact handle the server takes (account-settings.md section 7); the engine enforces, the client's inputs cap. */
export const REQUEST_TEXT_MAX = 2000; // cap: input request text length
export const REQUEST_CONTACT_MAX = 100; // cap: input contact handle length
/** The longest password the server takes. */
export const PASSWORD_MAX = 128; // cap: abuse common-practice longest password
