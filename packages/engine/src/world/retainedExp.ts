import type { GameData } from "../types/templates.js";
import type { Player } from "../types/player.js";
import { retainedExp } from "../player/leveling.js";
import { PREF_DEFAULTS } from "../player/prefs.js";
import { hostOptions } from "../commands/prefs.js";
import { sysopOptions, effectiveEnablawf } from "../data/sysopOptions.js";
import { givenName } from "../player/names.js";
import { setXpPair, xpPair } from "../player/xpPair.js";

/** A (billions, remainder) experience pair, the DLL's 64-bit split (player +0x46b / +0x46f). */
export interface ExpPair {
  billions: number;
  remainder: number;
}

/**
 * The settings half of the record (`save_permanent_info`, and 183), as the engine models it: palette
 * +0x7b4, messages +0x70b, the +0x6ed settings word, the +0x7b7 flags word, the flood limits +0x6ec/+0x6ef/+0x6f0, statline
 * +0x5eb, talk speed +0x5ea, brief/verbose +0x5e7 and the custom statline text (ustate). Not carried because the engine has
 * no such field (no-finding: nothing reads them): the ustate day byte, +0x0d4, +0x7c2 / +0x7c4, and the
 * 0x7b7 stealth bits (rewritten by the stat calc for any stealth character). The gang bits carry: lieutenant
 * and the promotion notices here (SYS-gangs/delete-char-gang); house closed and sold deed with their rows (SYS-gangs/ganghouse-cleanup,
 * SYS-gangs/deed-shop-leader). The names and the five
 * appearance bytes are restored before the editor, which shows them as its starting values; the web wizard takes their
 * place (D-002), so its submit decides them (SYS-character-creation/wizard-permanent-defaults).
 */
export interface PermanentSettings {
  palette: number;
  messageLevel: number;
  maxPages: number;
  maxGossip: number;
  maxAuction: number;
  /** +0x6ed bits: follow 0x01, interrupt 0x02, receive 0x08, warn 0x10, telepath 0x20, evil gained 0x40, responses 0x100, action 0x200, keep 0x400, style 0x800. */
  followBlind: boolean;
  pvpInterrupt: boolean;
  refuseGifts: boolean;
  evilWarnings: boolean;
  telepathBlocked: boolean;
  evilGained: boolean;
  briefResponses: boolean;
  actionsOff: boolean;
  keepExp: boolean;
  technicalStyle: boolean;
  /** +0x7b7 bits: entrances 0x01, gossip 0x02, auction 0x04, gang 0x08, house items 0x1000. */
  entrancesBlocked: boolean;
  gossipOff: boolean;
  auctionOff: boolean;
  gangOnlineOnly: boolean;
  gangItemsGone: boolean;
  /**
   * +0x7b7 gang bits PF_LIEUTENANT 0x100 / PF_PROMOTED 0x200 / PF_DEMOTED 0x400: load_permanent_info restores the whole word
   * and both final deaths save the record BEFORE remove_from_gang clears the rank (
   * ), so a lieutenant's next character starts gangless with the rank (SYS-gangs/delete-char-gang). Absent on
   * records saved before 2026-11-03 (read as false).
   */
  gangLieutenant?: boolean;
  gangPromoted?: boolean;
  gangDemoted?: boolean;
  /** PF_SOLDDEED 0x4000, the same word (restored whole). */
  soldDeed?: boolean;
  /** PF_HOUSECLOSED 0x0800, the same word (restored whole). */
  houseClosed?: boolean;
  statlineMode: number;
  talkFast: boolean;
  brief: boolean;
  customStatline: string;
  /**
   * deathdate +0x7b5: the day of the account's last final death (set to today just before the final-death save
   * and given to the next character). Its one engine reader is `saveEvilPoints`. Nothing else writes the
   * character's copy, so the record's value IS the living character's: the engine keeps it only here. Absent = 0.
   */
  deathDate?: number;
  /**
   * The names (+0x1e / +0x29) and the three looks the editor offers (+0x6cd / +0x6ce / +0x6d0)
   * as the form's words. `update_user_with_permanent_info` copies them in before the editor, which shows them as
   * its starting answers; the web wizard takes the editor's place (D-002), so they are its defaults (`creationDefaults`) and
   * `applyPermanentSettings` leaves them out. The two other appearance bytes (+0x6cf / +0x6d1) are carried by the DLL but nothing
   * sets them (only the add-on info export reads them, no-finding: always 0). Absent on records saved before
   * 2026-10-28 (SYS-character-creation/wizard-permanent-defaults).
   */
  looks?: PermanentLooks;
}

