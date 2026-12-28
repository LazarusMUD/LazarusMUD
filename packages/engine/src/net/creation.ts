/**
 * Character creation + stat training (P5.2) — extracted verbatim from
 * `net/server.ts`.
 *
 * `CreationFlow` owns the creation wizard (`sendCreationStart` /
 * `handleCreationSubmit`), the `train stats` editor (`sendStatEditor` /
 * `handleStatEditorSubmit`), the status-sheet render (`execStatus`), and the
 * name-validation rules. It depends on `CreationDeps` — a small server-capability
 * seam — not on `GameServer`, so it is unit-testable with a mock deps object. The
 * server keeps thin wrappers so `onMessage`/dispatch call sites are unchanged.
 * Behaviour is identical (`this.*` → `this.deps.*`); F-### citations are original.
 */
import { loadChatRules } from "./server/ignore.js";
import { avatarsOn } from "../platform/avatarsFolder.js";
import { sysopOptions } from "../data/sysopOptions.js";
import { creationHelp } from "../data/creationHelpPages.js";
import { applyKeptExp, applyPermanentSettings, applySavedEvilPoints, creationDefaults } from "../world/retainedExp.js";
import { tellGame } from "./lifecycle.js";
import { statSheetOf } from "../commands/status.js";
import { givenName } from "../player/names.js";
import { eyeColors, hairColors, hairLengths } from "../player/appearance.js";
import { isReservedName, reservedNameCommand } from "./reservedName.js";
import { cpCostForStat } from "../player/leveling.js";
import { calculateSecondaryStats } from "../player/stats.js";
import { s16Biased } from "../util/int16.js";
import { createPlayer } from "../player/factory.js";
import { cleanCosmetics, formatCosmetics } from "../player/avatarCosmetics.js";
import type { Player } from "../types/player.js";
import type { GameData } from "../types/templates.js";
import type { WorldState } from "../world/state.js";
import type { PlayerDatabase } from "../data/database.js";
import type { CommandDispatcher } from "../commands/dispatch.js";
import type { Rng } from "../util/rng.js";
import type { Session } from "./session.js";
import type {
  StatEditorMessage,
  StatEditorSubmission,
  CreationSubmitMessage,
  NameCheckMessage,
  NameCheckResultMessage,
  CreationRaceOption,
  CreationClassOption,
} from "@lazarus/protocol/messages";
import { type DllId, dll, dllf, dllLine } from "../originals/text.js";
import { currentFactTables } from "../originals/factTables.js";
import { kindNamesOf } from "../originals/worldNames.js";

const SLICE_CREATABLE_CLASS_IDS = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]); // F-114: Warrior's-Cut slice (Warrior, Witchunter, Ninja) + slice B school 2 (Paladin, Cleric, Priest, Missionary, opened at ship 2026-10-24) + slice C school 3 (Druid, Ranger, opened at ship 2026-10-24) + slice D school 1 (Gypsy, Warlock, Mage, opened at ship 2026-10-26) + slice E (Thief, Bard, Mystic, opened at ship 2026-10-26): every shipped class; the gate stays for any class a later data set adds (ADR-0004 omission, not a divergence)

/** A class the slice gate offers: its `creatable` flag in classes.json, else vanilla's list (SYS-platform-beta/editor-world-anchors-build). */
export function classCreatable(cls: { id: number; creatable?: boolean }): boolean {
  return cls.creatable ?? SLICE_CREATABLE_CLASS_IDS.has(cls.id);
}

// Name rules — DLL _LJNVFY / _LJNDUN / _LJNGAME_VALIDATE_NAME_POLLING
// every OUTCOME below is live-observed (oracle capture 2026-10-04, crrecon probes).
// The wizard presentation is ours (D-002), the accepted/refused set and the stored form are vanilla:
// - Whitespace is stripped from both names (RMVWHT) before any check: "Zy q" is stored "Zyq".
// - Given name: 1..10 chars; family name: 1..18 chars (blank refused unless the config
//   BLANK_LASTNAME_ALLOWED is set — WCCMMUD.RLN default/shipped 0 = refused). Vanilla has no minimum beyond
//   non-empty; the engine requires 3 letters in each name (D-009, ADR-0012; `minLength: 1` restores vanilla).
// - Letters only, A-Z/a-z (digits, hyphen, apostrophe, period refused) — NOT "letters + spaces + hyphens".
// - Case: ONLY the first letter of the GIVEN name is upper-cased; the rest is kept as typed, and the
//   family name is stored exactly as typed ("mIxEd" / "oAk" -> "MIxEd oAk"). Nothing is lowercased.
// - Uniqueness is on the GIVEN name only, case-insensitive (SAMEAS): "Bob Elm" is refused while "Bob Oak" exists.
// - A given name that is a recognised command word is refused (_PARSE_COMMAND).
// Command-word clash = `_PARSE_COMMAND` != unknown, swept over 97,908 words (reservedName.ts).
/** Each current stat less its base: what spells and items have added. */
const statOffsets = ({ stats: s, naturalStats: n }: Pick<Player, "stats" | "naturalStats">): Player["stats"] =>
  ({ str: s.str - n.str, int: s.int - n.int, wil: s.wil - n.wil, agi: s.agi - n.agi, hea: s.hea - n.hea, chr: s.chr - n.chr });

