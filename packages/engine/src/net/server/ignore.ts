/**
 * The host side of commands/chatRules.ts: an account's ignore list and mute, loaded when a character enters the game and refreshed in
 * place when the player or the sysop changes them. SYS-platform-beta/chat-ignore-player, SYS-platform-beta/chat-mute-account.
 */
import type { ClientMessage } from "@lazarus/protocol/messages";
import type { PlayerChatRules } from "../../commands/chatRules.js";
import type { PlayerDatabase } from "../../data/database.js";
import { givenName } from "../../player/names.js";
import type { Session } from "../session.js";

// cap: input most names on one ignore list
export const IGNORE_MAX = 200;

export function loadChatRules(db: PlayerDatabase, account: number): PlayerChatRules {
  return { account, ignored: db.chatRules.ignoredAccounts(account), mute: db.chatRules.mute(account) };
}

/** Every character of the account in the game gets the stored rules, at once. */
export function refreshChatRules(db: PlayerDatabase, account: number, live: Iterable<Session>): void {
  const rules = loadChatRules(db, account);
  for (const s of live) if (s.player) s.player.chatRules = rules;
}

interface IgnoreHost {
  playerDb: PlayerDatabase | null | undefined;
  playerSessions: Map<number, Session>;
  sessionsOfAccount(accountId: number): Session[];
}

export function handleIgnore(host: IgnoreHost, session: Session, msg: Extract<ClientMessage, { type: "ignore" }>): void {
  const db = host.playerDb;
  const account = session.accountId;
  if (!db || account === null || account === undefined || !session.player) return;
  const given = givenName({ name: (msg.name ?? "").trim() });
  const error = msg.action === "add" ? add(host, db, account, given) : undefined;
  if (msg.action === "remove") db.chatRules.removeIgnore(account, given);
  if (msg.action !== "list") refreshChatRules(db, account, host.sessionsOfAccount(account));
  session.send({ type: "ignoreList", names: db.chatRules.ignoredNames(account), ...(error ? { error } : {}) });
}

/** Adds the name, or says why not. */
function add(host: IgnoreHost, db: PlayerDatabase, account: number, given: string): string | undefined {
  if (!given) return "Type a player's name.";
  // The character in the game first: a new one may not be saved yet.
  const live = [...host.playerSessions.values()].find((s) => s.player && givenName(s.player).toLowerCase() === given.toLowerCase());
  const found = live?.player && live.accountId ? { accountId: live.accountId, name: live.player.name } : db.chatRules.accountOfCharacter(given);
  if (!found) return `No player is named ${given}.`;
  if (found.accountId === account) return "You can't ignore yourself.";
  if (db.chatRules.ignoredNames(account).length >= IGNORE_MAX) return `Your ignore list is full (${IGNORE_MAX} names). Remove one first.`;
  db.chatRules.addIgnore(account, found.accountId, givenName({ name: found.name }));
  return undefined;
}
