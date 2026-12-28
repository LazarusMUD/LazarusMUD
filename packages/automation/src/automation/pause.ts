/**
 * A player's line that holds a run until it is done (`SYS-platform-beta/nav-typing-pause`, `passthrough.ts` `pause`). The
 * runner keeps settling its own command meanwhile but sends nothing new. When the engine has finished the line (`done`
 * reaching its number), the run carries on from what it sees, unless the player's line can have moved them and they are no
 * longer where the run expects them: then it stops ("you moved"). A line that can't move anyone (`passthrough.ts` `mayMove`), or
 * one the game refused, is never blamed for a move (SYS-platform-beta/run-cannot-move-hold).
 */
export class PlayerPause {
  /** The player's line number to wait for; 0 = not paused. */
  private line = 0;
  private at = 0;
  /** One of the lines held for can have moved the player. */
  private moves = false;

  constructor(private readonly timeoutMs: number) {}

  get active(): boolean {
    return this.line > 0;
  }

  /** A player's line that can move them is not done yet: no escape is typed before it (`Answers.moveUnanswered`). */
  moving(linesDone: number, now: number): boolean {
    return this.moves && linesDone < this.line && now - this.at < this.timeoutMs;
  }

  hold(line: number, now: number, moves = true): void {
    if (line <= 0) return;
    this.moves = moves || (this.line > 0 && this.moves);
    this.line = Math.max(this.line, line);
    this.at = now;
  }

  /** Something else moved the player, or the game refused every line up to `linesDone`: the player's line didn't do it. */
  notMoved(linesDone = Infinity): void {
    if (this.line <= linesDone) this.moves = false;
  }

  /** The link was quiet (`LinkHold`): the player's line gets its full wait again from `now`. */
  rearm(now: number): void {
    if (this.line > 0) this.at = now;
  }

  /**
   * Called once the runner's own command has settled. `expected`: the room the run thinks the player is in (null when
   * it has no opinion). `wait`: send nothing yet. `moved`: stop. `go`: carry on.
   */
  check(expected: string | null, room: string | null, linesDone: number, now: number): "wait" | "moved" | "go" {
    if (this.line === 0) return "go";
    if (linesDone < this.line && now - this.at < this.timeoutMs) return "wait";
    this.line = 0;
    return this.moves && expected !== null && room !== expected ? "moved" : "go";
  }
}
