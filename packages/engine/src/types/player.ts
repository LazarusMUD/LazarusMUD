import type { AttackType } from "./common.js";
import type { VisitedRooms } from "../player/visitedRooms.js";
import type {
  ClassId,
  Direction,
  Gender,
  ItemId,
  PrimaryStats,
  RaceId,
  RoomCoords,
  SpellId,
} from "./common.js";

export interface TrailEntry {
  room: RoomCoords;
  /** -1 = a teleport hop (no exit of `room` leads on). */
  direction: Direction | -1;
}

/** `[ability id, the spell record's value]`; value 0 = the slot's power. */
export type SpellGift = readonly [id: number, value: number];

export interface ActiveSpell {
  spellId: SpellId;
  power: number;
  duration: number;
  /**
   * The lasting writes this slot made (world/spellGave.ts), so its end takes off what it gave even when the spell was edited
   * meanwhile. Absent = a save from before the field: the end reads the spell's record. Never changed in place.
   */
  gave?: readonly SpellGift[];
}

/** One player-tile ability grant slot (`player+0x722` id / `+0x75e` value). Id 0 = empty. */
export interface GrantSlot {
  id: number;
  value: number;
}
/** The grant table's size (`player+0x722`, 30 words; v2.c `local_30 < 0x1e`). */
export const GRANT_SLOTS = 30;

export interface ItemInstance {
  templateId: ItemId;
  charges: number;
  /**
   * While equipped (weapon / equipment[]): the inventory slot the item came from. The DLL never
   * moves a worn item — the equip slots only name its id, the item stays in its carry slot
   * (`player[0xd6+slot*4]`) — so lookups walk worn and carried items in one slot order
   * (`_FIND_ITEM_IN_INVENTORY`). The engine keeps the slot reserved instead (commands/items.ts).
   */
  slot?: number;
  /**
   * Floor lists only (world/roomContents.ts): this copy is an extra copy (`itemcounts`) of the slot listed just before it,
   * when that slot is CHARGED or `ownSlot`. `add_item_to_room` stacks an uncharged copy onto any slot of its item
   * so a charged slot can hold extras; the first uncharged slot's copies are found by id, unmarked.
   */
  stacked?: true;
  /**
   * Floor lists only: this uncharged copy starts its own slot although an earlier slot holds the same item uncharged
   * (shipped room data does this, SYS-data-extraction/room-slot-positions).
   */
  ownSlot?: true;
}

export interface Player {
  id: number;
  accountId: number;
  /**
   * The vanilla user-id: the character slot (`char_slots.id`) whose record outlives the character (kept exp, evil points,
   * permanent settings, bankbooks, a gang shop's stocker; ADR-0024 §7). Unset only on a record from before slots and in
   * tests, where the account stands in (`userKey`).
   */
  userId?: number;
  name: string;
  raceId: RaceId;
  classId: ClassId;
  gender: Gender;
  level: number;
  /** `plr->title` in memory (player/titles.ts refreshTitle: login, train); unset = computed live. Not persisted (load_player rebuilds it). */
  title?: string;
  xp: number;
  /** The DLL's `expbil` while `exprem` >= 1e9 (quest-131 take-back); absent = normalised. player/xpPair.ts, SYS-stealth/convert-abilities-xp-split. */
  xpSplit?: number;
  xpOverflow: number;

  naturalStats: PrimaryStats;
  stats: PrimaryStats;
  statPointsRemaining: number;

  hp: number;
  maxHp: number;
  /**
   * Poison strength (DLL player+0xbe), set by ability 19 (a monster cast, combat/monsterHitSpell.ts F-156; a script
   * cast, commands/castNoTarget.ts). Read by the slow tick (world/playerTicks.ts), REST and MEDITATE
   * ("too sick") and the party statline "P". Saved with the record (`players.poison`): no quit or hangup path clears
   * +0xbe (live 2026-10-15, SYS-status-effects/persistence).
   */
  poison?: number;
  /**
   * +0x6FE `arenahp`: the HP a colliseum death save restores. `set_user_location` writes it on a move that records
   * history from a non-type-5 room into a type-5 room while `arenasafe` is on; `check_kill_user` reads it. A record field
   * (saved as `players.arena_hp`). Absent = 0 (a fresh record).
   */
  arenaHp?: number;
  /** +0xce / +0xd0, the food and drink counters (`init_new_player` 1000; EAT / DRINK of an item that did nothing +1, the slow tick -1, spell handlers 15 / 16 add; no reader in 1.11p). Absent = untouched (1000 where EAT / DRINK / the tick count from it). */
  hunger?: number;
  thirst?: number;
  /** @deprecated Legacy, read by nothing and never kept current: the mana / kai is `sp` / `maxSp` (+0x5f7 / +0x5f5). Kept only for the DB column. */
  ma: number;
  /** @deprecated See `ma`. */
  maxMa: number;
  sp: number;
  maxSp: number;
  spRegen: number;
  energy: number;
  maxEnergy: number;

