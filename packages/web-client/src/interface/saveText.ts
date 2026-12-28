import { stripAnsi } from "@lazarus/automation/model/stream/ansi-strip";
import { lineTimeSeconds, type ChatLine } from "../chat/chatLog.js";

/**
 * SYS-platform-beta/mudplay-save-text-to-file (owner s772 pick 3, adopt): the game text, or the chat tab on screen, as a plain text
 * file the player downloads. Only what this client already shows (the terminal's log, the chat pane's lines): nothing is asked of
 * the server. Colours and cursor moves are taken out; the words are the game's, line for line.
 */

/** The terminal's writes (escape codes and all) as plain lines: no colour, no cursor moves, no trailing spaces, `\n` ends. */
export function plainGameText(raw: string): string {
  const lines = raw.replace(/\r\n/g, "\n").split("\n").map(screenLine);
  while (lines.length > 0 && lines[0] === "") lines.shift();
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.length ? lines.join("\n") + "\n" : "";
}

/** One line as the screen ends up showing it: a lone `\r` returns to the start and what follows writes over (a prompt redrawn). */
function screenLine(line: string): string {
  let out = "";
  for (const part of line.split("\r")) {
    const text = stripAnsi(part).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
    out = text + out.slice(text.length);
  }
  return out.replace(/\s+$/, "");
}

/** A chat tab's lines, oldest first, each with the time this client got it (the pane's own stamp, to the second). */
export function chatText(lines: readonly ChatLine[]): string {
  return lines.map((l) => `[${lineTimeSeconds(l.at)}] ${l.text}`).join("\n") + (lines.length ? "\n" : "");
}

/** The file's name: what it holds and when, in local time ("Brannoc game text 2026-12-09 1830.txt"). */
export function saveFileName(what: string, now: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}${p(now.getMinutes())}`;
  const safe = what.replace(/[\\/:*?"<>|\x00-\x1f]+/g, " ").replace(/\s+/g, " ").trim();
  return `${safe || "game text"} ${stamp}.txt`;
}

/** Hands the browser a text file to save (the Account panel's export does the same with its JSON). */
export function downloadText(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000); // a slow save dialog still finds the file
}
