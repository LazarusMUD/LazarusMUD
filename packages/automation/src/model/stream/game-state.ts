import type { DeadlyMonsters } from "../partySignal.js";
import type { UseSent } from "../../automation/useLearn.js";
import type { AvatarLook } from "../avatar/look.js";
import { VANILLA_SERVER_OPTIONS, type ServerOptions } from "../serverOptions.js";
import { gameNow } from "../gameClock.js";
import type { Capability } from "../actions/catalog.js";
import type { Occupants } from "../occupants.js";
import type { Party } from "../party.js";
import type { BankCall, CureAsk, DoorCallRec, ExitCallRec, FundCall, HeavyState, LeaderState, PartyAil, SearchCallRec, TrapCallRec } from "../partySignal.js";
import type { Denomination } from "../currency.js";
import type { Purse, Weight } from "../../nav/loot.js";
import type { ItemCureTable } from "../../automation/itemUse.js";

/** Where a quit stands, as the terminal shows it (engine `net/lifecycle.ts` `handleQuit` / `tickQuit` / `_STOP_USERS_EXIT`). */
export type QuitState = "meditating" | "interrupted" | "refused";

export interface InventoryItem {
  name: string;
  slot: string | null;
  quantity: number;
}

export interface Encumbrance {
  current: number;
  max: number;
  label: string;
  percent: number;
}

export interface PlayerOnline {
  name: string;
  title: string;
  /** The alignment word `who` shows before the name ("Seedy", "Lawful"); "" for Neutral; absent when not known. */
  word?: string;
  /** A character the server plays (ADR-0031 d3); present only for bots. */
  bot?: true;
}

export interface TimestampedEvent {
  time: number;
  xp?: number;
  gold?: number;
  kill?: boolean;
}

/**
 * A spell in the spellbook (engine `self` push): `heals` = `c <spell>` alone heals you (a HEAL spell of a kind that reaches the
 * caster); `heal` = how much at your level now (engine `spellHeal`; null from an older engine); `attack` = cast at a monster or
 * at the room it starts a fight on itself (engine `spellAttack`), else null.
 */
export interface KnownSpell {
  short: string;
  name: string;
  mana: number;
  heals: boolean;
  attack: "monster" | "room" | null;
  heal: { min: number; max: number } | null;
  /** client-party-support: `c <spell> <player>` reaches another player; `c <spell>` reaches the party; it cures poison; it lasts. */
  onUser?: boolean;
  onParty?: boolean;
  /** client-actions-editor: `c <spell>` alone reaches the caster; `c <spell> <monster>` takes a monster. Absent = an older engine. */
  selfCast?: boolean;
  onMonster?: boolean;
  /** Its effect is negative at your level (glitterdust, song of ugliness): a debuff, never a buff. Absent = no, or an older engine. */
  harmful?: boolean;
  cures?: boolean;
  lasting?: boolean;
  /** It alters a stat (abilities 0x2c-0x31): `train stats` is refused while it is up (stat-train-buff-wait). */
  altersStats?: boolean;
  /** automation-cures-beyond-poison-review (b): it ends a hold (ability 81 FREEDOM); it ends blindness (73 against 107). Absent = no, or an older engine. */
  frees?: boolean;
  clearsSight?: boolean;
  /** nav-caster-safe-defaults: it lasts and lessens the damage you take; the spells you know, by short name, that casting it ends. */
  defends?: boolean;
  ends?: string[];
  /** client-illumination-buffs: it lights the room or the caster's sight (ability 13/14 above 0). Absent = an older engine. */
  lights?: boolean;
  /** client-buffs: the line printed when it wears off (engine `wearOffText`); null = silent, absent = an older engine. */
  wearOff?: string | null;
  /** buff-recast-while-active: the line `st` prints while it is up (engine `statusSpellLine`); null = none, absent = an older engine. */
  upLine?: string | null;
  /**
   * SYS-platform-beta/automation-caster-attack-ladder: an attack spell's landed line to the caster, a template with `%s`/`%d`
   * (engine `castLine`); null = it prints nothing when it lands; absent = not an attack spell, or an older engine.
   */
  castLine?: string | null;
  /** A heal's amount wherever it lands (`heal` is the self-cast one). */
  healAmount?: { min: number; max: number } | null;
}

export interface GameState {
  hp: number;
  maxHp: number;
  ma: number | null;
  maxMa: number | null;
  /** The prompt's pool name: "MA" or "KAI" (engine `formatPrompt`). */
  poolLabel: string | null;
  /** From the engine's `capabilities` message; null until the first one (spec §6.1). */
  caps: Capability[] | null;
  /** From the engine's `serverOptions` message; vanilla until one arrives. */
  serverOptions: ServerOptions;

