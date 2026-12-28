/**
 * The action catalog (client-ui-spec §3): every command a client button can send.
 *
 * Plain literals only — the engine's `harness/clientActions.test.ts` imports this file and
 * resolves each `command` through the real dispatcher, asserting it lands on `resolvesTo`
 * (a DLL command-table fullName). A button that sends anything else fails `pnpm verify`.
 *
 * Removed: Flee. There is no FLEE command (F-021); `fl` is not in the command table and only
 * `flex` (exact) is the social (F-022). Escaping combat is done by moving.
 */

/**
 * Engine-derived character capabilities (spec §6). The client never derives these itself.
 * Must equal the engine's `CAPABILITIES` (`net/protocol.ts`); `net/capabilities.test.ts` checks it.
 */
export const CAPABILITIES = ["stealth", "spells", "picklock", "meditate", "martial"] as const;
export type Capability = (typeof CAPABILITIES)[number];

export type ActionGroup = "utility" | "combat" | "stealth" | "loot";

export interface ActionDef {
  /** Stable id. */
  id: string;
  /** Button text. */
  label: string;
  /** The command word sent. For `target`/`coinsOnGround` actions the client appends arguments. */
  command: string;
  /** DLL command-table fullName the command word must resolve to. */
  resolvesTo: string;
  group: ActionGroup;
  /** Shown only when the engine reports this capability. Omitted = everyone. */
  requires?: Capability;
  /** Shown only when parsed room state has something to act on. */
  when?: "coinsOnGround" | "monsterHere" | "bank" | "shop";
  /** The phone row's shorter label, where the bar is narrow. */
  short?: string;
  /** The tooltip while the button is greyed out (a `when` action with nothing to send yet). */
  idle?: string;
  /** Icon id; each skin's icon set maps it. */
  icon: string;
}

export const ACTIONS: readonly ActionDef[] = [
  { id: "look", label: "Look", command: "l", resolvesTo: "LOOK", group: "utility", icon: "look" },
  { id: "inventory", label: "Inventory", command: "i", resolvesTo: "INVENTORY", group: "utility", icon: "inventory" },
  { id: "stats", label: "Stats", command: "st", resolvesTo: "STATUS", group: "utility", icon: "stats" },
  { id: "who", label: "Who", command: "who", resolvesTo: "WHO", group: "utility", icon: "who" },
  { id: "rest", label: "Rest", command: "rest", resolvesTo: "REST", group: "utility", icon: "rest" },
  { id: "search", label: "Search", command: "sea", resolvesTo: "SEARCH", group: "utility", icon: "search" },
  // Bare `a` never picks a target: it only re-engages a monster already fighting you, and is
  // otherwise silent (F-162; `_CMD_ANY_ATTACK` _MARGC<2 → `_RESTART_AUTOCOMBAT`). So the button
  // always names one: `a <first monster in Here>` (spec §3.4).
  { id: "attack", label: "Attack", command: "a", resolvesTo: "ATTACK", group: "combat", when: "monsterHere", icon: "attack" },
  { id: "backstab", label: "Backstab", command: "bs", resolvesTo: "BACKSTAB", group: "stealth", requires: "stealth", icon: "backstab" },
  { id: "sneak", label: "Sneak", command: "sneak", resolvesTo: "SNEAK", group: "stealth", requires: "stealth", icon: "sneak" },
  { id: "hide", label: "Hide", command: "hide", resolvesTo: "HIDE", group: "stealth", requires: "stealth", icon: "hide" },
  { id: "getcoins", label: "Get Coins", command: "g", resolvesTo: "GET", group: "loot", when: "coinsOnGround", icon: "coins" },
  // Deposit All (owner s606, SYS-platform-beta/quickbar-deposit-all): `deposit` takes one copper amount (`commands/bank.ts` parseAmount reads
  // argv[0], nine digits at most; there is no `all`), so a press sends the coins carried as copper. Always on the bar, greyed outside a bank.
  { id: "depositall", label: "Deposit All", short: "Depo All", command: "deposit", resolvesTo: "DEPOSIT", group: "loot", when: "bank", icon: "coins", idle: "Only in a bank, with coins on you" },
  // Shop (owner s698, SYS-platform-beta/v15-shop-button): `list`, shown only in a room the client's room data marks a goods shop
  // (rooms-layout.ts landmarkOf "shop"), as the engine's LIST answers only there. Lazarus only until the 1.5 ship gate.
  { id: "shop", label: "Shop", command: "list", resolvesTo: "LIST", group: "utility", when: "shop", icon: "shop", idle: "Only in a shop" },
] as const;

/**
 * Buttons the client itself answers: not game commands, so no `resolvesTo` and not in `ACTIONS` (the engine's
 * `clientActions.test.ts` resolves every ACTIONS command). Off until a player turns one on in the editor.
 */
export interface ClientActionDef {
  id: string;
  label: string;
  icon: string;
}

export const CLIENT_ACTIONS: readonly ClientActionDef[] = [
  { id: "nextchar", label: "Next Character", icon: "who" },
  { id: "stepback", label: "Step Back", icon: "stepback" },
] as const;

/**
 * The item verbs a bar slot can send with an item from the Pack (SYS-platform-beta/v15-bar-slot-kinds, AB3): `<verb> <item>`.
 * Checked by the engine's `clientActions.test.ts` like ACTIONS.
 */
export const ITEM_VERBS: readonly { label: string; command: string; resolvesTo: string }[] = [
  { label: "Use", command: "use", resolvesTo: "USE" },
  { label: "Eat", command: "eat", resolvesTo: "EAT" },
  { label: "Drink", command: "drink", resolvesTo: "DRINK" },
  { label: "Wear", command: "wear", resolvesTo: "WEAR" },
  { label: "Wield", command: "wield", resolvesTo: "WIELD" },
  { label: "Remove", command: "remove", resolvesTo: "REMOVE" },
  { label: "Read", command: "read", resolvesTo: "READ" },
] as const;

export interface DirectionDef {
  label: string;
  command: string;
  resolvesTo: string;
}

/** The movement pad's ten directions, checked by the same engine test. */
export const DIRECTIONS: readonly DirectionDef[] = [
  { label: "N", command: "n", resolvesTo: "NORTH" },
  { label: "S", command: "s", resolvesTo: "SOUTH" },
  { label: "E", command: "e", resolvesTo: "EAST" },
  { label: "W", command: "w", resolvesTo: "WEST" },
  { label: "NE", command: "ne", resolvesTo: "NORTHEAST" },
  { label: "NW", command: "nw", resolvesTo: "NORTHWEST" },
  { label: "SE", command: "se", resolvesTo: "SOUTHEAST" },
  { label: "SW", command: "sw", resolvesTo: "SOUTHWEST" },
  { label: "Up", command: "u", resolvesTo: "UP" },
  { label: "Down", command: "d", resolvesTo: "DOWN" },
] as const;