const NAME_PATTERN = /^[A-Za-z]+$/;
// cap: input create-name length, vanilla value assumed
const MAX_GIVEN_NAME = 10;
// cap: input create-name length, vanilla value assumed
const MAX_FAMILY_NAME = 18;
/** D-009 (ADR-0012, owner 2026-10-19): vanilla accepts 1-letter names; the engine's floor. */
// cap: owner 2026-10-19 D-009 / ADR-0012
export const MIN_NAME_LENGTH = 3;

/** Vanilla name refusal strings (dll-strings.json). */
export const NAME_MESSAGES = {
  get invalid(): string { return dll("1120:3d97"); }, // (empty given name)
  get givenTooLong(): string { return dll("1120:3db9"); },
  get notAlpha(): string { return dll("1120:3de9"); },
  get lastNameRequired(): string { return dll("1120:3e16"); },
  get familyTooLong(): string { return dll("1120:3e32"); },
  // D-009 (no vanilla string: vanilla has no minimum). Worded like /.
  givenTooShort: (n: number): string => `Your given name must be at least ${n} characters long!`,
  familyTooShort: (n: number): string => `Your family name must be at least ${n} characters long!`,
  get commandWord(): string { return dllLine("1120:4858"); }, // (re-prompt text for a command-word clash)
  taken: (typed: string): string => dllLine("1120:3bb9", typed).slice(1), // %s = name as typed; the leading BS is the prompt's
};

export interface NameRuleOptions {
  /** DLL global / WCCMMUD.RLN BLANK_LASTNAME_ALLOWED (default 0 = blank refused). */
  blankLastNameAllowed?: boolean;
  /** Fewest letters in each name (D-009; default MIN_NAME_LENGTH). 1 is vanilla. */
  minLength?: number;
}

export type NameCheck =
  | { ok: true; given: string; family: string; fullName: string }
  | { ok: false; error: string; field: "given" | "family" };

/** RMVWHT: strip all whitespace. */
export function stripWhitespace(s: string): string {
  return s.replace(/\s+/g, "");
}