  characterName: string;
  race: string;
  className: string;
  /** The avatar's look from the engine's `self` (SYS-platform-beta/avatar-compositor); null until the first one. */
  look?: AvatarLook | null;
  /**
   * The last `look <player>` (engine `lookAt`, SYS-platform-beta/avatar-others-look): that player's avatar for the card beside the
   * terminal (look null = a silhouette), the room it was taken in (the card closes on a move) a count that reopens it and when it arrived (ms).
   */
  lookCard?: { name: string; look: AvatarLook | null; room: string | null; n: number; at: number } | null;
  level: number;
  xpTotal: number;
  xpPercent: number;
  xpNeeded: number;
  xpLevelTotal: number;

  roomName: string;
  exits: string[];
  /** Parsed from "Also here:"; only the fallback before the first `occupants` message. */
  monstersInRoom: string[];
  /** From the engine's `occupants` message; null until the first one (spec §6.4). */
  occupants: Occupants | null;
  itemsOnGround: string[];
  /**
   * The room `itemsOnGround` was shown for (SYS-platform-beta/travel-key-detour-live): null from a room display's name line
   * until the prompt that ends it, which follows the engine's `room` push. The room text comes before that push, so for a
   * moment the new room's floor sits beside the old `currentRoomId`; a floor read by room (nav/keyDetour.ts SeenKeys) reads it here.
   */
  floorRoom: string | null;
  currentRoomId: string | null;
  /**
   * The rooms this character has been in, as `map:room` keys, from the engine's `visited` push
   * (SYS-platform-beta/visited-rooms-tracking). The maps name only areas with a visited room (ADR-0021). Empty until the first push.
   */
  visitedRooms: ReadonlySet<string>;

  /** Prompts received: each command's answer ends with one (the loop runner waits on it). */
  prompts: number;

  inCombat: boolean;
  combatTarget: string;
  resting: boolean;
  /** The prompt's "(Meditating)" (engine `restingFlag`), or since the last prompt. */
  meditating: boolean;
  /** The foe's last wound tier word, as the world printed it (`look`), and its rank: 0 mildest .. 6 worst (model/woundTiers.ts). */
  enemyCondition: string | null;
  enemyTier: number | null;
  /** Who `enemyCondition` is about: the look reply's header name; null = not known (SYS-platform-beta/client-enemy-condition-look-attribution). */
  enemyConditionOf: string | null;
  enemyHealthPercent: number | null;