  accuracy: number;
  dodge: number;
  perception: number;
  stealth: number;
  thievery: number;
  tracking: number;
  picklocks: number;
  traps: number;
  disarmTraps: number;
  martialArts: number;
  spellAccuracy: number;
  spellcasting: number;
  critBase: number;
  // F-033: +damage from worn gear (DLL nPlusMinDamage/nPlusMaxDamage = item
  // abilities 1/4). Added to BOTH weapon and martial attack damage in fighter.ts.
  plusMinDamage: number;
  plusMaxDamage: number;
  // Combat crit CHANCE base (player[0x79B]) = aggregated "Crits" ability (id 58)
  // from class/race/worn gear. Distinct from critBase (0x6fd, the combat/martial-
  // arts rating). F-032: combat used critBase by mistake. This field is only the
  // innate/gear component (Mystic/Ninja class +10, Dark-Elf race +1, crit items);
  // the Quick & Deadly bonus added in fighter.ts lets any class crit at higher
  // level/AGI/weapon-speed, so this being 0 does NOT mean "never crits".
  critChance: number;
  encumbrance: number;
  maxEncumbrance: number;
  /**
   * The cached STR-only capacity (`maxwgt`, player+0xb2), written by `calculate_secondary_stats` only. `get_max_weight`
   *  applies ability 96 to it live, so `updateEncumbrance` re-derives `maxEncumbrance` from it.
   */
  maxWeightBase?: number;
  armorClass: number;
  absorption: number;

  weapon: ItemInstance | null;
  equipment: (ItemInstance | null)[];
  inventory: (ItemInstance | null)[];
  /** Type-7 items (keys) live here, never in a carry slot (`_ADD_ITEM_TO_INVENTORY`). */
  keyRing?: (ItemInstance | null)[];
  spellbook: (SpellId | null)[];
  activeSpells: (ActiveSpell | null)[];

  room: RoomCoords;

  copper: number;
  silver: number;
  gold: number;
  platinum: number;
  runic: number;

  alignment: number;
  evilPoints: number;
  // F-100: the evil-warnings flag (DLL player+0x6ed bit 0x10). Set at creation
  // (`_CREATE_PLAYER` `field_0x6ed |= 0x10`), so it defaults ON. While ON,
  // `_ADD_EVIL_POINTS` Branch A refuses every evil action ("...turn off your
  // evil warnings."); `SET WARNING OFF` clears it. Persisted (evil_warnings col).
  evilWarnings: boolean;
  lives: number;
  initialHpModifier: number;