/** The record's names and looks (`PermanentSettings.looks`). */
export interface PermanentLooks {
  givenName: string;
  familyName: string;
  hairLength: string;
  hairColor: string;
  eyeColor: string;
}

/** Where the record lives between restarts: the accounts table (data/database.ts `keptExp` / `permanentSettings`). */
export interface RetainedExpBackend {
  get(userId: number): ExpPair | undefined;
  set(userId: number, pair: ExpPair | null): void;
  getSettings?(userId: number): PermanentSettings | undefined;
  setSettings?(userId: number, settings: PermanentSettings | null): void;
  getEvil?(userId: number): number | undefined;
  setEvil?(userId: number, evil: number | null): void;
}

/**
 * The experience the account's next character starts with: the DLL's permanent-info record (1228:8 in the
 * BBS generic user database, keyed on the account, surviving the character's deletion and a restart) holds it at
 * +0xaf / +0xb3, and `update_user_with_permanent_info` (from `_CREATE_PLAYER`) copies it into a new
 * character without deleting it. Both halves are carried: the experience (SYS-preferences/keep-exp) and the settings
 * (SYS-persistence/permanent-info-carryover). With a backend attached (the server's database) the record is written
 * through, so it outlives a restart (SYS-preferences/keep-exp-persist); without one (tests) it is in memory.
 */
export class RetainedExpStore {
  private pairs = new Map<number, ExpPair>();
  private settings = new Map<number, PermanentSettings>();
  private evil = new Map<number, number>();
  private backend: RetainedExpBackend | undefined;

  attach(backend: RetainedExpBackend): void {
    this.backend = backend;
  }

  set(userId: number, pair: ExpPair): void {
    this.pairs.set(userId, pair);
    this.backend?.set(userId, pair);
  }

  /** The account's record goes (`delete_permanent_info`: the account itself is removed). */
  delete(userId: number): void {
    this.pairs.delete(userId);
    this.settings.delete(userId);
    this.backend?.set(userId, null);
    this.backend?.setSettings?.(userId, null);
    this.deleteEvil(userId);
  }

  /**
   * `delete_evil_points`: the kept evil points go and nothing else does. `delete_offline_mmud_user`
   *  calls it and leaves the permanent-info record, so a wiped user-id keeps its experience and settings.
   */
  deleteEvil(userId: number): void {
    this.evil.delete(userId);
    this.backend?.setEvil?.(userId, null);
  }

  /** The record: a separate record in the DLL, kept beside this one in the engine. */
  setEvil(userId: number, evil: number): void {
    this.evil.set(userId, evil);
    this.backend?.setEvil?.(userId, evil);
  }

  getEvil(userId: number): number | undefined {
    return this.evil.get(userId) ?? this.backend?.getEvil?.(userId);
  }

  setSettings(userId: number, settings: PermanentSettings): void {
    this.settings.set(userId, settings);
    this.backend?.setSettings?.(userId, settings);
  }

  getSettings(userId: number): PermanentSettings | undefined {
    return this.settings.get(userId) ?? this.backend?.getSettings?.(userId);
  }

  get(userId: number): ExpPair | undefined {
    return this.pairs.get(userId) ?? this.backend?.get(userId);
  }
}

