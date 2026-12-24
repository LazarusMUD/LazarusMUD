/**
 * SERVER SETTINGS — the values vanilla treats as server configuration rather than as
 * constants of a mechanic (F-106).
 *
 * WHY THIS FILE EXISTS. The surface-enumeration gate's first question is "instance, or one
 * row of a table?", and `const GENRATE_SECONDS = 5` failed it: the value is correct for
 * this server, but it is a *setting*, so a different server makes the engine wrong with no
 * signal. That is the same shape as the poison-30 near-miss, where a captured instance was
 * nearly written down as the rule.
 *
 * WHAT THE INVESTIGATION ACTUALLY FOUND (2026-07-28), which is not what F-106 assumed.
 * The finding expected a `.MCV`/ini key to read with a fallback. There is no such key:
 * `WCCMMUD.ini` holds 23 keys, all `SYS_*` permission keys plus `EXP_IN_TOPGANG` and
 * `CODEC_OF_TWINKS`, and neither `genrate` nor `DEATH_THRESHOLD` is among them. (Which
 * also means the precedent F-106 cited — "`index.ts` reads DEATH_THRESHOLD from config" —
 * is reading a key vanilla never defines, so it *always* falls back.)
 *
 * `genrate` is instead a RUNTIME SYSOP SETTING held in the DLL's data segment. The sysop
 * `configure` command exposes it (its option list is), writing after an `ATOL`, refusing values below 1, and
 * `SHOW` prints the whole block. Those `PRF` format strings are what name these values,
 * and each entry below cites its line by id; there is no guesswork left in the identification.
 *
 * THE SWEEP F-106 ASKED FOR, done once rather than per-tier: **every** background cadence
 * is a variable in the same block, not just spawn. Module boot registers six periodic
 * tasks
 *
 *     _MY_RTKICK(0xd6f,...) <- monster generation (spawn) — this file
 *     _MY_RTKICK(0xda7,...)
 *     _MY_RTKICK(0x8a0,...)
 *     _MY_RTKICK(0x9df,...)
 *     _MY_RTKICK(0x3a4,...)
 *     _MY_RTKICK(0xe2e,...)
 *     RTKICK(..., 0xa21,...)
 *
 * So the FAST/MEDIUM/ENERGY/SLOW tiers F-083 measured at 1/3/5/30 s are themselves
 * settings. They are NOT lifted into this file yet, deliberately: F-083 measured their
 * delivered periods but did not tie each measured tier to a specific slot, and
 * writing an unproven mapping down would be worse than leaving it stated. That pairing is
 * the open half of F-106 and is recorded on the ledger rather than guessed at here.
 */

/**
 * One vanilla server setting: what the sysop `configure SHOW` screen calls it, where it
 * lives in the DLL, and the value this server runs.
 */
export interface ServerSetting {
  /** The DLL data-segment symbol, so the provenance survives a rename here. */
  readonly symbol: string;
  /**
   * What the setting is, in our own words (sysop-only, so not game text: dll-originals.md §B, ADR-0021). The DLL's
   * `configure SHOW` format string is cited by id in `labelId`, never copied.
   */
  readonly label: string;
  /** The DLL string id of the vanilla `SHOW` line this setting prints on. */
  readonly labelId: string;
  /**
   * This server's value — OMITTED where nothing has measured it. An absent value is a
   * deliberate statement that the number is unknown; inventing one would be exactly the
   * unbacked claim this file was written to prevent.
   */
  readonly value?: number;
}

/**
 * The block the sysop `configure SHOW` command prints, in its own order
 * . Only `monsterGenerationRate` is consumed by the engine so
 * far; the rest are recorded because knowing a value is a SETTING is the point of the
 * finding, and because a later reader should not have to re-derive this list to answer
 * "is this number configurable?".
 *
 * Entries without a `value` have not been measured, and none is invented for them.
 * (no-finding: the unvalued entries — credit consumption, poll/init rate, user ceiling —
 * are BBS host and licensing concerns, not game mechanics, so they are outside
 * the faithfulness scope per FAITHFULNESS §1a rather than being deferred gameplay.)
 */
export const VANILLA_SERVER_SETTINGS = {
  /**
   * Seconds between monster-generation passes — the spawn subsystem's cadence.
   *
   * 5 is this server's value, corroborated two ways: the sysop label says the units are
   * SECONDS, and F-062's byte-exact capture measured ~5.75 s, which F-083 later explained
   * as a nominal 5 delivered ~13 % late under load. Sysop-settable at runtime with a
   * minimum of 1 (`ATOL` then `if (value < 1) return`).
   */
  monsterGenerationRate: {
    symbol: "",
    label: "How often monsters generate, in seconds",
    labelId: "11e8:17e0", // also the short form
    value: 5,
  },
  /**
   * Minutes a room waits after its last kill before it may regenerate (sysop `MINWAIT`),
   * used by `_GENERATE_MONSTER` when the room's own RegenDelay (0x5b3) is 0 (F-172,
   * world/generate.ts). 5 is the value after module init, read back from the DLL data
   * segment by the driven lair rig (fixtures/driven/lair-spawn-on-entry.json `readGlobals`).
   * Not to be confused with F-088's per-template `RegenTime` (a unique's jittered cooldown).
   */
  minutesBeforeRegenerating: {
    symbol: "",
    label: "Minutes a room waits after a kill before it regenerates",
    labelId: "11e8:1809",
    value: 5,
  },
  /**
   * Concurrent-user ceiling (sysop `MAXUSERS`, clamped to, the licence
   * maximum). 256 is evidenced: the registered branch sets both to 0x100, while the
   * limited branch sets 0x10.
   */
  maximumUsersInGame: {
    symbol: "",
    label: "Most players in the game at once",
    labelId: "11e8:1895",
    value: 256,
  },
} as const satisfies Record<string, ServerSetting>;

/**
 * The spawn cadence in seconds.
 *
 * Deliberately a function, not a re-exported constant: reading it through one accessor is
 * what makes "this is a setting" true at the call site rather than only in a comment, and
 * it is the seam a future config source plugs into. Nothing overrides it today because
 * vanilla exposes no file-level key for it — only the runtime sysop command.
 */
export function monsterGenerationRateSeconds(): number {
  return VANILLA_SERVER_SETTINGS.monsterGenerationRate.value;
}

/** Every setting recorded here, for the test that keeps the labels honest. */
export const ALL_SERVER_SETTINGS: readonly ServerSetting[] = Object.values(VANILLA_SERVER_SETTINGS);