  /** Follow target, DLL player+0x69c (0xffff = none). Transient. */
  leaderId: number | null;
  /**
   * Not a DLL field: the leader this player was following when the game let go of the follow because HP fell below 1
   * (`pollFollower`, `_FAST_UPDATE_CHARACTER`). The party channel's `down` route (ADR-0032 amendment, owner
   * s541, net/partySignal.ts). Cleared by a FOLLOW/JOIN and by `leaveParty` (death, logoff). Transient, server-only.
   */
  droppedFrom?: number | null;
  /**
   * Not a DLL field: the leader this player follows, or last followed, until the follow ends by choice. The party channel's `heavy`
   * route (ADR-0032 amendments, owner s629, s847, s849; net/partySignal.ts), and never told to the player. Set by every follow
   * (FOLLOW/JOIN, a restart's rejoin), so whatever ends a follow counts as lost, except where this is cleared: the member's LEAVE or
   * FOLLOW alone, the leader's UNINVITE or DISBAND PARTY, and a death or logoff of either (`leaveParty`). Transient, server-only.
   */
  lostFrom?: number | null;
  /**
   * Not a DLL field: the leader this player was following when that leader's own knock-down broke the party up
   * (`check_kill_user` -> `stop_following(unum, -1)`, commands/party.ts `dropParty`). The players who hold a
   * leader here are the list the party channel's `leader` route goes to (ADR-0032 amendment, owner s842, net/partySignal.ts).
   * Cleared by this player's FOLLOW/JOIN, death or logoff, and by that leader's. Transient, server-only.
   */
  leaderDropped?: number | null;
  /**
   * The five group slots, DLL player+0x69f..0x6a8 (`_ADD_TO_GROUP` fills the first empty one):
   * everyone invited or joined, meshed so each member lists all the others. Empty slots are -1;
   * a short array is padded (commands/party.ts `slots`). Transient.
   */
  partyMembers: number[];
  /** Gossip off, DLL player+0x7b7&2 (saved, record +0x69). Bare `gossip` toggles it. */
  gossipOff?: boolean;
  /** Auction off, DLL player+0x7b7&4 (saved). Bare `auction` toggles it. */
  auctionOff?: boolean;
  /** Brief display mode, DLL player+0x5e7 == 0 (saved, record +0x45; created 1 = verbose). */
  brief?: boolean;
  /** Not vanilla: the character has seen the Discord relay's one-time notice (commands/gossipRelay.ts; saved in chat_prefs). */
  discordNoticeSeen?: boolean;
  /**
   * Platform state, not game content (SYS-platform-beta/visited-rooms-tracking): the rooms this character has been in, for the
   * client's map labels. Marked when the terminal shows the room (`Session.roomViewed`), loaded at sign-in, saved in its own table when changed.
   */
  visited?: VisitedRooms;
  /**
   * SET preferences (SYS-preferences/toggles; `_CMD_SET`, defaults `player/prefs.ts`). All saved
   * (`players.pref_bits` + columns). Optional so partial player literals read the creation default (`?? PREF_DEFAULTS`).
   * Readers wired (SYS-preferences/toggles): `refuseGifts` (give.ts, party.ts SHARE), `telepathBlocked` + `maxPages`
   * (chat.ts WHISPER), `followBlind` (move.ts), `briefResponses` (server.ts say/yell, talk.ts), `entrancesBlocked`
   * (net/lifecycle.ts `tellGame`, hangup, train.ts), `technicalStyle` (who.ts), `messageLevel` (`_TELL_ROOM` levels,
   * player/prefs.ts `hearsRoomLine`), `maxGossip`/`maxAuction` (chat.ts quota). Still stored-only: `interrupt` (PvP,
   * frozen), `gang` (no gangs), `palette`, `keep` (outside this pass); `pagingOk` is toggled by `page` / `set page`.
   */
  /** +0x6d2: paging Ok (created 1). Bare `page` and `set page` toggle it. */
  pagingOk?: boolean;
  /** +0x6ec / +0x6ef / +0x6f0: max pages (telepaths) / gossips / auctions per window (created 3, SET clamps 255). */
  maxPages?: number;
  maxGossip?: number;
  maxAuction?: number;
  /** +0x6ed & 0x01 `set follow`: show only the fact of moving when following (Blind). */
  followBlind?: boolean;
  /** +0x6ed & 0x02 `set interrupt`: PVP combat interrupts typing and output. */
  pvpInterrupt?: boolean;
  /** +0x6ed & 0x08 `set receive`: refuse gifts (give.ts consumer owed, SYS-preferences/toggles). */
  refuseGifts?: boolean;
  /** +0x6ed & 0x20 `set telepath`: block incoming telepaths. */
  telepathBlocked?: boolean;
  /**
   * The FORGET list (per-slot +0x90 chain, newest first; commands/chat.ts `forgetCommand`). Session-only: `_CLEAR_FORGET_LIST`
   * empties it at logoff and hangup (`_LJNGAME_LOFROU` / `_HUPROU`); never saved.
   */
  forgetList?: string[];
  /** +0x6ed & 0x100 `set responses`: brief talking responses. */
  briefResponses?: boolean;
  /** +0x6ed & 0x400 `set keep`: keep some experience on death/reroll (created on). */
  keepExp?: boolean;
  /** +0x6ed & 0x800 `set style`: technical (not fantasy) style messages. */
  technicalStyle?: boolean;
  /** +0x6ed & 0x200 `action off` (commands/actionList.ts): no DLL reader, kept in memory only. */
  actionsOff?: boolean;
  /** +0x7b7 & 0x01 `set entrances`: block the game-wide entrance and exit broadcasts. */
  entrancesBlocked?: boolean;
  /** +0x7b7 & 0x08 `set gang`: restrict the gang list to online members. */
  gangOnlineOnly?: boolean;
  /** +0x70b `set messages`: 0 High, 0x0a Medium, 0x14 Low. */
  messageLevel?: number;
  /** +0x7b4 `set palette` 0..3. */
  palette?: number;
  /** +0x5e8 broadcast channel (created 0; no SET writer). */
  broadcastChannel?: number;
  /** `_TELL_GAME` gossip/auction rate counters (+0x6f1/+0x6f2, max +0x6ef/+0x6f0 = 3); MEDIUM tick zeroes. */
  gossipCount?: number;
  auctionCount?: number;
  /** Telepath receive counter +0x6eb (limit +0x6ec = 3); MEDIUM tick zeroes. */
  telepathCount?: number;
  /** Telepaths from accounts this player ignores, this window: they limit only those senders (SYS-platform-beta/chat-ignore-player). */
  ignoredTelepaths?: number;
  /** The host's ignore list and mute (commands/chatRules.ts); set at entry, never saved with the character. */
  chatRules?: import("../commands/chatRules.js").PlayerChatRules;
  /** Party rank, DLL player+0x69e: 0 mid (fresh), 1 front, 2 back (`_CHANGE_USER_RANK`). Transient. */
  partyRank?: 0 | 1 | 2;