/** Only the first letter of the given name is upper-cased; the rest is kept as typed. */
export function capitalizeGivenName(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** The given name's own format refusal, in vanilla's check order (empty, long, letters), then the D-009 floor. */
function givenFormatError(given: string, min: number): string | undefined {
  if (given.length === 0) return NAME_MESSAGES.invalid;
  if (given.length > MAX_GIVEN_NAME) return NAME_MESSAGES.givenTooLong;
  if (!NAME_PATTERN.test(given)) return NAME_MESSAGES.notAlpha;
  if (given.length < min) return NAME_MESSAGES.givenTooShort(min);
  return undefined;
}

/**
 * SYS-platform-beta/creation-given-name-prefill: the wizard's Given Name starts as the default (the record's, else the account
 * name) only when that passes the format check; an account name with digits or other non-letters would open the form already
 * refused, so it starts empty. Form convenience (ADR-0021): the name the player can choose and the refusals are unchanged.
 */
export function prefillValidGiven<T extends { givenName: string }>(defaults: T): T {
  return givenFormatError(stripWhitespace(defaults.givenName), MIN_NAME_LENGTH) ? { ...defaults, givenName: "" } : defaults;
}

/** The family name's format refusal; a blank one is allowed only under BLANK_LASTNAME_ALLOWED. */
function familyFormatError(family: string, opts: NameRuleOptions, min: number): string | undefined {
  if (family.length === 0) return opts.blankLastNameAllowed ? undefined : NAME_MESSAGES.lastNameRequired;
  if (family.length > MAX_FAMILY_NAME) return NAME_MESSAGES.familyTooLong;
  if (!NAME_PATTERN.test(family)) return NAME_MESSAGES.notAlpha;
  // A typed family name meets the D-009 floor.
  if (family.length < min) return NAME_MESSAGES.familyTooShort(min);
  return undefined;
}

/**
 * SYS-character-creation/train-stats-last-name: the family name a `train stats` SAVE keeps. Vanilla's editor leaves the last
 * name editable for an existing character (only the first name, race, class and race limits are skipped)
 * `ljnvfy` refuses a blank (unless BLANK_LASTNAME_ALLOWED), a non-letter or over 18 letters at the field and puts the old value
 * back, and `ljndun` writes the field on SAVE. Live s457
 * (`fixtures/live/train-stats/s457-train-stats-last-name.json`): a refused answer keeps the old name, an inner space passes the
 * field but the SAVE silently keeps the old name, a valid one is stored as typed (case kept). So every answer that is not a
 * valid name keeps `current`; the D-009 floor (3 letters) applies as at creation. The client shows the field refusals.
 */
export function trainFamilyName(raw: unknown, current: string, opts: NameRuleOptions = {}): string {
  if (typeof raw !== "string") return current;
  const typed = raw.trim();
  if (typed.length === 0) return opts.blankLastNameAllowed ? "" : current;
  if (/\s/.test(typed)) return current;
  return familyFormatError(typed, opts, opts.minLength ?? MIN_NAME_LENGTH) ? current : typed;
}

/**
 * SYS-character-creation/name-guidance: each name's own refusal at once, for the wizard. The submit stops at the
 * first refusal in vanilla's order (`validateName`); the wizard shows both fields' problems while the player types.
 */
export function nameFieldErrors(rawGiven: string, rawFamily: string, opts: NameRuleOptions = {}): { given?: string; family?: string } {
  const given = stripWhitespace(rawGiven);
  const min = opts.minLength ?? MIN_NAME_LENGTH;
  const givenError = givenFormatError(given, min) ?? (isReservedName(given) ? NAME_MESSAGES.commandWord : undefined);
  return { given: givenError, family: familyFormatError(stripWhitespace(rawFamily), opts, min) };
}

/**
 * Pure format validation + normalisation (everything except uniqueness, which needs the roster).
 * Returns the stored form on success. Check order follows the string layout of _LJNVFY.
 */
export function validateName(
  rawGiven: string,
  rawFamily: string,
  opts: NameRuleOptions = {},
): NameCheck {
  const given = stripWhitespace(rawGiven);
  const family = stripWhitespace(rawFamily);
  const min = opts.minLength ?? MIN_NAME_LENGTH;
  const givenError = givenFormatError(given, min);
  if (givenError) return { ok: false, error: givenError, field: "given" };
  const familyError = familyFormatError(family, opts, min);
  if (familyError) return { ok: false, error: familyError, field: "family" };
  if (isReservedName(given)) return { ok: false, error: NAME_MESSAGES.commandWord, field: "given" };
  const capGiven = capitalizeGivenName(given);
  return {
    ok: true,
    given: capGiven,
    family,
    fullName: family.length > 0 ? `${capGiven} ${family}` : capGiven,
  };
}

/**
 * SYS-character-creation/name-guidance (D-002 presentation): a plain-words reason under a vanilla refusal whose
 * text does not say why. The vanilla text itself is never changed.
 */
export function nameHint(error: string, given: string): string | undefined {
  const shown = capitalizeGivenName(stripWhitespace(given));
  if (error === NAME_MESSAGES.commandWord) {
    const cmd = reservedNameCommand(stripWhitespace(given));
    return cmd
      ? `"${shown}" is read by the game as the command ${cmd}. Pick a different given name.`
      : `"${shown}" is read by the game as a command. Pick a different given name.`;
  }
  if (error === NAME_MESSAGES.notAlpha) return "Letters A-Z only: no digits, hyphens, apostrophes or periods.";
  if (error === NAME_MESSAGES.taken(stripWhitespace(given))) return "Another character already has that given name.";
  return undefined;
}

// FSD stat-field refusals (_LJNVFY), one triple per stat: (Strength)
// 3ed3/3ef7/3f1c (Intellect), 3f46/3f6a/3f8f (Willpower), 3fb9/3fdb/3ffe (Agility), 4026/4047/4069
// (Health), 4090/40b0/40d1 (Charm). Oracle capture 2026-10-04 (creation form, Human: STR 5 -> "lower than
// 40.", 101 -> "higher than 100.", 100 -> the too-much-Strength refusal (family), no full stop).
// Vanilla checks the budget per field on exit; the wizard submits all six at once, so the refusal names
// the first stat (form order) whose cumulative cost passes the pool.
type StatKey = "str" | "int" | "wil" | "agi" | "hea" | "chr";
/** Per stat, in form order: [lower than %d, higher than %d, too much]. */
const STAT_TEXT: Record<StatKey, readonly [DllId, DllId, DllId]> = {
  str: ["1120:3e63", "1120:3e86", "1120:3eaa"],
  int: ["1120:3ed3", "1120:3ef7", "1120:3f1c"],
  wil: ["1120:3f46", "1120:3f6a", "1120:3f8f"],
  agi: ["1120:3fb9", "1120:3fdb", "1120:3ffe"],
  hea: ["1120:4026", "1120:4047", "1120:4069"],
  chr: ["1120:4090", "1120:40b0", "1120:40d1"],
};
export const STAT_MESSAGES = {
  low: (k: StatKey, n: number) => dllf(STAT_TEXT[k][0], n),
  high: (k: StatKey, n: number) => dllf(STAT_TEXT[k][1], n),
  budget: (k: StatKey) => dll(STAT_TEXT[k][2]),
};

// The world's creation form vocabulary (vanilla : 6 hair lengths, 10 hair colours, 17 eye colours), in DLL
// byte order and with the description words (player/appearance.ts; SYS-character-creation/appearance-vocab).
// Read at use: the words are game text, installed at boot.
const appearanceWords = (gd: GameData) => ({ hairLength: hairLengths(gd), hairColor: hairColors(gd), eyeColor: eyeColors(gd) });

/** `value` if it is one of the form's words, else `fallback` (default: the list's first word, vanilla "none" / "black"). */
function pick(words: readonly string[], value: unknown, fallback: string = words[0] ?? ""): string {
  return typeof value === "string" && words.includes(value) ? value : fallback;
}

/** Server-capability seam the creation flow needs (supplied by `GameServer`). */
/** the first line of the game-full refusal (D-015 drops the licence line), without its CRs. */
export const gameFullText = (): string => dllLine("1120:3c0b").slice(1);

export interface CreationDeps {
  world: WorldState;
  gameData: GameData;
  playerDb: PlayerDatabase | null;
  dispatcher: CommandDispatcher;
  rng: Rng;
  sliceClassGate: boolean;
  /** BLANK_LASTNAME_ALLOWED (WCCMMUD.RLN; shipped value 0 = a blank family name is refused). */
  blankLastNameAllowed?: boolean;
  /** D-015: the realm already holds the game-full cap (GameServer.gameFull); `except` is not counted (the trainer at the exit). */
  gameFull?: (except?: Session) => boolean;
  /**
   * The train editor's exit into a full realm (-2367): saved, the game-full line, then the main menu
   * which is the web character list (D-021). SYS-character-creation/train-stats-exit-game-full.
   */
  logOffGameFull?: (session: Session) => void;
  playerSessions: Map<number, Session>;
  broadcastToRoom(player: Player, text: string, excludeSelf?: boolean): void;
  sendToPlayer(playerId: number, text: string): void;
  updateSessionSpLabel(session: Session): void;
  /** The game clock (ms), for when a new character enters (console Connected time). */
  now?: () => number;
  execLook(session: Session): void;
  /**
   * The host's empty input after the `train stats` editor closes (margc 0): the brief room for a FULL status
   * line, then the prompt (live s457: SAVE printed the room name + exits after the reminder). Absent: the prompt only.
   */
  emptyLine?(session: Session): void;
  /** After the entry output: a pending restart's time left (SYS-platform-beta/stop-restart-warnings). */
  afterEntry?(session: Session): void;
}

/** The FSD exit handler's white reminder to a player with no suicide password. */
function suicidePasswordReminder(session: Session, player: Player): void {
  if (player.suicidePassword) return;
  session.sendText(`\x1b[1;37m${dllLine("1120:4324").slice(1)}`);
  session.sendText(dllLine("1120:435e"));
  session.sendText(dllLine("1120:4397"));
  session.sendText(dllLine("1120:43ce"));
}

export class CreationFlow {
  constructor(private deps: CreationDeps) {}

  sendCreationStart(session: Session): void {
    // SYS-platform-beta/creation-race-abilities: each race / class help page's Abilities words and lore (what `? <name>` prints at
    // vanilla's race / class prompt), read once per data set; a race or class with no page sends neither.
    const help = creationHelp(this.deps.gameData);
    const races: CreationRaceOption[] = [];
    for (const [, race] of this.deps.gameData.races) {
      const page = help.races.get(race.id);
      races.push({
        id: race.id,
        name: race.name,
        description: race.description,
        baseStats: { ...race.baseStats },
        maxStats: { ...race.maxStats },
        statPointPool: race.statPointPool,
        hpPerLevel: race.hpPerLevel,
        expModifier: race.expModifier,
        ...(page?.abilities ? { abilities: [...page.abilities] } : {}),
        ...(page?.abilitiesNote ? { abilitiesNote: page.abilitiesNote } : {}),
        ...(page?.lore ? { lore: page.lore } : {}),
      });
    }

    const classes: CreationClassOption[] = [];
    for (const [, cls] of this.deps.gameData.classes) {
      const page = help.classes.get(cls.id);
      classes.push({
        id: cls.id,
        name: cls.name,
        description: cls.description,
        hpPerLevel: cls.hpPerLevel,
        maxHpPerLevel: cls.maxHpPerLevel,
        combatMultiplier: cls.combatMultiplier,
        expModifier: cls.expModifier,
        castingType: cls.castingType,
        spellMultiplier: cls.spellMultiplier,
        weaponType: cls.weaponType,
        armourType: cls.armourType,
        available: !this.deps.sliceClassGate || classCreatable(cls), // F-114
        ...(page?.abilities ? { abilities: [...page.abilities] } : {}),
        ...(page?.lore ? { lore: page.lore } : {}),
      });
    }

    const wizard = session.creation.step === "wizard" ? session.creation : null;
    session.send({
      type: "creationStart",
      accountName: wizard?.accountName ?? "",
      avatars: avatarsOn(), // SYS-platform-beta/avatars-wizard-flag
      races,
      classes,
      appearance: {
        hairLength: [...appearanceWords(this.deps.gameData).hairLength],
        hairColor: [...appearanceWords(this.deps.gameData).hairColor],
        eyeColor: [...appearanceWords(this.deps.gameData).eyeColor],
      },
      kindNames: kindNamesOf(currentFactTables()?.names), // SYS-platform-beta/world-magic-armour-kinds, world-stat-names
      defaults: prefillValidGiven(creationDefaults(this.deps.world.retainedExp, wizard?.userId ?? wizard?.accountId ?? -1, wizard?.accountName ?? "", appearanceWords(this.deps.gameData))),
    });
  }

  /** The wizard offers this class (F-114's gate); the bot roster picks only from these. */
  classOpen(classId: number): boolean {
    return !this.deps.sliceClassGate || classCreatable(this.deps.gameData.classes.get(classId) ?? { id: classId });
  }

  /** SAMEAS on the given (first) name: roster rows (DB) and live in-memory players. The bot roster asks it too. */
  givenNameTaken(given: string): boolean {
    if (this.deps.playerDb?.givenNameTaken(given)) return true;
    const needle = given.toLowerCase();
    return this.deps.world
      .allPlayers()
      .some((p) => p.name.split(" ")[0].toLowerCase() === needle);
  }

  /** SYS-character-creation/name-guidance: the submit's own name verdict, asked ahead of the submit. */
  handleNameCheck(session: Session, msg: NameCheckMessage): void {
    if (session.creation.step !== "wizard") return;
    const givenName = String(msg.givenName ?? "").slice(0, 64);
    const familyName = String(msg.familyName ?? "").slice(0, 64);
    const opts = { blankLastNameAllowed: this.deps.blankLastNameAllowed ?? sysopOptions.BLANKLAST };
    const errors = nameFieldErrors(givenName, familyName, opts);
    if (!errors.given && this.givenNameTaken(capitalizeGivenName(stripWhitespace(givenName)))) {
      errors.given = NAME_MESSAGES.taken(stripWhitespace(givenName));
    }
    const field = (error: string | undefined) => (error ? { error, hint: nameHint(error, givenName) } : undefined);
    const reply: NameCheckResultMessage = { type: "nameCheckResult", givenName, familyName, ok: !errors.given && !errors.family };
    if (errors.given) reply.given = field(errors.given);
    if (errors.family) reply.family = field(errors.family);
    if (reply.ok) {
      const check = validateName(givenName, familyName, opts);
      if (check.ok) reply.fullName = check.fullName;
    }
    session.send(reply);
  }

  /**
   * The wizard's checks and the record they make, without a session: a player's submit (`handleCreationSubmit`) and the bot
   * roster (SYS-platform-beta/bots-accounts, ADR-0031 d5: a bot's character is made by the same rules) both come here. The
   * refusal is the text the wizard shows; nothing is written then.
   */
  createCharacter(msg: CreationSubmitMessage, accountId: number, userId: number | undefined):
    { ok: true; player: Player } | { ok: false; error: string } {
    const race = this.deps.gameData.races.get(msg.raceId);
    if (!race) return { ok: false, error: "Invalid race." };

    const cls = this.deps.gameData.classes.get(msg.classId);
    if (!cls) return { ok: false, error: "Invalid class." };

    // F-114: slice-omission guard (NOT a captured vanilla string — vanilla offers all
    // classes). Withheld classes are sent to the client as `available:false`; a crafted
    // client must not bypass the gate, so reject a withheld classId server-side too.
    if (this.deps.sliceClassGate && !classCreatable(this.deps.gameData.classes.get(msg.classId) ?? { id: msg.classId })) {
      return { ok: false, error: "That class is not available yet." };
    }

    const nameCheck = validateName(msg.givenName, msg.familyName, {
      blankLastNameAllowed: this.deps.blankLastNameAllowed ?? sysopOptions.BLANKLAST,
    });
    if (!nameCheck.ok) return { ok: false, error: nameCheck.error };
    // Uniqueness: GIVEN name only, case-insensitive (SAMEAS)., %s = the name as typed.
    if (this.givenNameTaken(nameCheck.given)) return { ok: false, error: NAME_MESSAGES.taken(stripWhitespace(msg.givenName)) };

    const statKeys = ["str", "int", "wil", "agi", "hea", "chr"] as const;
    let totalCpSpent = 0;
    for (const key of statKeys) {
      const val = msg.stats[key];
      const base = race.baseStats[key];
      const max = race.maxStats[key];
      if (!Number.isInteger(val) || val < base) return { ok: false, error: STAT_MESSAGES.low(key, base) };
      if (val > max) return { ok: false, error: STAT_MESSAGES.high(key, max) };
      totalCpSpent += cpCostForStat(base, val);
      if (totalCpSpent > race.statPointPool) return { ok: false, error: STAT_MESSAGES.budget(key) };
    }

    // A slot holds one character (ADR-0024 §7): a second socket that reached the wizard for the same slot is refused here.
    if (userId !== undefined && this.deps.playerDb?.loadByUserId(userId)) {
      return { ok: false, error: "That character slot is already in use." };
    }

    const gender = msg.gender === 1 ? 1 : 0 as 0 | 1;
    const fullName = nameCheck.fullName;

    const player = createPlayer(
      this.deps.gameData,
      this.deps.playerDb,
      fullName,
      gender,
      race.id,
      cls.id,
      msg.lawful,
      accountId,
      msg.stats,
      race.statPointPool - totalCpSpent,
      // Only the form's own vocabulary: these words reach other players' `look`, so client text is never stored.
      pick(appearanceWords(this.deps.gameData).hairLength, msg.hairLength),
      pick(appearanceWords(this.deps.gameData).hairColor, msg.hairColor),
      pick(appearanceWords(this.deps.gameData).eyeColor, msg.eyeColor),
      userId,
    );

    // `_CREATE_PLAYER` -> `_UPDATE_USER_WITH_PERMANENT_INFO`: the experience a final death / reroll kept
    applyKeptExp(this.deps.world.retainedExp, player);
    applyPermanentSettings(this.deps.world.retainedExp, player);
    // `get_saved_evil_points` and the lawful question it decides (SYS-evil-points/evilkeep-carryover)
    applySavedEvilPoints(this.deps.world.retainedExp, player);
    // SYS-persistence/event-saves: `_LJNDUN` / `_LJNGAME_VALIDATE_NAME_POLLING`
    // `_SAVE_PLAYER(_USRNUM)` as the new character enters the world (actor only). createPlayer() above
    // already INSERTed the row; this writes the post-create state (e.g. a lives override).
    this.deps.playerDb?.savePlayer(player);
    // The avatar's cosmetic picks (SYS-platform-beta/avatar-cosmetics-format): a client cosmetic, stored beside the save.
    player.avatarCosmetics = formatCosmetics(cleanCosmetics(msg));
    if (player.avatarCosmetics) this.deps.playerDb?.setAvatarCosmetics(player.id, player.avatarCosmetics);
    return { ok: true, player };
  }

  handleCreationSubmit(session: Session, msg: CreationSubmitMessage): void {
    const state = session.creation;
    if (state.step !== "wizard") {
      session.sendError("Not in character creation.");
      return;
    }
    const made = this.createCharacter(msg, state.accountId, state.userId);
    if (!made.ok) {
      session.sendError(made.error);
      return;
    }
    const player = made.player;

    session.creation = { step: "none" };
    session.deletedCharacter = null;
    // The editor's exit saves the record, reminds about the suicide password, then sends a full realm's player back to the
    // main menu (ljndun; the name poll's own gate, 1559, is the same refusal): the character is kept
    // and its next entry meets the main-menu gate.
    if (this.deps.gameFull?.()) {
      suicidePasswordReminder(session, player);
      return session.sendError(gameFullText());
    }
    session.player = player;
    session.commandQueue = []; // a new character starts with nothing typed ahead and no question open
    session.question = null;
    if (this.deps.playerDb && session.accountId !== null) player.chatRules = loadChatRules(this.deps.playerDb, session.accountId);
    this.deps.updateSessionSpLabel(session);
    session.enteredAt = this.deps.now?.() ?? 0; // SYS-platform-beta/console-connected-since-signin
    this.deps.world.addPlayer(player, session.channel);
    this.deps.world.enterRoom(player, player.room, true); // only the game-wide, no room line
    this.deps.playerSessions.set(player.id, session);

    // `_LJNGAME_VALIDATE_NAME_POLLING`: after the save, by
    // `_TELL_GAME(usr, 1, 1, 0xff)`: every other in-game player bar SET ENTRANCES off, with a prompt; no colour. The same
    // line a returning character's entry sends; there is no separate new-adventurer text (live 2026-10-19: hwarriorc read
    // it for Harrtmp as Harrtmp finished creation; SYS-character-creation/arrival-broadcast).
    tellGame(this.deps.playerSessions, player.id, dllLine("1120:3cd5", givenName(player)));
    // The new player's own output (SYS-character-creation/entry-output, live 2026-10-24 tentrya/tentryb): the FSD exit handler
    // reminds a player with no suicide password (always, for a new character) in white, then
    // in light cyan starts the name poll; its end prints `\b`, the
    // status sheet and the prompt (ljngame_validate_name_polling), with NO room description.
    suicidePasswordReminder(session, player);
    session.sendText(`\x1b[1;36m${dll("1120:43f9").trimEnd()}`); // the DLL line ends "\r "
    this.execStatus(session);
    session.occupants?.entered(player); // no room view: the client lists nobody until the terminal announces someone
    session.sendPrompt();
    this.deps.afterEntry?.(session);
  }

  /**
   * F-089: open the stat-allocation editor (D-002 modal, Tier-1 presentation) so the
   * player can spend banked CP (statPointsRemaining). Reached only via `train stats` at a
   * trainer room, which has already checked the preconditions. Range floor is the CURRENT
   * natural stat (banked CP can be spent up, never refunded down).
   */
  sendStatEditor(session: Session): void {
    const p = session.player;
    if (!p) return;
    const race = this.deps.gameData.races.get(p.raceId);
    const cls = this.deps.gameData.classes.get(p.classId);
    if (!race || !cls) {
      session.sendError("Error: missing race or class data.");
      return;
    }

    const spaceIdx = p.name.indexOf(" ");
    const givenName = spaceIdx === -1 ? p.name : p.name.slice(0, spaceIdx);
    const familyName = spaceIdx === -1 ? "" : p.name.slice(spaceIdx + 1);

    const statKeys = ["str", "int", "wil", "agi", "hea", "chr"] as const;
    const stats = {} as StatEditorMessage["stats"];
    for (const key of statKeys) {
      stats[key] = {
        current: p.naturalStats[key],
        min: p.naturalStats[key],
        base: race.baseStats[key],
        max: race.maxStats[key],
      };
    }

    session.statEditorOpen = true;
    session.statEditorOffsets = statOffsets(p);
    session.send({
      type: "statEditor",
      mode: "train",
      givenName,
      familyName,
      gender: p.gender,
      race: race.name,
      class: cls.name,
      cpLeft: p.statPointsRemaining,
      // the last name stays editable in train (SYS-character-creation/train-stats-last-name): the field's rules for the form
      familyRules: { blankAllowed: this.deps.blankLastNameAllowed ?? sysopOptions.BLANKLAST, minLength: MIN_NAME_LENGTH },
      stats,
      appearance: {
        hairLength: [...appearanceWords(this.deps.gameData).hairLength],
        hairColor: [...appearanceWords(this.deps.gameData).hairColor],
        eyeColor: [...appearanceWords(this.deps.gameData).eyeColor],
        // the form opens on the saved looks (edit_character_stats; SYS-character-creation/train-stats-looks)
        current: {
          hairLength: pick(appearanceWords(this.deps.gameData).hairLength, p.hairLength),
          hairColor: pick(appearanceWords(this.deps.gameData).hairColor, p.hairColor),
          eyeColor: pick(appearanceWords(this.deps.gameData).eyeColor, p.eyeColor),
        },
      },
    });
  }

  /**
   * F-089: apply a `train stats` submission. Server-side authoritative — the submitted
   * targets are re-validated against [current, max] and re-priced through the cpCostForStat
   * ladder (byte-exact vs the DLL _STAT_AMOUNT_USED oracle), so a crafted client cannot
   * over-spend or lower a stat. The looks are saved too: `ljndun` writes HAIR_COL/HAIR_LEN/EYE_COL for an existing character
   *  and then shows the status sheet on every SAVE, CP spent or not
   * (SYS-character-creation/train-stats-looks). The last name is written too (`trainFamilyName`,
   * SYS-character-creation/train-stats-last-name); the first name is locked in vanilla too.
   */
  handleStatEditorSubmit(session: Session, msg: StatEditorSubmission): void {
    const p = session.player;
    if (!p) {
      session.sendError("Not authenticated.");
      return;
    }
    // Only a submission to an editor the server opened counts: vanilla reaches `_LJNDUN` only through the modal FSD
    // editor (`train stats` at a trainer), so an unsolicited message must not spend CP or take the 0-exp refill below.
    if (!session.statEditorOpen) return;
    const race = this.deps.gameData.races.get(p.raceId);
    const cls = this.deps.gameData.classes.get(p.classId);
    if (!race || !cls) {
      session.sendError("Error: missing race or class data.");
      return;
    }

    const statKeys = ["str", "int", "wil", "agi", "hea", "chr"] as const;
    let cpNeeded = 0;
    for (const key of statKeys) {
      const target = msg.stats[key];
      const current = p.naturalStats[key];
      const base = race.baseStats[key];
      const max = race.maxStats[key];
      // `train stats` opens the same FSD editor (F-089, _EDIT_CHARACTER_STATS -> _LJNVFY): the current value is
      // the floor, then the race max, then the form's cost from the race minimums against the lifetime CP; the delta against the CP
      // left is the same test (ljndun writes cp = totalcp - used). Live: fixtures/live/train-stats/s199-train-stats-refusals.json.
      if (!Number.isInteger(target) || target < current) { session.sendError(STAT_MESSAGES.low(key, current)); return; }
      if (target > max) { session.sendError(STAT_MESSAGES.high(key, max)); return; }
      cpNeeded += cpCostForStat(base, target) - cpCostForStat(base, current);
      if (cpNeeded > p.statPointsRemaining) { session.sendError(STAT_MESSAGES.budget(key)); return; }
    }

    session.statEditorOpen = false;
    // Only the form's own words reach other players' `look`; a blank or unknown answer (the automation's train, which sends
    // stats only) keeps the saved look.
    const looks = {
      hairLength: pick(appearanceWords(this.deps.gameData).hairLength, msg.hairLength, p.hairLength),
      hairColor: pick(appearanceWords(this.deps.gameData).hairColor, msg.hairColor, p.hairColor),
      eyeColor: pick(appearanceWords(this.deps.gameData).eyeColor, msg.eyeColor, p.eyeColor),
    };
    if (looks.hairLength !== p.hairLength || looks.hairColor !== p.hairColor || looks.eyeColor !== p.eyeColor) {
      Object.assign(p, looks);
      p.dirty = true;
    }
    this.saveTrainFamilyName(p, msg.familyName);
    if (cpNeeded === 0) {
      this.trainExit(session, p);
      return;
    }

    // `ljndun` writes each target to both the base and the current stat. Its full-screen editor takes the player out of
    // the realm (user_is_in_game), so no spell lands or ends meanwhile; ours leaves them in it, so what changed since the
    // editor opened stays on the current stat, and the spell's end takes off what it added (SYS-character-creation/train-editor-altered-stats).
    const now = statOffsets(p);
    for (const key of statKeys) {
      p.naturalStats[key] = msg.stats[key];
      p.stats[key] = s16Biased(msg.stats[key] + now[key] - (session.statEditorOffsets?.[key] ?? 0));
    }
    p.statPointsRemaining -= cpNeeded;
    calculateSecondaryStats(p, race, cls, this.deps.gameData);
    // `_LJNDUN` passes flag 0 when the experience dword (+0x3c) is 0, else 2: flag 0 refills hp and
    // mana to the new maxima, so a new character (or a 0-exp `train stats`) leaves the editor full.
    if (p.xp === 0) {
      p.hp = p.maxHp;
      p.sp = p.maxSp;
    }
    p.dirty = true;

    // F-089 (2026-08-27, decompile): vanilla emits NO dedicated "stats trained" line on
    // this path. `_CMD_TRAIN` reaches the FSD editor via `_EDIT_CHARACTER_STATS(0)`, whose
    // save callback is the same `_LJNDUN` used by character creation; on the name-LOCKED
    // (train-stats) branch it calls `_SHOW_STATUS(_USRNUM)` directly — the confirmation IS
    // a status-sheet reprint. The earlier invented trained-abilities line
    // had no vanilla source and is removed; the status sheet in `trainExit` is the faithful confirmation.
    this.trainExit(session, p);
  }

  /**
   * The `train stats` editor's QUIT (leave without saving; the client's Cancel, or typed input while it is open): an existing
   * character re-enters the realm unchanged, to the game, then the prompt (
   * 2387-2391). SYS-character-creation/train-stats-exit-output.
   */
  handleStatEditorQuit(session: Session): void {
    const p = session.player;
    if (!p || !session.statEditorOpen) return;
    session.statEditorOpen = false;
    if (this.exitIntoFullRealm(session)) return;
    tellGame(this.deps.playerSessions, p.id, dllLine("1120:3cd5", givenName(p)));
    this.afterEditor(session);
  }

  /** `ljndun` writes the last-name field for an existing character; the record keeps the full name. */
  private saveTrainFamilyName(p: Player, raw: unknown): void {
    const given = givenName(p);
    const current = p.name.slice(given.length).trim();
    const family = trainFamilyName(raw, current, { blankLastNameAllowed: this.deps.blankLastNameAllowed ?? sysopOptions.BLANKLAST });
    if (family === current) return;
    const name = family ? `${given} ${family}` : given;
    if (this.deps.playerDb && !this.deps.playerDb.renamePlayer(p.id, name)) return;
    p.name = name;
    p.dirty = true;
  }

  /**
   * A `train stats` SAVE's exit for an existing character (`ljndun`, live s457 SAVE in `fixtures/live/train-stats/`): the status
   * sheet, the white suicide-password reminder (2307-2320), to the rest of the game
   * (2340-2348), then the host's empty input: the brief room and the prompt. SYS-character-creation/train-stats-exit-output.
   */
  private trainExit(session: Session, p: Player): void {
    this.execStatus(session);
    suicidePasswordReminder(session, p);
    if (this.exitIntoFullRealm(session)) return;
    tellGame(this.deps.playerSessions, p.id, dllLine("1120:3cd5", givenName(p)));
    this.afterEditor(session);
  }

  /**
   * `ljndun` counts the players in the realm (`user_is_in_game`, : an editor's channel is not one of them) and sends a
   * full realm's trainer to the main menu with no (-2337, 2354-2367).
   */
  private exitIntoFullRealm(session: Session): boolean {
    if (!this.deps.logOffGameFull || !this.deps.gameFull?.(session)) return false;
    this.deps.logOffGameFull(session);
    return true;
  }

  /** The host's empty input after the editor (`CreationDeps.emptyLine`), else just the prompt. */
  private afterEditor(session: Session): void {
    if (this.deps.emptyLine) this.deps.emptyLine(session);
    else session.sendPrompt();
  }

  execStatus(session: Session): void {
    if (!session.player) return;
    this.deps.dispatcher.dispatch("status", {
      player: session.player,
      world: this.deps.world,
      rng: this.deps.rng,
      gameData: this.deps.gameData,
      send: (t) => session.sendText(t),
      sendToRoom: (t, excludeSelf) =>
        this.deps.broadcastToRoom(session.player!, t, excludeSelf),
      sendToPlayer: (pid, t) => this.deps.sendToPlayer(pid, t),
      // The sheet printed here is framed as a typed `st` is (roomText.ts), so a page showing CP or a stat follows a
      // `train stats` SAVE at once, with no request of its own (SYS-platform-beta/lazarus-training-panel).
      statusShown: (view) => session.send({ type: "statSheet", ...statSheetOf(view) }),
    });
  }
}
