// SYS-platform-beta/client-dead-link-lines-lost + client-online-event-faster-resume (disconnect-audit-s833 §3). A network that
// goes away says nothing: the socket stays open and takes lines for the 25 s until the page judges it dead (liveness.ts). So a
// line that hears nothing back makes the page ask the server for a word (the account's list, which it answers at once, also
// while the character waits out a move). No word either: the link is dead, so the socket ends and the resume starts at once
// (SYS-platform-beta/ws-page-resume-on-silence; before, the box closed and the socket waited out the 25 s rule, ~19 s of
// Reconnecting for nothing). The browser's own word: `offline` closes the box at once and keeps the socket (`held`: there is no
// network to resume over, and a short outage delivers everything late; any frame lets go), `online` asks, and a link that
// gives no answer then is dropped the same way.

/** A line with no frame after it for this long: ask. */
// cap: engineering the server answers a line within its 1 s tick, plus the trip
export const ASK_AFTER_MS = 2_000;
/** An ask or a beat with no frame after it for this long: no link, end the socket and resume. */
// The beta's recorded round trips, 2026-11-21 to 12-20 (metrics.db `lag_p95_ms`, 25,076 minutes with players on): median 49 ms,
// 99% of minutes under 381 ms, 99.9% under 2.4 s, worst 9.2 s; 17 minutes (0.07%) held one over 3 s, and such a link now pays
// one resume where it had a closed box. The engine's own worst pause in that time was 1.8 s (`loop_delay_ms`).
// cap: measured beta metrics.db lag_p95_ms 2026-11-21..12-20: 99.9% of minutes under 2.4 s, 17 of 25,076 over 3 s (mmud/docs/ideas/drop-cluster-2026-12-19.md "Built (s868e)")
export const ASK_ANSWER_MS = 3_000;
/** How often the page looks. */
// cap: engineering two comparisons
export const WATCH_MS = 500;
/** A visible page that has heard nothing for this long sends its own beat (SYS-platform-beta/ws-page-finds-dead-link-fast). */
// cap: engineering a fight sends frames every second or so and the engine beats every 10 s, so 3 s of nothing is already odd; one 15-byte frame per quiet page per 3 s
export const QUIET_BEAT_MS = 3_000;
/** The ask: the Characters panel's own request (protocol `characters`); its answer refreshes that list, nothing else. */
export const ASK_FRAME = JSON.stringify({ type: "characters" });

/** A beat with no frame after it for this long, on a link whose server answers beats: no link. */
// cap: measured the answer is a fixed string sent from the socket's own handler (no tick wait), so the ask's time and its measurement (ASK_ANSWER_MS) cover it
export const BEAT_ANSWER_MS = ASK_ANSWER_MS;

/**
 * `beat`: send the page's own beat (liveness.ts `BEAT_FRAME`). A connection that ended without a word (the 2026-12-19 drops,
 * mmud/docs/ideas/drop-cluster-2026-12-19.md) fails the send, the browser closes the socket and the page resumes.
 * SYS-platform-beta/ws-page-answered-beat: the server answers each beat (`BEAT_ANSWER_FRAME`), so a path that swallows packets
 * in silence shows as a beat with no answer, judged exactly as an ask with none (`drop`: end the socket, resume). A server
 * from before that never answers: the judging starts only at this socket's first answer
 * (`answered()`), and until then the beat goes on unjudged with the 25 s rule (liveness.ts `linkDead`) behind it.
 */
export type WatchStep = "ask" | "beat" | "drop" | null;

/** One signed-in game socket's watch. Times are the page clock's; `since` is the page's last return to view or wake. */
export class LinkWatch {
  private askedAt = 0;
  /** The first line sent since the last frame: a player who keeps typing must not put the ask off. */
  private waitingAt = 0;
  /** The browser said the network is back: the ask it sent is judged even with the box closed by `offline`. */
  private backOnline = false;
  /** The page's last own beat since the last frame. */
  private beatAt = 0;
  /** This socket's server answered a beat once: a beat with no answer now means no link. */
  private answers = false;
  /** The box is closed: the browser said its network is gone, and the socket waits for it. */
  held = false;

  /** A frame came: the link works. Returns whether that lets go of a hold. */
  heard(): boolean {
    const was = this.held;
    this.held = false;
    this.askedAt = 0;
    this.waitingAt = 0;
    this.backOnline = false;
    this.beatAt = 0;
    return was;
  }

  /** The frame heard was the server's answer to a beat (call with `heard()`): from here an unanswered beat is judged. */
  answered(): void {
    this.answers = true;
  }

  /** The browser lost its network: the box closes now, and an ask finds out if the link still works by another way. Returns whether to ask. */
  offline(now: number): boolean {
    if (this.held) return false;
    this.askedAt = now;
    return (this.held = true);
  }

  /** The browser has a network again: ask now, and judge by the answer. */
  online(now: number): void {
    this.backOnline = true;
    this.askedAt = now;
  }

  /**
   * `lineAt`: the last line sent, `frameAt`: the last frame heard (0 = none). A hidden page's timers are throttled, so it only
   * waits; a socket not signed in (`authed` false) has nothing to lose. With an ask out, the ask is the judge: no beat.
   * A beat to a server that answers is itself an ask (BEAT_ANSWER_MS = ASK_ANSWER_MS, one judgement for both).
   */
  look(now: number, lineAt: number, frameAt: number, since: number, visible: boolean, authed = true): WatchStep {
    if (!visible || !authed) return null;
    if (this.askedAt === 0) {
      if (lineAt <= frameAt) {
        if (now - Math.max(frameAt, since, this.beatAt) < QUIET_BEAT_MS) return null;
        this.beatAt = now;
        if (this.answers) this.askedAt = now;
        return "beat";
      }
      this.waitingAt ||= lineAt;
      if (now - Math.max(this.waitingAt, since) < ASK_AFTER_MS) return null;
      this.askedAt = now;
      return "ask";
    }
    if (now - Math.max(this.askedAt, since) < ASK_ANSWER_MS) return null;
    // ws-page-resume-on-silence: no answer in time is a dead link. Only a browser that said `offline` (held) waits, for `online`.
    return this.held && !this.backOnline ? null : "drop";
  }
}

/** The game runs on this machine (a self-hosted game played at home): the browser's `offline` says nothing about it. */
export function sameMachine(host: string): boolean {
  return host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || /^127\./.test(host);
}

/** After a drop: the player's own lines the server never said it had finished. Some may have run, so it says "may". */
export function lostLinesText(n: number): string | null {
  if (n <= 0) return null;
  return n === 1 ? "Your last command may not have reached the game." : `Your last ${n} commands may not have reached the game.`;
}