  /**
   * player+0x6b9 gang[20]: the gang's name as JOIN / CREATE copied it ("" = no gang). Membership is this name, never an id;
   * the record is found by its upper-cased key (world/gangs.ts, SYS-gangs/store-and-flags).
   */
  gang: string;
  /** +0x7b7 & 0x100 PF_LIEUTENANT (PROMOTE; cleared by DEMOTE and every removal). */
  gangLieutenant?: boolean;
  /** +0x7b7 & 0x200 PF_PROMOTED / 0x400 PF_DEMOTED: an offline PROMOTE / DEMOTE, reported at the next login. */
  gangPromoted?: boolean;
  gangDemoted?: boolean;
  /** +0x7b7 & 0x4000 PF_SOLDDEED: sold (or appraised) a deed at the deed shop; the deed shop then refuses a BUY (reason 7). The
   *  nightly cleanup clears it for everyone (SYS-gangs/ganghouse-cleanup). */
  soldDeed?: boolean;

  resting: boolean;
  meditating: boolean;
  /** Fast-cycle rest counter (DLL player+0x79a, `resttick`, 0..20). REST zeroes it every time. Transient. */
  restTick?: number;
  /** Fast-cycle meditate counter (DLL player+0x7cd, `medtick`, 0..14). MEDITATE zeroes it every time. Transient. */
  medTick?: number;
  hidden: boolean;
  // F-112: SNEAK's flag (DLL 0x6e2&4), DISTINCT from `hidden` (HIDE's 0x5ec). A
  // transient one-move primer: set by a successful `sneak`, CONSUMED by the next
  // move (suppresses that move's leave/arrive broadcasts via the DLL's quiet
  // perception check). Not persisted — resets false each login like `hidden`.
  sneaking: boolean;
  /** ST_SEARCHED: this player's SEARCH found a hidden item in his room, so he counts in its `searchers` (world/hiddenSearch.ts). Transient. */
  searched?: boolean;
  /**
   * DLL `player+0x6e2 & 0x40`: set by every committed move (`_MOVE_USER`, and its siblings), cleared by
   * the ENERGY and MEDIUM character ticks. While set, the FAST-tick chase does not roll
   * (`world/pursuit.ts`). Transient.
   */
  movedSinceTick?: boolean;
  silenced: boolean;
  stunned: boolean;
  stunCounter: number;
  aided: boolean;
  // F-097: the per-round "one cast per ENERGY tick" allowance (DLL player+0x6ed
  // bit 0x04). GRANTED to every connected player each ENERGY tick by
  // `_BACKGROUND_ENERGY`, after the round's passes (combat/offGuard.ts), and
  // CONSUMED by a known+affordable cast attempt (success OR fizzle). When already
  // consumed this round, `cast`/`invoke` refuse with "You have already cast a spell
  // this round!". Defaults true so the first cast after login is allowed (oracle-
  // confirmed). Not persisted; re-granted within one tick anyway.
  castAvailableThisRound: boolean;

