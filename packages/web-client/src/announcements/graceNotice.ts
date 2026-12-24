/**
 * SYS-platform-beta/resume-after-grace-notice (side F14, owner s491): the client's automatic resume came back after the
 * reconnect grace ran out (or the server restarted: live s494), so the character had been logged out and was entered again. The client says so in one line;
 * the game's own text is unchanged.
 */
export function graceEndedText(name: string): string {
  const who = name.trim() || "Your character";
  return `${who} was logged out while disconnected, and is back in the Realm.`;
}