  inventory: InventoryItem[];
  /** The key ring, from the same `i` (engine `_DISPLAY_USERS_KEYS`). */
  keys: InventoryItem[];
  /** How many `i` listings have been read: a new one means `inventory` and `keys` are fresh (nav-loot-limits). */
  inventorySeen: number;
  wealth: string;
  /** Coins carried, in copper, from the engine's `purse` push; null before the first one. */
  copper: number | null;
  /**
   * Sneak as the terminal shows it (`matchers.ts` sneakLine), not the engine's flag: a failed roll looks like
   * success until a move prints no "Sneaking..." (bug 8). Null before any sign.
   */
  sneaking: boolean | null;
  /** The last sneak answer was (`_CAN_SNEAK`: not now); cleared by a later sneak answer or a room change. */
  sneakBlocked: boolean;
  /**
   * SYS-platform-beta/v15-attack-cue: the last line the server tagged as an attack on this character (a live `attack` frame,
   * never a replayed one), as plain text; "" = none. Cleared by the next command the page sends. The Lazarus interface pins it.
   */
  attackLine: string;
  /**
   * v15-attack-cue icon motion (owner s706 pick B): counts the rounds of blows on this character. A tagged live line bumps it
   * when it lands at least `ATTACK_ROUND_GAP_MS` after the last one (web-client streamCore): one combat round's blows arrive
   * in one server tick, rounds are ticks apart (the 5 s ENERGY round). The Lazarus badge swings once per bump. 0 = none yet.
   */
  attackRound: number;
  /** This character's quit, from its lines (`matchers.ts` quitLine); null before any. Interrupted/refused stay until the next quit. */
  quitting: QuitState | null;
  /** The meditation's beats ("." and each "...") since it started: the terminal's own countdown. */
  quitBeats: number;
  /** lines seen (`commands/specialAttack.ts`): the runner then attacks plainly. */
  backstabRefused: number;
  /** Game lines seen (non-blank), and the last few of them: a silent script teleport's own line (`nav/travel.ts` settle). */
  heardCount: number;
  heardTail: readonly string[];
  /**
   * The weapon in hand (`SYS-platform-beta/client-backstab-weapon-swap`): from an `i` listing's
   * (`commands/inventory.ts`), the now-holding line and (`commands/equip.ts`). Null
   * with `weaponKnown` false = not seen yet.
   */
  weapon: string | null;
  weaponKnown: boolean;
  /**
   * SYS-platform-beta/client-buffs: wear-off lines seen, by spell short name (a spell's `wearOff` line, `world/timedEffects.ts`),
   * and the fizzle lines seen, by spell name (the cast's fizzle, `commands/cast*.ts`).
   */
  wornOff: Readonly<Record<string, number>>;
  castFails: Readonly<Record<string, number>>;
  /**
   * SYS-platform-beta/automation-caster-attack-ladder: landed attack-spell casts seen, by lower-cased short name: lines
   * matching a known spell's `castLine`. A fizzle or a resist prints its own line and never counts.
   */
  castLands: Readonly<Record<string, number>>;
  /**
   * SYS-platform-beta/automation-room-spell-ladder: lines seen (`castNoTarget.ts`
   * 2047-2051): a room spell with no valid target left, which ends the game's own recasting.
   */
  roomNoEffect: number;
  /** automation-no-effect-handling: the attacker's weapon lines that say a swing can't work here (`isWeaponNoEffect`). */
  weaponNoEffect: number;
  /** automation-no-effect-handling: the spell lines that say a cast at this monster can't work (`isSpellNoEffect`). */
  spellNoEffect: number;
  /** The wounded-condition lines seen (`look <monster>`): `enemyCondition` is fresh once this passes a mark. */
  conditionLines: number;
  /**
   * SYS-platform-beta/buff-recast-while-active: the lines `st` prints for the active spells, slot by slot (the `self` push's
   * `upLines`); null = no push carried it yet (an older engine).
   */
  upLines: readonly string[] | null;
  /**
   * SYS-platform-beta/buff-strip-server-names: the spell or item effect behind each of `upLines`, in the same order (the `self`
   * push's `upSpells`); null = not pushed (an older engine).
   */
  upSpells: readonly import("@lazarus/protocol/messages").UpSpell[] | null;
  /**
   * The already-cast lines (with the cast-a-spell word) seen (`commands/cast.ts`; the round lock, player+0x6ed&4, granted each
   * energy tick): a cast refused for the round, which neither took nor fizzled.
   */
  castLocks: number;
  /**
   * SYS-platform-beta/v15-bar-live-states: the last cast refusal the client recognises (the already-cast line
   * `castLocks`; the can't-use-that-spell line, `castRefused`) as printed, and the command sent last before it (the
   * press it refused, so the Action Bar key that sent it can show the game's words); null until one, and from the next
   * command sent (StreamCore.sendCommand).
   */
  castRefusal: { line: string; after: string } | null;
  /**
   * SYS-platform-beta/client-illumination-buffs: the too-dark lines (very dark or pitch black)
   * seen (`_CAN_SEE`'s too-dark refusal, engine `commands/look.ts` displayRoom). Never the blind lines.
   */
  tooDark: number;
  /**
   * answers seen (`_CAN_SEE` on ST_BLIND, engine `commands/look.ts` BLIND_LINE): a look that saw nothing
   * (SYS-platform-beta/occupants-dead-permnpc-listed, s645: the Sealed Tomb's mummy breathes blindness).
   */
  blindLooks: number;
  /**
   * SYS-platform-beta/automation-look-silent: silent room reads that told nothing (confused, paralysed, or a room the terminal has
   * not shown): the lists are as old as they were, so a wait that counts by them asks again.
   */
  unreadRooms: number;
  /**
   * SYS-platform-beta/automation-light-late-recast: the room you stand in printed the too-dark line (on arrival or `look`) and
   * no room has been shown with its name since. A too-dark line answering `look <dir>` (another room) never sets it.
   */
  roomDark: boolean;
  /**
   * SYS-platform-beta/automation-carried-light: the carried light the stream last saw lit (engine `commands/light.ts`)
   * until its burn-out line; null = none seen lit this session. Moved here from StreamCore (runner-shared-lamp-line) so the runners read it.
   */
  litLight: string | null;
  /** Casts sent from this client (typed or automation's), by the lower-cased word after `c`/`cast`/`invo`/`invoke`. */
  castsTyped: Record<string, number>;
  /** lines seen, with or without the lead (`commands/cast.ts`). */
  castRefused: number;
  /** lines seen: REST refused while poisoned (engine `commands/rest.ts`). */
  tooSick: number;
  /** lines seen: the slow tick's poison damage (engine `world/playerTicks.ts` poisonTickText, PRF). */
  illLines: number;
  /**
   * SYS-platform-beta/automation-item-use: what `use` said back (engine commands/consume.ts `cmdUse`, cmd_use).
   * `itemEmpty`: the no-uses-left line by lower-cased name; `itemMissing`: the don't-have line by lower-cased
   * typed name; `useRefused`: the refusals that name no item (the must-wear line, the must-ready line, the needs-a-target line).
   */
  itemEmpty: Record<string, number>;
  /**
   * automation-cures-beyond-poison-review (b), owner pick 4a (s686): what each item cures by lower-cased name (`itemCureTable` of
   * nav.json `items`), set by the host when the data loads, kept across connections. Routes the Cure Items list; never shown.
   */
  itemCures: ItemCureTable;
  itemMissing: Record<string, number>;
  useRefused: number;
  /**
   * SYS-platform-beta/automation-item-use-learned-items: the last `use` sent, with the reply counters when it went
   * (`useSentOf`, set by streamCore `sendCommand`); `learnedUse` reads its reply. Null until one is sent.
   */
  useSent: UseSent | null;
  /** lines seen (engine commands/train.ts). */
  statsAltered: number;
  /** GET lines answered as matching no takeable room item (the not-here line). */
  getNoMatch: number;
  /**
   * GET's carry refusals seen, (engine `commands/get.ts`: no free slot or over the
   * weight; the same line answers a buy or a give that won't fit). SYS-platform-beta/automation-get-carry-refusal-retry.
   */
  carryRefused: number;
  /**
   * The player's own swing lines seen while in combat (the hit line with damage, the plain-miss line, the glances-off line, the dodged line, `combat/narration.ts` formatPlayerAttack): a round
   * of the player's attacks has resolved (the backstab opener's swing, client-weapon-swap-live).
   */
  ownSwings: number;
  /** The two-hander-with-shield refusal: how many, and the last one's shield. */
  shieldBlocks: number;
  blockingShield: string | null;
  /** Coins carried by type, from the engine's `purse` push; null before the first one. */
  purse: Purse | null;
  /** `i`'s carried weight and the most the player can carry (the `self` push); null before the first one. */
  weight: Weight | null;
  /**
   * The route planner's door odds (`SYS-platform-beta/nav-door-odds-from-stats`): the Strength and Picklocks `st` prints, from
   * the `self` push; absent before the first one (or from an older engine).
   */
  doorStats?: { str: number; picklocks: number };
  /**
   * The Traps `st` prints (`SYS-platform-beta/nav-trap-search-disarm`), from the `self` push: above 0 a trip searches for and
   * disarms a trap exit before it walks through. Absent before the first push (or from an older engine): treated as none.
   */
  traps?: number;
  /**
   * The Agility the stat screen (`st`) shows, for a jump's odds on a trip (`SYS-platform-beta/nav-sweep-unknown-ability-check`):
   * read from the screen, so absent until the player types `st` this session.
   */
  agility?: number;
  /**
   * The character's lasting sight (`SYS-platform-beta/nav-dark-search-race-sight`, owner s596: sent by the engine, never
   * shown): race, class and gear sight, added to a room's light to judge whether it is too dark. Absent before the first push.
   */
  sight?: number;
  /**
   * The armour, damage resistance and magic resistance `st` prints, and ability 51, from the `self` push, for Travel's Deadly Rooms
   * (`SYS-platform-beta/lethal-warning-ignores-death-hp`). Absent before the first push (or from an older engine): none counted.
   */
  guard?: { ac?: number; dr: number; magicRes: number; antiMagic?: true };
  /**
   * SYS-platform-beta/chat-fixed-channel-tabs: the character's gang from the `self` push (what `who` shows on the player's own
   * row); null = in no gang. Absent until the first push. The chat pane shows its Gang tab only while it is set.
   */
  gang?: string | null;
  /** The spellbook, from the engine's `self` push (nav-engine-push); null until the first one. */
  spells: KnownSpell[] | null;
  /** How many of this socket's lines the engine has finished (`done`, nav-runner-sync). */
  linesDone: number;
  /** How many times a dropped link was resumed on a new socket: `linesDone` then counts the old socket's lines as finished, answered or not. */
  relinks: number;
  encumbrance: Encumbrance | null;

