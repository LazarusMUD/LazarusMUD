import type {
  AbilityEntry,
  Direction,
  MonsterId,
  RoomCoords,
  SpellId,
} from "./common.js";
import type { ItemInstance, TrailEntry } from "./player.js";
import type { RoomTemplate } from "./templates.js";

// DLL: 17 visible + 15 hidden item slots per room = 32 max
export const MAX_GROUND_ITEMS = 32;

export interface MonsterActiveSpell {
  spellId: SpellId;
  power: number;
  duration: number;
}

export interface MonsterInstance {
  instanceId: number;
  templateId: MonsterId;
  name: string;
  hp: number;
  maxHp: number;
  energy: number;
  maxEnergy: number;
  room: RoomCoords;

  accuracy: number;
  /** Damage-resistance / absorption field (DAT offset 100, db-editor "DR"). F-038. */
  defense: number;
  /** To-hit Armour Class (DAT offset 102, db-editor "AC"). Feeds hitChance (F-037). */
  ac: number;
  minDamage: number[];
  maxDamage: number[];

  activeSpells: (MonsterActiveSpell | null)[];
  /**
   * The target lock (DLL +0x1a, the target player's name). One field: the ENERGY-tick pass attacks it when it is in the
   * room, and the FAST tick (`_FAST_UPDATE_MONSTER`, world/pursuit.ts) chases it when it is not. It survives the
   * player leaving or hanging up until `staleTicks` passes 15 (SYS-monster-ai/target-lock-persistence).
   */
  aggroTarget: number | null;
  exemptPlayer: number | null;

  stunCounter: number;
  poisonDamage: number;
  hpRegen: number;
  /**
   * The template's level (ExpMulti) and experience as `_GENERATE_MONSTER` copied them (+0x8 / +0x10e): melee
   * and the reap pay these, a spell kill the template (combat/killExp.ts). A restart copies experience again and keeps the level
   * (world/activeMonsters.ts). Optional: a save written before they were kept, and test builders, read the template.
   */
  expMulti?: number;
  experience?: number;

  /**
   * Loot rolled AT SPAWN and carried for life (F-056). The DLL `_GENERATE_MONSTER`
   * rolls currency (`lngrnd(0, tierMax)` per non-zero tier) and drops
   * (`genrnd(1,100) <= ItemDropPer` per slot) when the monster is created, not at
   * death — so what a monster drops is fixed the moment it spawns. At death these
   * are transferred to the room as-is (no further rolls).
   */
  carriedCurrency: Currency;
  carriedDrops: ItemInstance[];
  /**
   * F-172: the room that generated this monster (DLL monster+0x11b). The home room's `numMons`
   * and its control room's `areaCount` count the monster until it dies. Optional for the test
   * builders; production spawns set it, and readers fall back to `room`.
   */
  homeRoom?: RoomCoords;
  /**
   * DLL +0x114; read by the free attack. Written 0 everywhere except `_CAST_MONSTER_TARGET`, which writes 1 on its Enslave and
   * Heal / Cure Poison aggro (commands/castMonsterTarget.ts, driven; live through quests/host.ts `commandCastMonsterTarget`).
   */
  lostTargetCounter: number;
  /**
   * DLL +0x11f, the stale-lock counter: `_FAST_UPDATE_MONSTER` bumps it on every FAST tick the locked target is
   * offline, or away and not caught up with; above 15 the lock clears (group 0x25 is removed instead).
   * `_ATTACK_MONSTER_USER` zeroes it.
   */
  staleTicks: number;
  /**
   * DLL +0x126: the user this monster swung at in the latest ENERGY tick. `_ATTACK_MONSTER_USER` sets it (v2.c
   * 28008); `_ENERGY_UPDATE_MONSTER` resets it for every monster at the top of each ENERGY tick (19044), and boot
   * (`_PRELOAD_AND_GENERATE_BUFFERS` 29663). Its readers: the F-100 evil-points gate (commands/attack.ts) and the client's hostile marks (`mayAttack`).
   */
  swungAt?: number | null;