  hasQuickness: boolean;
  hasSlowness: boolean;
  // Ability 74 (HoldPerson) -> DLL player[0x7ae]|0x20 (24-entry ability-effect table,
  // mechanics/abilities.md). `_CMD_MOVE` refuses every move while it is set (the stuck line). Baked from the accumulated ability map like hasSlowness.
  held?: boolean;
  // Ability 60 -> DLL player[0x7ae]|0x80 (the same table). `_CMD_CAST` refuses with
  // while it is set; the attack side is SYS-melee-combat/afraid-gate. Baked from the accumulated ability map like held.
  afraid?: boolean;
  // Ability 107 Blind User -> DLL player[0x6e2] & 0x1000 (ST_BLIND, update_dynamic_with_ability:1106; the same 24-entry table).
  // Read by can_see, tell_room with TRB_SIGHT, the combat sight penalty (combat/fighter.ts
  // reads the ability map directly). Baked from the accumulated ability map like afraid. SYS-spells/blind-user-status.
  blind?: boolean;
  // F-112: ability 186 ("PerfectStealth", DLL 0xba). When held, `_CMD_SNEAK`
  // (L54149-54165) SKIPS the GENRDN stealth roll and primes SNEAK
  // unconditionally — an automatic sneak success. Only a quest grant gives it; the class+level
  // table (Ninja 20+, Thief 20+, Missionary/Bard/Gypsy/Mystic higher; the level_gated_abilities fact table) strips
  // it at load and save below that (F-174). Baked from the accumulated ability map like hasQuickness.
  perfectStealth: boolean;

  activeLightSlot: number | null;
  equippedLightValue: number;
  /**
   * DLL player+0x6ea (a byte, non-zero = set): LOOK at this character adds the red after the header
   * (display_user_desc). No game code writes it (a DB/admin field only), so nothing in the engine sets it
   * (SYS-room-display/look-player-tags, driven 2026-10-30).
   */
  immortal?: boolean;
  /**
   * `uflags[usrnum].debug` (:002e, SYSOP DEBUG) of the LOOKING character: LOOK at a player then lists each worn
   * item as "name (uses)" (display_user_desc). Nothing in the engine turns it on (the sysop-debug family is
   * SYS-room-display/sysop-monster-debug); a flag the tests and a future admin hook set.
   */
  sysopDebug?: boolean;
  /** PS_NOTOPTEN (settings 0x4000): the sysop keeps this character off the TOPTEN board (SYS-topten/hide-flag). */
  noTopten?: boolean;

  combatTarget: number | null;
  /** `player+0x6e2 & 1`: SUICIDE NOW (and REROLL) force the deleting death even with lives left. Transient. */
  forcedPermadeath?: boolean;
  /**
   * Transient, never saved (SYS-platform-beta/death-history): who the victim was shown hitting him in a player fight, read by the
   * death that follows the command and cleared there.
   */
  pendingDeathCause?: string;
  /** DRAG: the downed player being dragged (`player+0x6e6` with `0x6e2 & 2`). `null` = the slot holds 0xffff; `undefined` = it does not (never written since creation, saved: F-194). */
  dragging?: number | null;
  /**
   * `0x6e2 & 2` still set after a teleport cleared the slot alone (write +0x6e6 = -1 only)
   * live draglife 2026-10-18, a bare DRAG after `ring chime` printed the no-longer-dragging line with an empty name. Transient.
   */
  dragBitOnly?: boolean;
  attackType: import("./common.js").AttackType;
  autocombatMonster: number | null;
  autocombatPlayer: number | null;
  /**
   * +0x6e2 & 0x200 and the byte +0x70c: `_VALIDATE_AUTO_COMBAT` (from `_ENERGY_UPDATE_CHARACTER`) sets the bit and zeroes the
   * counter the first ENERGY tick a player-target record's target is in another room, and clears the bit when they share one;
   * `_CAST_USER_TARGET`'s elsewhere arm counts on it (the second miss kills the autocombat), and the refill skips a caster with the
   * bit set whose energy is already at its maximum. SYS-spells/cast-user-target-engage. Transient.
   */
  autocombatTargetAway?: boolean;
  autocombatAwayCount?: number;

