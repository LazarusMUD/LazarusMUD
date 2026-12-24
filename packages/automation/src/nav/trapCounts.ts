/**
 * A trap exit's searches and disarms before the walk through (`TravelRunner.trapPrep`, `SYS-platform-beta/nav-trap-search-disarm`,
 * owner s600), and a party member's at its leader's trap exit (`automation/partyTrap.ts`, party-trap-assist, owner s736: "with the
 * solo runner's counts"). `search <dir>` finds a type-9 trap on a roll under Traps (search.ts) and a find ends the searching;
 * `disarm trap <dir>` rolls the disarm skill (disarm.ts), and a bad miss can hurt (the rest and run marks apply between tries).
 * Out of tries: the walk goes through, as before.
 */
// cap: owner s600 counts for the solo runner (nav-trap-search-disarm)
export const TRAP_SEARCHES = 3;
// cap: owner s600 counts for the solo runner (nav-trap-search-disarm)
export const TRAP_DISARMS = 5;
/** A disarmed trap re-arms 300 s later (exitRelock, disarm.ts): one disarmed less than this ago is walked through. */
// cap: source packages/engine/src/world/exitRelock.ts, the 300 s re-arm, less a margin
export const TRAP_REARM_MS = 290_000;