  /**
   * F-102 — the per-instance pursuit `follow` chance (DLL field_0x108). The
   * decisive single-writer census (findings.ts F-102) found this field is
   * reconciled from the monster template (DAT 0x6a) at ONE site only —
   * `_PRELOAD_AND_GENERATE_BUFFERS` :29685, called solely from `_INIT__WCCMMUD`
   * at boot. `_GENERATE_MONSTER` (natural respawn AND `sysop monster` summon
   * alike) NEVER writes it, so every monster spawned after boot carries
   * follow=0 and never pursues — only boot-resident monsters chase. So the
   * pursuit gates read THIS instance field, not `template.follow`:
   *   - boot population (`spawnFromInstance`) copies `template.follow`;
   *   - respawn / summon (`spawnMonster` from respawn.ts) leaves it 0.
   * OPTIONAL for the same reason as `trail?` — the many bare monster builders in
   * the test suite predate it; production spawns always set it, and reads guard
   * `?? 0`.
   */
  follow?: number;
  previousDirection: Direction | null;
  docile: boolean;
  ghostFlag: boolean;
  patrolDestination: RoomCoords | null;

  /**
   * F-111 — monster breadcrumb trail for the TRACK command. The DLL `_MOVE_MONSTER`
   * writer stores DESTINATION rooms in a 10-slot shift-FIFO at
   * `monster+0x34` (slots 1..10, slot 0 dead/unused), pushing the just-entered room
   * and dropping the oldest; it records {map,room} only (no direction) and the reader
   * `_TRACK_MONSTER` reconstructs the exit direction at read time from the
   * room's exit table. The engine instead stores the observationally-equivalent
   * `{fromRoom, direction}` — the same representation the player trail uses (and that
   * was captured clean against the live oracle): when a monster moves X->Y via dir d,
   * the DLL stores destRoom=Y with prior entry X and reconstructs exit(X->Y)=d, while
   * the engine stores {room:X, direction:d}; a tracker standing in X reports d either
   * way. Capped at MONSTER_TRAIL_MAX=10 to match the 10-slot DLL array.
   *
   * OPTIONAL so the many bare monster builders in the test suite (which predate this
   * field) keep compiling; every PRODUCTION instance sets it (`spawnMonster` /
   * `spawnFromInstance` init `[]`), and the writer (`moveMonster`) + reader
   * (`trackEntity`) both guard `undefined` (`??=` / `?? []`) for legacy/persisted rows.
   */
  trail?: TrailEntry[];

  dirty: boolean;
  /**
   * DLL +0x88, `hunting`: the active monster this one is tracking (0 / absent = none). One producer: a player's Summon Creature cast
   * at a monster (`_CAST_MONSTER_TARGET` ability 12) writes the NEW monster's field with the target's id
   * (world/hunting.ts `summonHuntsTarget`); `_GENERATE_MONSTER` zeroes it. Readers: the medium update's walk (world/wander.ts) and the
   * ENERGY pass's walk-or-attack (combat/targetSelect.ts `runMonsterPass`). Nothing ever clears it, a dead quarry included.
   * OPTIONAL like `trail?`: the bare monster builders in the test suite predate it.
   */
  hunting?: number;
  /**
   * DLL +0x60, `hunters[10]`: the monsters tracking this one (0 = free slot). The producer above fills EVERY free slot with the new
   * monster's id ("(sic)"). No reader exists in 1.11p; kept for the fidelity of the write. Absent = ten free slots.
   */
  hunters?: number[];
  /**
   * +0x120 flag word; bit 0 = enslaved, set by `_CAST_MONSTER_TARGET`'s Enslave (ability 6, quests/host.ts). Readers ported
   * (SYS-spells/enslave-consumer): the wake-up skip (castMonsterTarget.ts), the wander and chase rolls and the lock expiry
   * (world/wander.ts, world/pursuit.ts), the engage / swing locks and the monster pass (combat/targetSelect.ts), the
   * could-attack gate (combat/beingAttacked.ts) and the room line (commands/look.ts). Bit 1 = a player swung at it this
   * tick (combat/autocombat.ts); it holds the next wander leg, which clears it (world/wander.ts). Transient.
   * Bit 3 = knocked down by a SMASH (`AMF_DOWN`, combat/smashDown.ts), counted by `downRounds`.
   */
  flags120?: number;
  /** +0x15A `downrounds`: the rounds a SMASH knock-down (+0x120 bit 3) has left (combat/smashDown.ts). Signed word. */
  downRounds?: number;
}