  actionDelay: number;
  /** DLL player[0x6e4]: the direction `_CMD_MOVE` queued for the FAST tick to perform (null = 0xffff). Transient. */
  pendingMove?: Direction | null;
  consecutiveMoves: number;
  // F-126/F-070: the per-player counter +0x6de/0x6e0. Every monster attack chosen by the ENERGY-tick pass
  // (combat/targetSelect.ts) bumps it first; each scan threshold drops by 5 per bump (default branch
  // 50 - 5c, group 5 100 - 5c). Zeroed every MEDIUM tick (`_MEDIUM_UPDATE_CHARACTER`
  // world/playerTicks.ts). Transient, not persisted. The DLL also bumps it in the departure parting shot (:24313) and
  // reads it at :24284/:70353 (combat/departureFreeAttack.ts, `_CAN_SNEAK`).
  idleAggroCount?: number;
  /**
   * DLL +0x7c6 / +0x7ca: the ability-185 (NoAttackIfItemNum) item a monster may still attack this player over, and its
   * count. `_MONSTER_COULD_ATTACK` reads both and decrements the count; the producer is the 185 block of
   * `_ATTACK_MONSTER_USER` (`noAttackItemHolds`); both in combat/beingAttacked.ts. Game entry clears +0x7c6
   * . Transient.
   */
  noAttackItem?: number;
  noAttackItemCount?: number;
  /**
   * The autocombat record (DS 1180:4 + usr*9): the last monster this player engaged in melee and the attack type, written by
   * `_ENGAGE_AUTOCOMBAT` and kept past the fight (`_KILL_AUTOCOMBAT` leaves it); only game entry clears it
   * (`_CLEAR_AUTOCOMBAT_INFO`). A bare ATTACK restarts a melee record (`_RESTART_AUTOCOMBAT`, F-162), a bare CAST a spell one.
   * `spell` set = the spell form (record +6 = 1, +7 = the spell id), written by `_CAST_MONSTER_TARGET`'s engage. `player` set = the
   * target user (+0, `_CAST_USER_TARGET`'s engage, `monster` = NO_TARGET_RECORD); absent = +0 is -1. The PvP melee form has no engine
   * producer (`_ATTACK_USER_USER`, SYS-pvp/combat). Transient.
   */
  combatRecord?: { monster: number; type: AttackType; spell?: number; player?: number } | null;
  /**
   * The order of this player's latest engage (`_ENGAGE_AUTOCOMBAT` appends the user to the autocombat ring)
   * the queue swings players in engage order, and a re-engage goes to the back. Transient.
   */
  engageSeq?: number;
  // F-128/F-112: the DLL "off-guard" combat latch (player[0x6e3]&0x80) and the per-round
  // engage bit that feeds it (player[0x7ae]&8). Lifecycle in combat/offGuard.ts. Transient,
  // not persisted (the DLL zeroes the whole 0x6e2 word in `_LOAD_PLAYER`).
  offGuard?: boolean;
  /**
   * ADR-0031 decision 3 (`SYS-platform-beta/bots-label`): the character belongs to a bot account (`accounts.is_bot`), so the
   * lists that name players (`who`, PARTY, the menu's who, the `online`/`party` pushes) label it. Set at game entry from the
   * account; never saved. Not vanilla: with BOTS off no bot enters, so no row ever has it.
   */
  bot?: boolean;
  engagedThisRound?: boolean;
  // `_COUNT_VALID_TARGETS`' mark (player[0x7ae]&0x10, commands/castNoTarget.ts): set on a valid target it did not see
  // resist, cleared on an invalid one, LEFT AS IT WAS on a resisted one (driven f202-*-stale-mark). The pre-pass, the group
  // heal and `_ADD_DURATION_SPELL_TO_ROOM` read it. A monster area count (combat/monsterHitSpell.ts) only SETS it, and its handler
  // loops act on every marked player (driven hs-stale-*). Transient: `_LOAD_PLAYER` zeroes the +0x7ae word.
  castMark?: boolean;
  talkFast: boolean;
  lawful: boolean;
  /** DLL player+0x6e2 & 0x20: dropped carrier in play (`_LJNGAME_HUPROU`); persisted, reported
   *  and cleared by the next `_LOAD_PLAYER` (SYS-quit-reroll-disconnect/hangup). */
  hungUp?: boolean;
  /** DLL player+0x6f3: half-minutes played since the last nightly cleanup (+1 per SLOW tick in
   *  `_SLOW_UPDATE_CHARACTER`, zeroed only by `_LJNGAME_MCUROU`). Persisted. */
  halfMinutes?: number;
  /** DLL player+0x7a7/0x7a9: lifetime minutes played (32-bit), credited by the nightly cleanup. Persisted. */
  lifetimeMinutes?: number;
  /** DLL player+0x6ed & 0x40: gained evil points since the last nightly cleanup (`_ADD_EVIL_POINTS`
   * ); read and cleared by `_LJNGAME_MCUROU`. Persisted. */
  evilGained?: boolean;
  /** DLL player+0x7b7 & 0x1000: gang-house items were removed by the nightly cleanup; reported
   *  (the gang-house-items line) and cleared by `_LOAD_PLAYER`. */
  gangItemsGone?: boolean;
  /** DLL player+0x7b7 & 0x0800 PF_HOUSECLOSED: the nightly cleanup closed the gang house this character held; reported
   *  and cleared by load_player. Persisted in `gang_bits`. */
  houseClosed?: boolean;
  statlineMode: number;
  customStatline: string;
  /**
   * The `player+0x722` grant table as the quest scripts write it (`giveability` / `addability` /
   * `removeability`, quests/script.ts; SYS-quests/script-engine). Optional for the synthetic test players;
   * the loader always fills `GRANT_SLOTS` slots. Load and save zero an unqualified 32 / 186 / 187 slot
   * (`stripLevelGatedGrants`, F-174).
   */
  abilityGrants?: GrantSlot[];
  /**
   * Transient, never saved: the grant table, race and item slots as of the last `update_dynamic_stats`, set by the first
   * source change that skips it (a quest grant op; GIVE, SELL, ROB taking an item) and dropped at the next refresh
   * (`holdDynamicSources`, player/stats.ts). Absent = current.
   */
  dynamicSources?: {
    abilityGrants: GrantSlot[];
    raceId: number;
    items?: Pick<Player, "weapon" | "equipment" | "inventory">;
  };
  suicidePassword: string;
  hairLength: string;
  hairColor: string;
  eyeColor: string;
  /** The avatar's cosmetic picks as stored (player/avatarCosmetics.ts); a client cosmetic nothing in the game reads. */
  avatarCosmetics?: string;
  /**
   * The record's room history (+0x547 maps / +0x597 rooms): the last 20 rooms ENTERED, newest first. Every
   * `(..., 0)` shifts it and writes the destination at index 0 (walking, portals, text exits, teleports)
   * login and the death respawn do not, and it is saved with the record (live 2026-10-18 record read-back). Read by
   * the death drop's trail step (`_DISPOSE_OF_ITEM_IN_TRAIL`). Optional for the synthetic test players.
   */
  roomHistory?: RoomCoords[];

