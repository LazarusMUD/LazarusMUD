/**
 * SYS-platform-beta/client-matchers-from-server (ADR-0040 rule 4; mmud/docs/ideas/dll-originals.md §d): the game text the
 * client and its automation read lines by, named by id and role, never by text. The server sends the running world's
 * text for exactly these ids after a sign-in (`originals`); the client builds its matchers from what it was sent, so the
 * bundle carries no game string.
 *
 * Ids: a DLL string `"<selector>:<offset>"` (the engine's `dll()` id), `"cnf:<ENTRY>"` for an entry of the configuration text files, `"msg:<n>"` for line 1 of DAT message n, or `"msg:<n>:<1|2|3>"` for that line.
 * A group is a set the client matches any member of; order follows the source lists in the comments where the set is read.
 */
export const ORIGINALS_CLIENT = {
  /** `_MOVE_USER`'s held refusal (ability 74). */
  held: "1118:945",
  /** Every ability-74 (hold) spell's wear-off (its ability 115 message, line 1), and 731 (spell 327). matcherCoverage.test.ts fails on one left out. */
  holdEnd: [
    "msg:8544", "msg:8530", "msg:163", "msg:194", "msg:196", "msg:365", "msg:382", "msg:639", "msg:640", "msg:648", "msg:739",
    "msg:1147", "msg:1448", "msg:1743", "msg:2119", "msg:2269", "msg:2429", "msg:2470", "msg:8540", "msg:2971", "msg:731",
  ],
  /** The line `st` shows while one of those spells holds (the same messages' line 3); not 8540's, which plain curses share. */
  holdUp: [
    "msg:8544:3", "msg:8530:3", "msg:163:3", "msg:194:3", "msg:196:3", "msg:365:3", "msg:382:3", "msg:639:3", "msg:640:3",
    "msg:648:3", "msg:739:3", "msg:1147:3", "msg:1448:3", "msg:1743:3", "msg:2119:3", "msg:2269:3", "msg:2429:3", "msg:2470:3",
    "msg:2971:3",
  ],
  /** `can_see` on ST_BLIND (engine commands/look.ts). */
  blind: "1210:16e",
  /** Blind's own wear-off (ability 115 msg 8534). */
  seeAgain: "msg:8534",
  /** The other ability-107 spells' wear-offs (breathes, black curse, black gem, sand blind, inquisitors cloak, blind globe, violet fluid, gruesome curse). */
  blindEnd: ["msg:8521", "msg:202", "msg:293", "msg:1600", "msg:2522", "msg:1312", "msg:741", "msg:2700"],
  /** `_CHECK_CONFUSION`'s refusals: each ability-71 source's ability-101 message line 1, and the DLL default with no row. */
  cannotAct: [
    "msg:8489", "msg:8609", "msg:50", "msg:56", "msg:72", "msg:246", "msg:442", "msg:482", "1118:25bf", "msg:875", "msg:730",
    "msg:895", "msg:960", "msg:1017", "msg:1048", "msg:1215", "msg:1861", "msg:2641", "msg:2443", "msg:2871", "msg:3372", "msg:2972",
  ],
  /** The ability-71 spells' wear-off lines (ability 115, line 1). */
  canAct: [
    "msg:8538", "msg:8560", "msg:8608", "msg:57", "msg:71", "msg:247", "msg:293", "msg:441", "msg:483", "msg:593", "msg:639",
    "msg:731", "msg:896", "msg:958", "msg:1018", "msg:1049", "msg:1218", "msg:1871", "msg:2269", "msg:2442", "msg:2752",
    "msg:3041", "msg:2763", "msg:2803", "msg:84", "msg:3373", "msg:2971", "msg:8554", "msg:3450",
  ],
  /**
   * SYS-platform-beta/automation-fear-refusal: ABL_FLEE's refusal (ST2_AFRAID): `cmd_any_attack` and `cmd_cast`
   *  both print it, and nothing else does while the fear lasts.
   */
  afraid: "11b8:34",
  /** The fear spells' wear-off (ability 115 msg 8543, line 1); dragon fear (532) and spell 1027 have none. */
  fearEnd: ["msg:8543"],
  /** The slow tick's poison damage line (engine world/playerTicks.ts). */
  ill: "1130:175d",
  /** `sneak`: the attempt, its silent failure (printed after the attempt on the same line), the refusal, a sneaking move, a failed hop. */
  sneakAttempt: "11b8:fd5",
  sneakFailed: "11b8:fec",
  sneakRefused: "11b8:fb7",
  sneaking: "1118:9b8",
  sneakNoise: "1118:ee0",
  /** The downed gate (engine commands/downedGate.ts) and `_CMD_QUIT`'s meditation, its interruption and its HP refusal. */
  downed: "1128:1a",
  quitMeditating: "11e8:360",
  quitInterrupted: "1118:23ec",
  quitRefused: "11e8:325",
  /** A room spell in a room that blocks it. */
  roomNoEffect: "1170:46a",
  /** `_MOVE_USER`'s no-exit refusal. */
  noExit: "1118:cd2",
  /** `_DISPLAY_MONSTER_DESC`'s health line (engine commands/look.ts getMonsterHealthText). */
  foeCondition: "1160:1cf6",
  /**
   * That line's seven wound tiers, ORDERED mildest first: position = rank (client-originals-wound-tiers). The client's spell stop
   * and bar width read the rank, so a world that leaves any of them out turns the whole role off.
   */
  woundTiers: ["1160:15eb", "1160:15da", "1160:15c7", "1160:15b7", "1160:15a6", "1160:1593", "1160:1cde"],
  /**
   * The four fixed coin names, ORDERED copper, silver, gold, platinum (client-originals-currency-names): `currnames[]` (plural) and
   * `currname1[]` (singular), CUR_COPPER 0 .. CUR_PLATINUM 3 (engine commands/currency.ts). The fifth is `serverOptions.currencyName`.
   */
  currencyPlural: ["1138:c8d", "1138:c9e", "1138:cac", "1138:cb8"],
  currencySingular: ["1138:ce8", "1138:cf8", "1138:d05", "1138:d10"],
  /** `_CHECK_KILL_MONSTER`'s loot lines, ORDERED copper .. runic (the runic one takes the USRCURNM name as its second `%s`). */
  moneyDrop: ["1140:36c", "1140:34d", "1140:330", "1140:30f", "1140:2f4"],
  /**
   * client-originals-matcher-regexes (ADR-0040 rule 4): the lines the stream parser reads by shape (automation model/stream/matchers.ts),
   * each a printf format the client turns into a matcher. Engine producers named per role.
   */
  /** `_DISPLAY_ROOM`'s exit list lead (commands/look.ts). */
  exits: "1160:de3",
  /** `_DISPLAY_ROOM_DESC`'s occupant lead "Also here: " (commands/look.ts; engine-literals-by-id). */
  alsoHere: "1160:1384",
  /** The ground line's lead and close, ORDERED ("You notice " .. " here."; commands/look.ts; engine-literals-by-id). */
  itemsOnGround: ["1160:11d9", "1160:11e9"],
  /** GET's own line and the room's line, an item taken (commands/get.ts; engine-literals-by-id). */
  took: "11e8:3cb",
  otherPicksUp: "11e8:403",
  /** The room's line, coins taken (no count; commands/get.ts). */
  otherPicksUpSome: "11e8:454",
  /**
   * `_MOVE_USER`'s departure line, ORDERED up, down, a compass direction (commands/move.ts; engine-literals-by-id). Each
   * format's first `%s` is the anti-scrape filler the engine sends empty (D-011); the last is the drag suffix.
   */
  justLeft: ["1118:100a", "1118:1025", "1118:103f"],
  /**
   * `_MOVE_USER`'s party-follow line before a follower's own room display (commands/move.ts): a room display the follower
   * typed no command for (SYS-platform-beta/party-member-item-pickups: its ground line was dropped).
   */
  followMove: "1118:ea8",
  /**
   * Another player's entry to and exit from the game (engine net/creation.ts, net/server.ts): sent game-wide
   * so one can land between a look and its room display; never the room's name (vellum-shell Place heading).
   */
  realmEnter: "1120:3cd5",
  realmLeave: "1130:1800",
  /**
   * `_LJNGAME_HUPROU`'s game-wide hang-up line (engine world/hangup.ts `hangupBroadcast`, %s = the given name), and `_STOP_FOLLOWING`'s
   * line to a follower its leader let go (commands/party.ts, %s = the leader): automation-party-vanish reads a party gone mid-fight by them.
   */
  hungUp: "1120:6db3",
  stopFollowing: "1118:1bcb",
  /** UNINVITE's done line to the leader (commands/party.ts uninviteCommand, %s = the member): left-party-invited-back reads a kick by it. */
  uninvited: "11b8:197f",
  /** The combat flag lines, on and off (combat/combatEvents.ts). */
  combatEngaged: "1148:914",
  combatOff: "1188:484",
  /** The player's own landed blow (engine combat/narration.ts formatPlayerSwing): verb, target, damage, in the line's order. */
  ownHit: "1148:79d",
  /** A critical hit's verb form, wrapped round the plain verb in the player's own hit (narration.ts formatPlayerSwing). */
  critVerb: "1148:ab2",
  /** `_CHECK_KILL_MONSTER`'s experience award line (combat/combatEvents.ts, quests/host.ts). */
  xpGain: "1118:85f",
  /** The room hearing a monster leave (`%s%s` = article and name, then the direction). */
  monsterLeaves: "1140:40a",
  /** The room hearing one come in: from a side (name, direction), from below, from above (engine data/messages.ts monsterMoveArrival). */
  monsterArrives: ["1140:276", "1140:44b", "1140:425"],
  /** Player death (world/playerDeath.ts): the kill line, the miracle save, and the lives line after a spent life. */
  killed: "1118:113c",
  savedMiracle: "1118:1285",
  livesLeft: "1240:14a",
  /** `knock_out_user`'s room line (combat/monsterHitSpell.ts, commands/castUserTargetHooks.ts). */
  dropsToGround: "1160:2c7b",
  /** `_MOVE_USER`'s encumbrance refusal (commands/move.ts). */
  tooHeavy: "1118:a1b",
  /** `inviteCommand`'s line to the invitee. */
  invited: "11b8:172d",
  /** REST and MEDITATE's start lines and REST's poison refusal (commands/rest.ts). */
  resting: "1128:38a",
  meditating: "1128:3ff",
  tooSick: "1128:35c",
  /** DROP's own line, and GET's coin pickup (commands/drop.ts, get.ts). */
  ownDrop: "11e8:1c37",
  pickedUp: "11e8:43b",
  /** SHARE's lines to a receiver and to the sharer, coins under their full name (commands/party.ts); GIVE prints them for the fifth currency only. */
  sharedToYou: "11e8:21cd",
  youShared: "11e8:21ba",
  /** GET's refusals: a coin pile short (amount + name; "any" + name) and the syntax echo, the missing item (commands/get.ts). */
  coinNoMatch: ["11e8:46a", "11e8:4bb"],
  getNoMatch: ["11e8:49a", "11e8:47f", "11e8:4d1"],
  /** APPRAISE's quote (commands/shop.ts). */
  appraise: "1118:1797",
  /** `_READY_WEAPON` and backstab (commands/equip.ts, backstab). */
  noBackstab: "1188:4a9",
  holding: "1210:4d9",
  noWeapon: "1210:419",
  shieldBlock: "1210:492",
  /** The cast gate: a fizzle, the level gate's lead, the refusal (commands/cast*.ts). */
  castFail: "1170:1aa",
  castPower: "1118:23c6",
  castRefused: "11e8:286",
  /** `use`'s replies (commands/consume.ts). */
  itemEmpty: "11e8:e8",
  itemMissing: "11e8:107",
  /** `_CAN_SEE`'s too-dark refusal and the two light words it fills (commands/look.ts). */
  tooDark: "1210:17e",
  darkWords: ["1118:21e2", "1118:21d6"],
  /** The round lock's refusal and its cast / invoke words (commands/castNoTarget.ts). */
  castLocked: "1170:4f8",
  castLockWords: ["1170:529", "1170:519"],
  /** The stat screens: `exp` (commands/exp.ts), the inventory's lead and encumbrance (inventory.ts), the bank (bank.ts), the key ring (items.ts). */
  expLine: "11b8:2f52",
  carrying: "1160:1d59",
  encumbrance: "1160:1db3",
  deposit: "1160:2735",
  noKeys: "1160:228e",
  keysHeader: "1160:2266",
  /** A player's attack on this character, as the victim reads it (combat/pvpRound.ts): the engage, a deflected hit, a dodged swing. */
  attackedYou: "1148:950",
  attackDeflected: "1148:b80",
  attackDodged: "1148:830",
  /** The player's own glance and the monster's dodge (engine combat/narration.ts formatPlayerAttack), read by the swing count. */
  ownGlance: "1148:ed6",
  ownDodged: "1148:c04",
  /**
   * Lines the client's help quotes (manual-help-quotes-from-originals): `_DO_COMMAND`'s queue warnings (warn at depth 9, drop
   * at 13), the look line for a player the viewer can't make out, and the HP-status words for a player below 1 HP (engine
   * commands/look.ts).
   */
  slowDown: "11b0:21d",
  typingIgnored: "11b0:249",
  shadowyFigure: "1160:1ae9",
  mortallyWounded: "1160:15f5",
  /**
   * Door answers (automation nav/doorState.ts): `_MOVE_USER`'s closed-door refusals (commands/move.ts: closed and unbolted door and gate,
   * type 2 door) and its bolted ones (door, gate); `open`'s locked reply, its open lines and bash's (commands/doors.ts); the unlock
   * lines of picklock and `use <key>` (picklock.ts, keyUnlock.ts); a failed pick and bash; the key answers (consume.ts cmdUse, keyUnlock.ts).
   */
  doorClosed: ["1118:ca1", "1118:c77", "1118:aee"],
  doorBolted: ["1118:cb6", "1118:c8c"],
  doorLocked: "11b8:1211",
  doorOpen: ["11b8:11fc", "11b8:11a0", "11b8:224", "11b8:2b0"],
  doorUnlocked: ["11b8:10bb", "1178:143", "1178:170"],
  doorPickFailed: ["11b8:10de", "11b8:1d8"],
  keyNoFit: "1178:188",
  keyMissing: ["11e8:107", "11e8:e8"],
  keyRefused: "11e8:59",
  /**
   * A wearable key `use`d unworn (consume.ts cmdUse; oracle fixture key-ring-wear: the glowing red amulet, the golden idol)
   * and `wear`'s line for what that took off the same slot (equip.ts unequipArmour): Travel wears the key, uses it, and
   * puts the other back on once through (nav-gated-loop-black-fortress-run).
   */
  keyWearFirst: "11e8:a1",
  wearRemoved: "1118:18a3",
  /** `light`'s own line (commands/light.ts) and the standard burn-out line of a light with no destroy message (world/playerTicks.ts). */
  litLight: "11e8:1f2d",
  lightOutStandard: "1130:181b",
  /** The train editor's last-name refusals (web-client StatEditor `familyFieldError`; engine trainFamilyName): blank, too long, not letters. */
  familyBlank: "1120:3e16",
  familyTooLong: "1120:3e32",
  nameAlpha: "1120:3de9",
  /** The two realm lists' titles, line 1 of `topten` and `toptenGangs` (web-client RealmViews headings). */
  toptenTitle: "1160:257",
  gangsTitle: "1160:59e",
  /** The `who` list's title (web-client RealmViews heading). */
  whoTitle: "1160:20c4",
  /**
   * release-no-original-text (I57): the lines the automation and client read that still carried the game's words.
   * `use`'s refusals (commands/consume.ts cmdUse; castNoTarget's missing target).
   */
  useRefused: ["11e8:59", "11e8:a1", "11e8:75", "1170:43f"],
  /** `train stats` with a stat-altering spell up (commands/train.ts). */
  statsAltered: "11b8:19e6",
  /**
   * A monster's dodge of a swing at this character, read by its common ending (the client takes the longest ending the
   * members share): a DAT attack line 1 and a dodge message's line 3 (`msg:<n>:3`).
   */
  dodgedYou: ["msg:171", "msg:3349:3"],
  /** A hit that cannot hurt this monster (combat/narration.ts): the weapon and bare-hand lines, the wrong weapon; the spell ones. */
  weaponNoEffect: ["1148:d1b", "1148:ced", "1148:c99"],
  spellNoEffect: ["1170:597", "1170:a10"],
  /** The built-in cast lines (castNoTarget `displayDefaultLines`), ORDERED: the caster's own, the target's, the room's. */
  castLines: ["1170:12c", "1140:493", "1140:4a6"],
  /** `disarm trap`'s success line (commands/disarm.ts). */
  trapDisarmed: "11e8:252c",
  /** JOIN's line (commands/chat.ts `joinChannel`). */
  channelJoined: "11b8:eec",
  /** GET's weight refusal (commands/get.ts). */
  carryRefused: "1118:1304",
  /** Character creation's last line before the game (net/creation.ts): the creation form closes on it. */
  validatingName: "1120:43f9",
  /** `list`'s marks after a shop item the character can't use, or is too low a level for (commands/shop.ts). */
  shopCantUse: "1160:1f99",
  shopTooPowerful: "1160:1f88",
  /**
   * client-matchers-example-world slice 2: lines the stream parser and the runner read by the world's own words.
   * SELL's own line (commands/shop.ts): the item, the copper price, the currency name.
   */
  sold: "1118:17d4",
  /** The `st` screen rows the parser reads (commands/status.ts): name, race and exp, class and level, hits, strength and agility. */
  statName: "1160:6e3",
  statRace: "1160:723",
  statClass: "1160:75e",
  statHits: "1160:7a0",
  statStrength: "1160:919",
  /** The inventory's coin total and its empty-pack word (commands/inventory.ts). */
  wealth: "1160:1da0",
  emptyPack: "1160:1d96",
  /** `who`'s reputation words ahead of a name (commands/who.ts: the legal-level table, Seedy .. Saint, and the lawful word). */
  whoWords: ["11a0:d7", "11a0:dd", "11a0:e4", "11a0:ed", "11a0:f5", "11a0:fb", "11a0:100", "1160:2188"],
  /** The Neutral word (legal level 0; printed only by the technical who list): the route's alignment words name every band. */
  neutralWord: "11a0:cf",
  /** SEARCH's finds (commands/search.ts), ORDERED: a direction's (`%s` = the direction name), upwards, downwards. */
  foundExit: ["1118:2480", "1118:2446", "1118:2462"],
  foundTrap: ["1118:2553", "1118:2519", "1118:2536"],
  /** SET's broadcast-channel row (commands/prefs.ts). */
  broadcastChannel: "1160:2470",
  /**
   * SYS-platform-beta/v15-player-options (A9): PROFILE's option rows (commands/prefs.ts `profileCommand`) and SET's
   * reply lines (prefs.ts `M`), so the Game Options place reads each switch's state from what the game printed.
   * Each reply pair is ORDERED off-state, on-state as the client's switch names it (gameOptions.ts); messages is low, medium, high.
   */
  profileRows: ["1160:2488", "1160:24aa", "1160:24cf", "1160:24e7", "1160:2510", "1160:252f", "1160:2547", "1160:255f", "1160:258c", "1160:25b9", "1160:260d", "1160:262e", "1160:265e", "1160:2676"],
  setGossip: ["11b8:234b", "11b8:2324"],
  setAuction: ["11b8:23a8", "11b8:2380"],
  setTelepath: ["11b8:259f", "11b8:2579"],
  setEntrances: ["11b8:2610", "11b8:25cc"],
  setPage: ["11b8:276b", "11b8:2751"],
  setTalk: ["11b8:23e2", "11b8:23fd"],
  setTalkLine: ["11b8:2dc2", "11b8:2d78"],
  setResponses: ["11b8:2422", "11b8:244d"],
  setInterrupt: ["11b8:2480", "11b8:24b2"],
  setWarning: ["11b8:24f1", "11b8:252e"],
  setReceive: ["11b8:271d", "11b8:26e5"],
  setFollow: ["11b8:2661", "11b8:269d"],
  setGang: ["11b8:2786", "11b8:27aa"],
  setStyle: ["11b8:22bf", "11b8:22ed", "11b8:2a0b"],
  setMessages: ["11b8:2826", "11b8:287b", "11b8:2856"],
  setRates: ["11b8:28a6", "11b8:28c4", "11b8:28e6"],
  /** The prompt's rest and meditate tags (commands/statline.ts). */
  restingTag: "1238:2f6",
  meditatingTag: "1238:302",
  /** The creation wizard's lawful page and its question (WCCTEXT.MSG); a world without them gets the wizard's own words. */
  lawfulText: "cnf:GOODTEXT",
  lawfulQuestion: "cnf:GOODPMPT",
} as const;

export type OriginalsClientRole = keyof typeof ORIGINALS_CLIENT;

/** Every id the client is sent, each once, in manifest order. */
export function originalsClientIds(): string[] {
  const out = new Set<string>();
  for (const v of Object.values(ORIGINALS_CLIENT)) for (const id of typeof v === "string" ? [v] : v) out.add(id);
  return [...out];
}