/** The settings half as `save_permanent_info` copies it out of the player (an unset optional field reads its creation default). */
export function permanentSettingsOf(p: Player): PermanentSettings {
  const d = PREF_DEFAULTS;
  return {
    palette: p.palette ?? d.palette,
    messageLevel: p.messageLevel ?? d.messageLevel,
    maxPages: p.maxPages ?? d.maxPages,
    maxGossip: p.maxGossip ?? d.maxGossip,
    maxAuction: p.maxAuction ?? d.maxAuction,
    followBlind: p.followBlind ?? d.followBlind,
    pvpInterrupt: p.pvpInterrupt ?? d.pvpInterrupt,
    refuseGifts: p.refuseGifts ?? d.refuseGifts,
    evilWarnings: p.evilWarnings,
    telepathBlocked: p.telepathBlocked ?? d.telepathBlocked,
    evilGained: p.evilGained ?? false,
    briefResponses: p.briefResponses ?? d.briefResponses,
    actionsOff: p.actionsOff ?? false,
    keepExp: p.keepExp ?? d.keepExp,
    technicalStyle: p.technicalStyle ?? d.technicalStyle,
    entrancesBlocked: p.entrancesBlocked ?? d.entrancesBlocked,
    gossipOff: p.gossipOff ?? false,
    auctionOff: p.auctionOff ?? false,
    gangOnlineOnly: p.gangOnlineOnly ?? d.gangOnlineOnly,
    gangItemsGone: p.gangItemsGone ?? false,
    gangLieutenant: p.gangLieutenant ?? false,
    gangPromoted: p.gangPromoted ?? false,
    gangDemoted: p.gangDemoted ?? false,
    soldDeed: p.soldDeed ?? false,
    houseClosed: p.houseClosed ?? false,
    statlineMode: p.statlineMode,
    talkFast: p.talkFast,
    brief: p.brief ?? false,
    customStatline: p.customStatline,
    looks: {
      givenName: givenName(p),
      familyName: p.name.split(/\s+/).slice(1).join(" "),
      hairLength: p.hairLength,
      hairColor: p.hairColor,
      eyeColor: p.eyeColor,
    },
  };
}

/** The key of the record a character's user-id holds: its slot (ADR-0024 §7), or the account on a record from before slots. */
export function userKey(p: { userId?: number; accountId: number }): number {
  return p.userId ?? p.accountId;
}

/**
 * `save_permanent_info(usrnum, keep)`, both halves. Its three callers: the final death, the reroll / deleting
 * suicide, and SET STATLINE [FULL] CUSTOM. The settings half is written every time; the experience
 * half as `saveKeptExp` says.
 */
export function savePermanentInfo(store: RetainedExpStore | undefined, p: Player, gameData: GameData, optionOn = hostOptions.keepExp): void {
  if (!store) return;
  const deathDate = store.getSettings(userKey(p))?.deathDate;
  store.setSettings(userKey(p), deathDate === undefined ? permanentSettingsOf(p) : { ...permanentSettingsOf(p), deathDate });
  // With KEEPEXP off the record's experience is zeros: an older kept amount is overwritten.
  if (!optionOn && store.get(userKey(p))) store.set(userKey(p), { billions: 0, remainder: 0 });
  else saveKeptExp(store, p, gameData, optionOn);
}

/**
 * `update_user_with_permanent_info`'s settings copy for a character just created on the account. The
 * settings word loses PS_VALIDATED and PS_NOTOPTEN (no engine field); `create_player` then sets PF_RACECHANGED and
 * PF_NEWEXP, which the engine has no field for either.
 */
export function applyPermanentSettings(store: RetainedExpStore | undefined, p: Player): void {
  const s = store?.getSettings(userKey(p));
  if (!s) return;
  const { deathDate: _, looks: __, ...settings } = s;
  Object.assign(p, settings);
}

/**
 * The editor's starting answers for the account's next character: the user-id cut to 10 characters as the
 * first name (`create_player`), no last name and the first word of each look (the zeroed record), unless the
 * permanent record replaces them. A look outside the form's words is clamped to the last one, as the editor
 * clamps the byte. SYS-character-creation/wizard-permanent-defaults.
 */
export function creationDefaults(
  store: RetainedExpStore | undefined,
  userId: number,
  accountName: string,
  words: { hairLength: readonly string[]; hairColor: readonly string[]; eyeColor: readonly string[] },
): PermanentLooks {
  const looks = store?.getSettings(userId)?.looks;
  const word = (list: readonly string[], v: string | undefined) => (v === undefined ? list[0] : list.includes(v) ? v : list[list.length - 1]);
  return {
    givenName: (looks?.givenName ?? accountName).slice(0, 10),
    familyName: looks?.familyName ?? "",
    hairLength: word(words.hairLength, looks?.hairLength),
    hairColor: word(words.hairColor, looks?.hairColor),
    eyeColor: word(words.eyeColor, looks?.eyeColor),
  };
}

