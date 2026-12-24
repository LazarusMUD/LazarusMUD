// The offline run's report and the character list's card for it (ADR-0027 amended s353): the wire shape the engine's
// offline runner keeps and sends (engine offline/offlineReport.ts parses and builds it).
/** One death as the character saw it (web-client `RunDeath`, restated: the engine's build never imports web-client). */
export interface RunDeath {
  room: string;
  roomName: string;
  fighting: string;
  /** Who struck the last blow that hurt the character, as the game's line named them; "" when unknown (offline-killer-line). */
  killedBy?: string;
  gear: string[];
  at: number;
}

/** What a run gained so far (web-client `RunTally`). */
export interface RunTally {
  xp: number;
  kills: number;
  copper: number;
  items: Record<string, number>;
  deaths: RunDeath[];
}

export interface OfflineReport extends RunTally {
  /** What the run played: the runner's own name for its loop or destination. */
  target: string;
  startedAt: string;
  /** Null while the run is going. */
  endedAt: string | null;
  /** Why it stopped, in the runner's or the server's words; empty while going. */
  why: string;
  /** True when the character left by `quit`; false when it was hung up (the runner could not quit in time, a restart). */
  quit: boolean;
  levelFrom: number;
  levelTo: number;
  livesLeft: number;
  /** The player saw the card before entering (or took the run over from it). */
  seen: boolean;
  /**
   * Set when the wind-down ran out of time and the character was hung up where it stood (owner s356,
   * SYS-platform-beta/offline-hangup-mid-fight: vanilla's hang-up, no more), so the card can say where and how hurt.
   */
  /** `room`: `map:room`, the room the client keys its map by (runner-hangup-gear-recovery); absent in older reports. */
  leftIn?: { room?: string; roomName: string; hp: number; maxHp: number };
}

/** What the character list carries per character (protocol `CharacterSummary.offline`). */
export interface OfflineCard extends OfflineReport {
  /** The runner still plays the character. */
  running: boolean;
}