  /**
   * The content revision this record last ran on (ADR-0033 rule 7, `content_revision`); undefined = saved before the
   * column, or the server reads the JSON source. Set at login (player/contentReconcile.ts).
   */
  contentRevision?: number;

  /**
   * Marked changed since the last save: the `saves_waiting` metric only. Never decide by it whether to save: health, mana and
   * spell time change without it (SYS-persistence/health-change-not-saved).
   */
  dirty: boolean;
}

export interface FighterStruct {
  accuracy: number;
  defense: number;
  bonusAc: number;
  absorption: number;
  energyCost: number;
  minDamage: number;
  maxDamage: number;
  perception: number;
  critChance: number;
  dodge: number;
  // F-072: monster attackers roll damage with the DLL's INCLUSIVE unified line
  // (`min + genrnd(0, (max-min)+1)` → [min,max]); player WEAPON/fist attacks are
  // EXCLUSIVE (the weapon fighter-max already carries the DLL's -1, F-028). Martial
  // is inclusive via the attackType branch. Set true only for monster fighters.
  inclusiveDamage?: boolean;
  // F-108: the type-4 backstab FIRST-swing substituted damage bounds, computed in
  // buildPlayerFighter (`_MOVE_PLAYER_TO_FIGHTER`) when the commanded type is
  // Backstab. DRIVEN BYTE-EXACT (micro-oracle): STR-adjusted base → `preMin = 117 +
  // 2*baseMin + (2*level + stealth/10)`, `preMax = 2*baseMax + (2*level + stealth/10) +
  // 118`, then × (100 + level) / 100 truncated (the level rescale the telnet read missed).
  // Rolled INCLUSIVELY (GENRDN(0,max-min+1)+min). Present only on a backstab-commanded
  // player fighter; swings 2+ decay to the ordinary minDamage/maxDamage above. Fidelity
  // Unverified (ADR-0004) — see finding F-108.
  backstabMinDamage?: number;
  backstabMaxDamage?: number;
  // F-115: the attacker's type-4 backstab TO-HIT stat, precomputed in buildPlayerFighter
  // (`_MOVE_PLAYER_TO_FIGHTER` :25558-25576, :25624) when the commanded type is Backstab:
  // `trunc(ability0x74/2) + ((stealth[0x5ef] + AGI[0xaa]) >> 1) + player.accuracy(0x6f7)
  //  − 10*(player[0x6e3]&0x80) − 10*(light>900)`. Consumed by resolveAttack ONLY on the
  // type-4 swing, in place of the ordinary accuracy-vs-armor hit curve. Fidelity Unverified
  // (ADR-0004): the 0x6e3 term reads the off-guard latch (combat/offGuard.ts, F-128 capture
  // owed), the light term is the common-path cannot-see −10 (F-116(b)), and the
  // player[0x7b7] stealth adjust is abilities 102/103 (+5 both, -15 102 alone; combat/fighter.ts, truth-tabled).
  backstabStat?: number;
  // F-115: the monster defender's type-4 backstab RESIST term, precomputed in
  // buildMonsterFighter (`_MOVE_MONSTER_TO_FIGHTER` :25984-25989):
  // `(monsterInstance[0x10c]/2 + BSDefence*2)/2`, integer-truncated. Present only on a
  // monster fighter. `[0x10c]`→monster.ac is Likely but ASSUMED (F-037/F-076 trap)
  // until an armored backstab capture confirms it.
  backstabResist?: number;
  // Fighter word [0x118] (byte 0x230): `_CALCULATE_ATTACK` adds the DEFENDER's word to the
  // attacker's accuracy on the ordinary (non-type-4) hit roll. Monster
  // ability 104 (buildMonsterFighter). Absent = 0.
  attackerAccuracyAdjust?: number;
  /**
   * Player fighters: the quick-and-deadly crit arm fired (pre-clamp energy < 200, encumbrance <= 66%,
   * strong enough for the weapon). The DLL keeps it in a file static that `_IS_WEAPON_TOO_FAST_FOR_USER`
   * returns (:955 is_weapon_too_fast_for_user).
   */
  fastWeapon?: boolean;
}

