/**
 * SYS-platform-beta/automation-inventory-silent (owner 2026-12-23): the line a runner "sends" to read what is carried. The sender
 * (CharacterView `runnerSend`, HeadlessClient `say`) turns it into a numbered silent read (`query` `pack` with `line`): the game
 * prints nothing, and the pack comes once every line before it has finished, then `done` counts it. So a wait for it ends as a
 * wait for any line does, on its own number, never on a frame a screen asked for or one from before a buy.
 *
 * Its control character keeps it apart from an `i` the player types or records in a path, which stays loud. The game drops such
 * characters from a typed line, so a sender that missed it would still only type `i`.
 */
export const READ_PACK = "\u0001i";

/**
 * SYS-platform-beta/automation-look-silent (owner 2026-12-23): automation's own looks, read the same silent, numbered way. This one is
 * the room again (`query` `room`): who is here, the floor, or that it can't be seen (`StreamCore` `roomRead`). It never shows a room the
 * terminal has not shown; there, and where the terminal still says dark, the stream types the one real `look` itself (`lookAgain`).
 */
export const READ_ROOM = "\u0001l";

/** How hurt the monster `name` is (`query` `wound`): the health line `look <name>` would print (`StreamCore` `woundRead`). */
export const readWound = (name: string): string => `${READ_ROOM} ${name}`;

/** A silent read, no line of the game's: nothing can refuse it as a command, and it clears no SNEAK. */
export const isSilentRead = (text: string): boolean => text.startsWith("\u0001");
