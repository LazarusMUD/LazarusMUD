/**
 * SYS-platform-beta/grace-notice-on-deliberate-enter (owner s754): the grace notice (announcements/graceNotice.ts)
 * (resume-after-grace-notice, F14) is for an entry the player did not choose: a drop's resume tries, the resume after a
 * restart while in the game, or the Connection lost card's Reconnect. Enter from the character list is also a token
 * `resume` with `enter:true`, so the server sends `graceEnded` for it too whenever nothing was held (after a quit, after a
 * restart). The client tells them apart: the notice is due only when this view's character was in the game on an earlier
 * connection (or on this socket before a restart's relink).
 *
 * An Enter chosen at the character list after a page reload, and the other characters that pick brings back, are first entries:
 * no notice. A reload that enters by itself (client-reload-lands-in-list) is not the player's choice and the characters were in
 * the game on the page before: `returning`, so the notice is due if the server held nothing.
 */
export class GraceEntry {
  private inGame: boolean;
  private due = false;

  constructor(returning = false) {
    this.inGame = returning;
  }

  /** The player chose Enter (the character list or the Characters panel): the next entry is theirs. */
  enterChosen(): void {
    this.inGame = false;
  }

  /** The server answered an entering connection with `session`: the character is in the game now. */
  entered(): void {
    this.due = this.inGame;
    this.inGame = true;
  }

  /** Whether a `graceEnded` after the latest entry is shown. */
  noticeDue(): boolean {
    return this.due;
  }
}
