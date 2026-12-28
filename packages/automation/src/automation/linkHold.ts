/**
 * client-travel-stops-on-silent-drop: the server beats every 10 s, so "the game didn't answer" means something only while
 * frames arrive. A silent cut is not seen by the page for up to 25 s (`LIVENESS_DEAD_MS`, visible) or until the close
 * (hidden), so a runner's 20 s answer watchdog fired first and turned the run off for a link fault, not a game one.
 *
 * The page says when the link is quiet (`watch`; the web client's `linkQuiet`: no frame for `LINK_QUIET_MS`, or no game
 * socket). While it is, a runner holds: it sends nothing and decides nothing, so no watchdog can fire. The first decision
 * after the link speaks again gets `resumed`, and the runner re-arms its watchdog stamps from then. A stopped run is never
 * touched: the hold only pauses one that is going.
 */
export class LinkHold {
  private quiet: () => boolean = () => false;
  private held = false;

  watch(quiet: () => boolean): void {
    this.quiet = quiet;
  }

  /** `hold`: send nothing this decision. `resumed`: the link is back after a hold; re-arm the watchdogs, then decide. */
  check(): "hold" | "resumed" | "go" {
    if (this.quiet()) {
      this.held = true;
      return "hold";
    }
    if (!this.held) return "go";
    this.held = false;
    return "resumed";
  }
}

/**
 * SYS-platform-beta/loop-stops-after-cut: a resume on a new socket reads every line of the old one as finished, before the
 * server's first room push, so a move sent into the cut looked refused (still in the room it left) whether it was lost, ran with its
 * answer lost, or still waits in the server's queue. A loop then avoided the exit, and a lap with one way through stopped.
 *
 * So when a move was on its way over a resume, the runner first types one bare Enter: the server answers it after the resume's
 * pushes and after every line it still held, so once it is done the room shown is the room the character is in.
 */
export class RelinkSync {
  private seen: number | null = null;
  private wait: { line: number; at: number } | null = null;

  /**
   * `wait`: decide nothing yet. `late`: the Enter went unanswered for `timeoutMs`. `synced`: the room is true again; a move still in the
   * room it left never ran, or its refusal was not heard, so it is sent again and never counted as refused.
   */
  check(v: { linesDone: number; relinks?: number }, moving: boolean, now: number, timeoutMs: number, enter: () => number): "go" | "wait" | "late" | "synced" {
    const relinks = v.relinks ?? 0;
    const again = this.seen !== null && this.seen !== relinks;
    this.seen = relinks;
    if (again && (moving || this.wait)) this.wait = { line: enter(), at: now };
    if (!this.wait) return "go";
    if (v.linesDone < this.wait.line) return now - this.wait.at >= timeoutMs ? "late" : "wait";
    this.wait = null;
    return "synced";
  }

  /** The link was quiet: the Enter gets its full wait again from `now`. */
  rearm(now: number): void {
    if (this.wait) this.wait.at = now;
  }
}