  playersOnline: PlayerOnline[];
  /** Party-channel `wait` signals not yet followed by `resume`: when each sender's came, by lower-cased given name (client-party-protocol). */
  /** party-auto-aid-dark-mark-lapse: the last `down` party signal from each member who dropped from us (lower-cased given name -> game clock). */
  downPings: Readonly<Record<string, number>>;
  /** party-auto-aid-reinvite-after-long-down: the last `up` party signal from each member who dropped from us (lower-cased given name -> game clock). */
  upPings: Readonly<Record<string, number>>;
  /** party-rejoin-after-drop: each member's last `heavy` party signal (lower-cased given name), its state, when, how many came, and with `lost` the member's own room. */
  heavyCalls: Readonly<Record<string, { state: HeavyState; at: number; count: number; room?: string }>>;
  /** party-leader-down-member-behind: each leader's last `leader` party signal (lower-cased given name), and how many came. */
  leaderCalls: Readonly<Record<string, { state: LeaderState; count: number }>>;
  /** party-member-bank-request: each sender's last `bank` party signal (lower-cased given name): a member's ask, or the leader's refusal. */
  bankCalls: Readonly<Record<string, BankCall>>;
  /**
   * automation-cures-beyond-poison-review (ADR-0032 amendment, owner s686): each member's last `ail` (lower-cased given name): held
   * and/or blind now, and whether its client cures itself. A member that is neither is not kept.
   */
  partyAils: Readonly<Record<string, PartyAil>>;
  /**
   * way-round-every-trip (ADR-0032 amendment, owner s851): the monsters deadly to each member, as its own client told this leader, by
   * lower-cased given name. Only members in the party now are kept (`keepDeadly`), so a list is never used after its sender left.
   */
  partyDeadly: Readonly<Record<string, DeadlyMonsters>>;
  /** The leader's `cure` asks to this client, by lower-cased sender: whom to cure of what, when, and how many came. */
  cureAsks: Readonly<Record<string, CureAsk>>;
  /** party-door-assist (ADR-0032 amendment, owner s694): each party sender's last `door` signal, by lower-cased given name. */
  doorCalls: Readonly<Record<string, DoorCallRec>>;
  /** party-trap-assist (ADR-0032 amendment, owner s736): each party sender's last `trap` signal, by lower-cased given name. */
  trapCalls: Readonly<Record<string, TrapCallRec>>;
  /** party-typed-exits (ADR-0032 amendment, owner 2026-12-15): each party sender's last `exit` signal, by lower-cased given name. */
  exitCalls: Readonly<Record<string, ExitCallRec>>;
  /** party-search-assist (ADR-0032 amendment, owner s796): each party sender's last `search` signal, by lower-cased given name. */
  searchCalls: Readonly<Record<string, SearchCallRec>>;
  partyWaits: Readonly<Record<string, number>>;
  /** party-hold-top-up-loop: each member's last `resume` (lower-cased given name -> game clock): its rest since then holds no one. */
  partyResumes: Readonly<Record<string, number>>;
  /** loop-stats-party-follows-leader: each sender's last `loop` signal (lower-cased given name -> game clock): a new loop started. */
  loopStarts: Readonly<Record<string, number>>;
  /**
   * SYS-platform-beta/party-coin-split: party-channel `share` signals seen, by lower-cased sender (the leader's lap-end call), and the coins
   * this character picked up (the picked-up line with a coin pile), by currency. Coins given by SHARE or GIVE are not pickups.
   */
  shareCalls: Readonly<Record<string, number>>;
  /** SYS-platform-beta/automation-light-party-ask: party-channel `light` signals seen, by lower-cased sender (a member asks for light). */
  lightCalls: Readonly<Record<string, number>>;
  /**
   * SYS-platform-beta/party-buff-reports: each member's last party-channel `buffs` report (the lines its own `st` shows for its
   * active spells) and when it came, by lower-cased sender. Absent = that member never reported (not on the channel).
   */
  partyBuffs: Readonly<Record<string, { up: readonly string[]; at: number; names?: Readonly<Record<string, readonly string[]>>; named?: readonly string[]; heals?: true;
      frees?: true; clearsSight?: true; gave?: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> }>>;
  /**
   * SYS-platform-beta/party-buff-names-from-casts: which spell put an `st` line on whom, learned from the cast lines this client
   * was shown (`nav/buffSources.ts`): "self" or a lower-cased given name -> line -> short name. A claim, checked where shown.
   */
  buffSources: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;
  coinsPickedUp: Readonly<Partial<Record<Denomination, number>>>;
  /**
   * SYS-platform-beta/party-level-trip: `train` requests seen (a count and the level asked about), bare `train` go signals
   * and `trained` replies, by lower-cased sender; and the untrained levels this character's experience covers (the `exp`
   * push's `banked`, 0 = can't train yet).
   */
  trainCalls: Readonly<Record<string, { count: number; level: number | null; at?: number | null }>>;
  trainedCalls: Readonly<Record<string, number>>;
  /**
   * SYS-platform-beta/party-auto-aid-downed-leaves-party: the drop line seen (anyone's), and the follow-invite line, each by lower-cased given name. A downed member leaves every `party` push, so these say so.
   */
  playerDrops: Readonly<Record<string, number>>;
  invitesReceived: Readonly<Record<string, number>>;
  /**
   * SYS-platform-beta/automation-party-vanish: the game-wide quit and hang-up lines seen, and the let-go line
   *  to this follower, each by lower-cased given name; and the party-follow moves seen, with the last one's direction word.
   */
  leftGame: Readonly<Record<string, number>>;
  letGo: Readonly<Record<string, number>>;
  /** SYS-platform-beta/left-party-invited-back: UNINVITE's done line this character saw, by the member's lower-cased given name. */
  kicked: Readonly<Record<string, number>>;
  followMoves: { n: number; dir: string };
  /** SYS-platform-beta/party-rejoin-after-drop: lines seen (a follower over 100% falls out at the leader's move). */
  heavyMoves: number;
  /**
   * SYS-platform-beta/automation-cure-blind-held (owner s648): lines seen (held, ability 74
   * a held follower falls out at the leader's move, engine commands/move.ts), and the hold's wear-off lines seen (`HOLD_END_LINES`).
   */
  heldMoves: number;
  freedLines: number;
  /**
   * automation-cure-blind-held: blind (ST_BLIND, ability 107). (a look or the room display) sets it; the sight-restored line (msg 8534) or a room shown with its name clears it, since the wear-off line can be missed.
   */
  blind: boolean;
  /**
   * SYS-platform-beta/automation-cannot-act-hold: an ability-71 refusal (`CANNOT_ACT_LINES`) ate the last command. Its wear-off
   * (`CAN_ACT_LINES`, or a hold's end), a room shown with its name, (a look went through) or any line that finished unrefused clears it.
   */
  cannotAct: boolean;
  /** How many such refusals the game has said: a line finished with none since the one before went through (`StreamCore`, `done`). */
  refusals: number;
  /** The last lines so refused, by number (as `linesDone` counts them): the last `REFUSED_LINES_KEPT`. */
  refusedLines: readonly number[];
  /**
   * SYS-platform-beta/automation-fear-refusal: the fear refusal (role `afraid`, ST2_AFRAID: every attack and cast is refused while it
   * lasts). Its wear-off (role `fearEnd`) or a fight that starts clears it.
   */
  afraid: boolean;
  /** SYS-platform-beta/party-toll-funds: each sender's last `needs` / `ready` / `short` signal and how many it has sent, by lower-cased sender. */
  fundCalls: Readonly<Record<string, FundCall>>;
  xpBanked: number;
  /** The `? exp` table read so far, level -> the total experience it needs (model/stream/expTable.ts, vellum-gap-exp-time-to-level). */
  expTable: Readonly<Record<number, number>>;
  /** The travel party, from the engine's `party` push (client-group-panel); null before the first one. */
  party: Party | null;