export interface DoorState {
  locked: boolean;
  bolted: boolean;
  trapState: number;
  /**
   * The live para1 of a type-6 exit (the DLL writes the room record): SEARCH's reveal sets 4, a remote action (0xc)
   * clears lock bits 0x10.. and opens it with 8, the relock kick / boot pass re-hide it. Absent = the DAT word.
   */
  hiddenBits?: number;
  /** The live para3 of a type-0x10 exit (0 = passable and listed), flipped by the relock kick. Absent = the DAT word. */
  toggleWord?: number;
}

export interface Room {
  coords: RoomCoords;
  template: RoomTemplate;
  monsters: (number | null)[];
  monsterCount: number;
  groundItems: ItemInstance[];
  /**
   * The visible slots left empty below the highest filled one (a GET empties a slot in place; the next add refills the
   * first). `world/roomContents.ts` `addFloorItem` / `removeFloorItemAt` keep it; absent = no holes.
   */
  groundHoles?: number[];
  /**
   * The room's 15 hidden item slots (+0x4d2), the copies in slot order: HIDE, the death drop's trail step, the nightly
   * sweep, the boot put-back and script `clearitem` write them (`world/roomContents.ts`). SEARCH finds them (`foundMask`).
   */
  hiddenItems?: ItemInstance[];
  /** The hidden slots left empty below the highest filled one, as `groundHoles` (SYS-inventory/hidden-slot-gaps); absent = none. */
  hiddenHoles?: number[];
  /**
   * `foundmask` (+0x55f): bit i = hidden slot i was found by a SEARCH, so GET and the item matcher take it.
   * `searchers`: the players present who found something here (each carries `Player.searched`). The last one to leave
   * (`clear_search_flags`) hides every slot again; a boot starts both at 0, so neither is
   * saved (`world/hiddenSearch.ts`). Absent = 0.
   */
  foundMask?: number;
  searchers?: number;
  groundCurrency: Currency;
  /** The hidden coin totals (+0x540..+0x550), written by `HIDE <amount> <currency>`; absent = none (SYS-spells/blind-user-hide-item). */
  hiddenCurrency?: Currency;
  players: Set<number>;
  doorStates: Map<Direction, DoorState>;
  lastSpawnTime: number;
  /**
   * F-172 runtime spawn counters, the room record's live words (world/generate.ts):
   *   - `numMons` (0x5f7): living monsters whose HOME is this room, not monsters standing in it.
   *     `_GENERATE_MONSTER` refuses while `maxRegen <= numMons`; a kill decrements it.
   *   - `areaCount` (0x5b7): living monsters generated by the rooms whose control room is this one.
   *   - `killedMinute` (0x559): minute of day (+1440 past midnight since boot) of the last kill of a
   *     monster homed here; 0 = never. Starts the room's regen delay.
   *   - `controlRoom` (0x5b9): the template's link, cleared at runtime when it names no room.
   * Optional so the synthetic Room literals in the tests need not set them; `createRoom` always does.
   */
  numMons?: number;
  areaCount?: number;
  killedMinute?: number;
  controlRoom?: number;
  /**
   * RF_SPECALIVE (0x08 of +0x55b), "the room's specific monster is alive" (SYS-spawn/specalive-home-room): set when this room
   * generates a monster of its permNpc's template, cleared when such a monster homed here dies
   * and checked against the active monsters by home room only by the boot pass. Nothing reads
   * where the monster stands. Saved with the room record (world/roomState.ts).
   */
  specAlive?: boolean;
}

export interface Currency {
  copper: number;
  silver: number;
  gold: number;
  platinum: number;
  runic: number;
}