export interface AttackResultData {
  result: number;
  damage: number;
  rawDamage: number;
  attackCost: number;
  // F-108: the attack type actually used for THIS swing. After the backstab
  // first-swing decay it differs from the round's commanded type (swing 0 =
  // Backstab, swings 1+ = Normal), so the renderer picks the "surprise" verb only
  // for the swing that earned it.
  attackType?: import("./common.js").AttackType;
  // F-156: the monster on-hit spell this swing fired (`template.attackHitSpell[slot]`, applied
  // damage >= 1) and what it did. Absent = no spell fired (or an unmodelled one).
  hitSpell?: import("../combat/monsterHitSpell.js").MonsterHitSpellOutcome;
  /** Monster swings: the action slot that produced this attack (selects its hit/miss/dodge messages). */
  slot?: number;
  /** A monster's type-2 action slot: the `_MONSTER_CAST(slot)` it made instead of a swing (no swing fields). */
  cast?: import("../combat/monsterHitSpell.js").MonsterHitSpellOutcome;
  /** Monster rounds: this entry took the victim below 1 HP from above 0; the knock-down line follows it. */
  knockedDown?: boolean;
  /** Monster swings: the victim's damage-shield hits on the monster (combat/damageShield.ts playerDamageShield), printed before the hit line. */
  playerShield?: import("../combat/damageShield.js").ShieldHit[];
  /** Player swings: the monster's damage-shield hits on the swinger (combat/damageShield.ts), printed before the swing's line. */
  shield?: import("../combat/damageShield.js").ShieldHit[];
  /** Player swings: this SMASH blow knocked the monster down (combat/smashDown.ts); its line follows the swing's. */
  smashed?: boolean;
  /** Player swings: the weapon's Auto Use casts (combat/weaponAutoUse.ts), their output in order; flushed after the swing's lines. */
  castText?: (() => void)[];
  /** Monster swings: the striker got up from a SMASH knock-down before this strike (combat/smashDown.ts); its line comes first. */
  rose?: boolean;
}