  sessionXp: number;
  sessionKills: number;
  /**
   * The last kill (the experience-gain line): its `sessionKills` count, the monster fought, and the room
   * (SYS-platform-beta/travel-key-detour: a key that then shows on that floor is credited to it). Null before one.
   */
  lastKill: { n: number; monster: string; room: string | null } | null;
  sessionStartTime: number;
  sessionDamageDealt: number;
  sessionDamageTaken: number;
  /**
   * Who struck the last blow that hurt the player, as the game's line names them (a monster's name with its article, or a player's name): an occupant of the room found in a damage-to-you line (SYS-platform-beta/offline-killer-line). "" until one lands.
   */
  lastHitBy: string;
  /**
   * A monster's line since the last prompt that may be a blow the client can't read: it names the monster and "you" but no
   * damage (a grip-attack line, line 1), or names damage but no "you" (a shaman's force-bolt line, line 1, with damage). "" when none. The next prompt's HP drop decides it
   * (SYS-platform-beta/client-hit-lines-unreadable).
   */
  unreadBlowBy: string;
  /** Lines at the player from a monster no list here shows, and the last one's name (`matchers.ts` unseenBlow). */
  unseenBlows: number;
  unseenAttacker: string;
  /**
   * The biggest single blow each monster has landed on the player this session, by its lower-cased name ("cave bear": 18).
   * A bot runs before its HP falls to one more such blow (`CombatSettings.runBeforeHardestHit`, owner s510,
   * SYS-platform-beta/bots-l2-cave-bear-deaths).
   */
  hardestHits: Readonly<Record<string, number>>;
  /**
   * Blow lines at the player (a hit, a miss, a dodge) from a monster the room lists, and the last one's list entry
   * (`matchers.ts` blowFrom; SYS-platform-beta/autocombat-fight-back-below-run).
   */
  strikes: number;
  struckBy: string;
  /** `sessionDamageTaken` and `hp` at the last prompt: an HP drop past the damage counted since then is an unread blow. */
  promptDamage: number;
  promptHp: number | null;
  /**
   * Attacks on the player by another player seen so far, and the last attacker's name as the room lists it
   * (`matchers.ts` `playerAttacker`; SYS-platform-beta/offline-pvp-response). A runner answers an attack; it never opens one.
   */
  playerAttacks: number;
  lastPlayerAttacker: string;
  sessionHitsDealt: number;
  sessionHitsTaken: number;
  sessionDodges: number;
  sessionCrits: number;
  sessionBestHit: number;
  sessionDeaths: number;
  /** The room (`map:room`) and its name when last arrived: where the drop is (client death recovery). */
  deathRoom: string | null;
  deathRoomName: string;
  /** Coins picked up this session in gold, with the party's shares (SHARE) received added and given taken off; never below 0. */
  sessionGoldGain: number;
  /** The same coins as copper, and items picked up by lower-case name (loop yield records, `SYS-platform-beta/loop-yield-stats`). */
  sessionCopper: number;
  sessionLoot: Readonly<Record<string, number>>;
  /** Copper a shop quoted this character per item (lower-cased name), from its APPRAISE and SELL lines this session. */
  priceQuotes: Readonly<Record<string, number>>;
  /** The engine's `drops` answer (LOOPDROPS data): drops per lower-case monster name; empty until one arrives. */
  loopDrops: Readonly<Record<string, { item: string; chance: number }[]>>;
  /** The same rows by monster record number (decimal string), where the engine answered by id (loop-drops-same-name-monsters). */
  loopDropsById: Readonly<Record<string, { item: string; chance: number }[]>>;
  /** The engine's `deaths` answer (the Deaths section): this character's deaths, newest first; null until one arrives. */
  deaths: readonly import("../deaths/deaths.js").DeathEntry[] | null;
  /**
   * SYS-platform-beta/v15-pack-item-numbers-screen: the engine's `packNumbers` frame, sent while the Pack asks for it (weight,
   * refusal and checked `st` changes per item in the pack); null until one arrives.
   */
  packNumbers: readonly import("@lazarus/protocol/messages").PackItemNumbers[] | null;
  /**
   * SYS-platform-beta/v15-pack-frame: the engine's `pack` frame, what `i` prints as data (coins, items with their slot tag, keys,
   * wealth, encumbrance), sent while the Pack is open and on change; null until one arrives.
   */
  pack: Omit<import("@lazarus/protocol/messages").PackMessage, "type"> | null;
  /**
   * SYS-platform-beta/v15-statsheet-frame: the engine's `statSheet` frame, what the last `st` printed as data (figures, red marks,
   * the lines under it); null until one arrives.
   */
  statSheet: Omit<import("@lazarus/protocol/messages").StatSheetMessage, "type"> | null;
  /**
   * SYS-platform-beta/v15-bank-frame: the engine's `bankBook` frame, the book(s) the last `bankbook` printed as data (bank name and
   * number, balance in copper); null until one arrives (deposit / withdraw send none).
   */
  bankBook: Omit<import("@lazarus/protocol/messages").BankBookMessage, "type"> | null;
  /**
   * SYS-platform-beta/v15-spellbook-screen: the engine's `spellBook` frame, what the last `spells` / `powers` printed as data
   * (level, cost, short name, name per row, in the printed order); null until one arrives.
   */
  spellBook: Omit<import("@lazarus/protocol/messages").SpellBookMessage, "type"> | null;
  /**
   * SYS-platform-beta/v15-shop-screen: the engine's `shop` frame, what the last `list` printed as data, with the room it was
   * printed in (`currentRoomId` then), so the Shop screen can tell a list from another room; null until one arrives.
   */
  shopList: (Omit<import("@lazarus/protocol/messages").ShopMessage, "type"> & { roomId: string | null }) | null;
  /**
   * SYS-platform-beta/v15-shop-screen: the prices `appraise` printed in the room the last one was printed in (`roomId`), newest
   * per item; an appraisal in another room starts the list afresh. Empty until one arrives.
   */
  appraisals: { roomId: string | null; item: string; value: number; currency: string }[];
  /**
   * SYS-platform-beta/lazarus-buy-sell-parity: what the game last printed to this player for a `buy`, `sell` or `appraise` in a
   * shop (a sale, a price or a refusal; printed lines joined by "\n"), with the room it was said in; null until one arrives and
   * again on leaving that room. The Shop shows it there under Shopkeeper Said.
   */
  shopSaid: { roomId: string | null; line: string } | null;
  sessionWealthSnapshots: number[];
  /** The last `bankbook` balance read in a bank (copper), counted so a fresh reading is told apart (party-toll-funds-partial-bank). */
  bankDeposit: { copper: number; count: number } | null;
  sessionEvents: TimestampedEvent[];
}