/**
 * `save_permanent_info(usrnum, keep)`. Its three callers: the final death, the reroll / deleting suicide, and
 * SET STATLINE [FULL] CUSTOM (the custom line is kept only in that record). No other SET saves it.
 * The final-death / reroll write (`_CHECK_KILL_USER`, `_COMMIT_SUICIDE` 77224-77230): the second argument
 * of `_SAVE_PERMANENT_INFO` is non-zero only when SET KEEP (+0x6ee & 4) AND the KEEPEXP option are on, and then the
 * record keeps `retainedExp` at level 2 or more. With the option off nothing is stored (the record's experience would be
 * zeros, which a new character already has). Driven: harness/fixtures keepexp-suicide.json / keepexp-kill.json,
 * world/keepExp.drivenTrace.test.ts.
 */
export function saveKeptExp(store: RetainedExpStore | undefined, p: Player, gameData: GameData, optionOn = hostOptions.keepExp): void {
  if (!store || !optionOn) return;
  const keep = p.keepExp ?? PREF_DEFAULTS.keepExp;
  const cls = gameData.classes.get(p.classId);
  const race = gameData.races.get(p.raceId);
  const pair = keep && cls && race ? retainedExp(p.level, xpPair(p), cls.expModifier + 100 + race.expModifier) : { billions: 0, remainder: 0 };
  store.set(userKey(p), pair);
}

/** `_UPDATE_USER_WITH_PERMANENT_INFO`'s experience copy for a character just created on the account. */
export function applyKeptExp(store: RetainedExpStore | undefined, p: Player): void {
  const kept = store?.get(userKey(p));
  if (!kept) return;
  setXpPair(p, kept); // a kept split pair stays split (copies the two words)
}

/** `today()`: the local calendar day of an epoch-milliseconds time (the engine's clock), as a day count. */
export const dayOf = (ms: number): number => Math.floor((ms - new Date(ms).getTimezoneOffset() * 60_000) / 86_400_000);

/**
 * The final death (`_CHECK_KILL_USER`, `_COMMIT_SUICIDE`): `save_evil_points`, then the
 * death date becomes today, then `save_permanent_info` (which carries it).
 */
export function saveFinalDeath(store: RetainedExpStore | undefined, p: Player, gameData: GameData, today: number): void {
  if (!store) return;
  saveEvilPoints(store, p, today);
  store.setSettings(userKey(p), { ...(store.getSettings(userKey(p)) ?? permanentSettingsOf(p)), deathDate: today });
  savePermanentInfo(store, p, gameData);
}

/**
 * `save_evil_points`: the evil points the account's next character starts with. EVILKEEP 0 keeps none
 * otherwise EVILKEEP percent (a C long product and division, truncating toward zero), or all of them when the account's
 * previous final death was today. The record replaces any older one. SYS-evil-points/evilkeep-carryover.
 */
export function saveEvilPoints(store: RetainedExpStore, p: Player, today: number, keep = sysopOptions.EVILKEEP): void {
  const deathDate = store.getSettings(userKey(p))?.deathDate ?? 0;
  store.setEvil(userKey(p), keep === 0 ? 0 : today !== deathDate ? ((p.evilPoints * keep) / 100) | 0 : p.evilPoints);
}

/**
 * A new character's evil points and lawful flag (`create_player` `get_saved_evil_points`, then the class step
 * ): the saved points are the start; the lawful question is asked only when they are at most 0 and ENABLAWF
 * is on. Yes = lawful, -51; no = not lawful, negative points become 0. Unasked, the character is not lawful and keeps them.
 */
export function applySavedEvilPoints(store: RetainedExpStore | undefined, p: Player): void {
  const saved = store?.getEvil(userKey(p)) ?? 0;
  if (saved > 0 || !effectiveEnablawf()) {
    p.lawful = false;
    p.evilPoints = saved;
  } else if (p.lawful) p.evilPoints = -51;
  else p.evilPoints = Math.max(saved, 0);
}