/** The refused lines kept (`GameState.refusedLines`): a runner reads them each step, with a line or two of its own open. */
// cap: internal far more lines than are ever answered between two steps
export const REFUSED_LINES_KEPT = 20;

export function createInitialState(): GameState {
  return {
    hp: 0,
    maxHp: 0,
    ma: null,
    maxMa: null,
    poolLabel: null,
    caps: null,
    serverOptions: VANILLA_SERVER_OPTIONS,

    characterName: "",
    race: "",
    className: "",
    level: 0,
    xpTotal: 0,
    xpPercent: 0,
    xpNeeded: 0,
    xpLevelTotal: 0,

    roomName: "",
    exits: [],
    monstersInRoom: [],
    occupants: null,
    itemsOnGround: [],
    floorRoom: null,
    currentRoomId: null,
    visitedRooms: new Set(),

    prompts: 0,

    inCombat: false,
    combatTarget: "",
    resting: false,
    meditating: false,
    enemyCondition: null,
    enemyTier: null,
    enemyConditionOf: null,
    enemyHealthPercent: null,

    inventory: [],
    keys: [],
    inventorySeen: 0,
    wealth: "",
    copper: null,
    sneaking: null,
    sneakBlocked: false,
    attackLine: "",
    attackRound: 0,
    quitting: null,
    quitBeats: 0,
    backstabRefused: 0,
    heardCount: 0,
    heardTail: [],
    weapon: null,
    weaponKnown: false,
    wornOff: {},
    castFails: {},
    castLands: {},
    roomNoEffect: 0,
    weaponNoEffect: 0,
    spellNoEffect: 0,
    conditionLines: 0,
    upLines: null,
    upSpells: null,
    castLocks: 0,
    castRefusal: null,
    tooDark: 0,
    blindLooks: 0,
    unreadRooms: 0,
    roomDark: false,
    litLight: null,
    castsTyped: {},
    castRefused: 0,
    tooSick: 0,
    illLines: 0,
    itemEmpty: {},
    itemCures: {},
    itemMissing: {},
    useRefused: 0,
    useSent: null,
    statsAltered: 0,
    getNoMatch: 0,
    carryRefused: 0,
    ownSwings: 0,
    shieldBlocks: 0,
    blockingShield: null,
    purse: null,
    weight: null,
    linesDone: 0,
    relinks: 0,
    spells: null,
    encumbrance: null,

    playersOnline: [],
    party: null,
    downPings: {},
    upPings: {},
    heavyCalls: {},
    leaderCalls: {},
    bankCalls: {},
    partyAils: {},
    partyDeadly: {},
    cureAsks: {},
    doorCalls: {},
    trapCalls: {},
    exitCalls: {},
    searchCalls: {},
    partyWaits: {},
    partyResumes: {},
    loopStarts: {},
    shareCalls: {},
    lightCalls: {},
    partyBuffs: {},
    buffSources: {},
    coinsPickedUp: {},
    trainCalls: {},
    trainedCalls: {},
    playerDrops: {},
    invitesReceived: {},
    heavyMoves: 0,
    heldMoves: 0,
    leftGame: {},
    letGo: {},
    kicked: {},
    followMoves: { n: 0, dir: "" },
    freedLines: 0,
    blind: false,
    cannotAct: false,
    refusals: 0,
    refusedLines: [],
    afraid: false,
    fundCalls: {},
    xpBanked: 0,
    expTable: {},

    sessionXp: 0,
    sessionKills: 0,
    lastKill: null,
    sessionStartTime: gameNow(),
    sessionDamageDealt: 0,
    sessionDamageTaken: 0,
    lastHitBy: "",
    unreadBlowBy: "",
    unseenBlows: 0,
    unseenAttacker: "",
    hardestHits: {},
    strikes: 0,
    struckBy: "",
    promptDamage: 0,
    promptHp: null,
    playerAttacks: 0,
    lastPlayerAttacker: "",
    sessionHitsDealt: 0,
    sessionHitsTaken: 0,
    sessionDodges: 0,
    sessionCrits: 0,
    sessionBestHit: 0,
    sessionDeaths: 0,
    deathRoom: null,
    deathRoomName: "",
    sessionGoldGain: 0,
    sessionCopper: 0,
    sessionLoot: {},
    priceQuotes: {},
    loopDrops: {},
    loopDropsById: {},
    deaths: null,
    packNumbers: null,
    pack: null,
    statSheet: null,
    bankBook: null,
    spellBook: null,
    shopList: null,
    appraisals: [],
    shopSaid: null,
    sessionWealthSnapshots: [],
    bankDeposit: null,
    sessionEvents: [],
  };
}
