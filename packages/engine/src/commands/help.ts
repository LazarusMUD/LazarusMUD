import type { CommandHandler } from "./dispatch.js";
import type { GameData, HelpTopic } from "../types/templates.js";
import { ljnsame } from "./items.js";
import { conversionRatesBlock } from "./look.js";
import { xpNeededSplit } from "../player/leveling.js";
import { dll, dllLine } from "../originals/text.js";

/**
 * DLL `help_text(topic)` (recovered source): the help texts are WCCMMHLP.MSG pairs (topic string HL1Tn, text HL1B
 * n+1) walked in file order; the first whose topic string `ljnsame()`s the typed text (a case-insensitive beginning of the text starting at
 * any word of the topic string) shows its text, `%c` standing for the say / yell characters (`prfmsg(msgnum+1, talkchar, yellchar)`, the
 * TALKCHAR / YELLCHAR defaults), then `\r`. The last pair is the fixed end marker "Help ?". The built-in topics (races, classes) run
 * after the search whatever it found. Driven (SYS-help-map/residual-strings): scripts/dll-driver/configs/strings_help.json,
 * commands/help.drivenTrace.test.ts.
 */
const TALKCHAR = ".";
const YELLCHAR = '"';
const HLPENDMARK = "Help ?";
/** `HLPWIDTH`: the widest `help topics` line, in columns. */
const HLPWIDTH = 79;
/** ANSI_NORMAL / ANSI_GREY (the module's colour strings, 1118:…): `display_race_list(1)` / `display_class_list(1)` open with the first, each name with the second. */
const ANSI_NORMAL = "\x1b[0;37;40m";
const ANSI_GREY = "\x1b[0;37m";

/** `prfmsg`'s format: `%c` takes the talk character, then the yell character; `%%` is a percent sign (the class / race pages print "185%"). */
function substituteChars(body: string): string {
  let n = 0;
  return body.replace(/%([c%])/g, (_m, k: string) => (k === "%" ? "%" : n++ === 0 ? TALKCHAR : YELLCHAR));
}

/**
 * `help topics`: the first word of every topic string (skpwrd cuts at the first blank, so a string that starts with a
 * blank gives an empty entry), `, ` after each, a line break before the word that would pass column 79; the end marker closes it as "Help ?.".
 */
function topicList(topics: HelpTopic[]): string {
  let out = `${ANSI_NORMAL}${dllLine("1180:3c")}\n`;
  let col = 0;
  for (const t of topics) {
    if (t.keywords === "__index__") continue;
    if (t.keywords.toLowerCase() === HLPENDMARK.toLowerCase()) { // sameas(): case-blind
      col += 1 + t.keywords.length;
      if (col > HLPWIDTH) {
        out += "\n";
        col = 0;
      }
      out += `${t.keywords}.`;
      return out;
    }
    const word = t.keywords.split(" ")[0] ?? "";
    col += 2 + word.length;
    if (col > HLPWIDTH) {
      out += "\n";
      col = 2 + word.length;
    }
    out += `${word}, `;
  }
  return out;
}

/** Who the experience table is for: the in-game player; at the main menu there is none (the menu's `exp` prints only the header, live s271). */
export interface HelpReader {
  level: number;
  classId: number;
  raceId: number;
}

/**
 * `help_text(topic)` as the chunks it prints, each a line or block of its own (the command sends each; the main menu joins them).
 * `null` / empty is `help_text(NULL)`, the overview (HL1B0).
 */
export function helpText(gameData: GameData, query: string | null, reader: HelpReader | null): string[] {
  const topics = gameData.helpTopics;
  if (!topics || topics.length === 0) return ["No help available."];
  const q = (query ?? "").trim();
  const out: string[] = [];
  // `help_text(NULL)` (HELP alone): the overview screen, HL1B0.
  if (q.length === 0) {
    const index = topics.find((t) => t.keywords === "__index__");
    if (index) out.push(substituteChars(index.body).replace(/\r?\n$/, "")); // the menu ends on its last line (driven at HP -5: command-words.json D-help)
    return out;
  }

  if (ljnsame(q, "Topics")) return [topicList(topics)];

  let found = false;
  for (const topic of topics) {
    if (topic.keywords === "__index__") continue;
    if (ljnsame(q, topic.keywords)) {
      out.push(substituteChars(topic.body));
      found = true;
      break;
    }
  }

  // Built-in topics, tried whatever the search found (the text above is their header).
  if (ljnsame(q, dll("1180:82"))) {
    // The experience for ten levels: from level 1 up to level 5, else 4 below to 5 above the player's own; each row is
    // labelled level+1 and shows `_NEW_CALC_EXP_NEEDED(level, class exp + race exp)` (billions in front once there are any, the remainder
    // padded to nine digits). A missing class / race record shows no table (the main menu has no character loaded: header only).
    const cls = reader ? gameData.classes.get(reader.classId) : undefined;
    const race = reader ? gameData.races.get(reader.raceId) : undefined;
    if (reader && cls && race) {
      found = true;
      const first = reader.level > 5 ? reader.level - 4 : 1;
      const last = reader.level > 5 ? reader.level + 5 : 10;
      const rows = [...dllLine("1180:9a").split("\r"), dllLine("1180:af")];
      for (let level = first; level <= last; level++) {
        const { billions, remainder } = xpNeededSplit(level + 1, cls.expModifier + 100 + race.expModifier);
        rows.push(`  ${String(level + 1).padStart(2)}     ${billions !== 0 ? `${billions}${String(remainder).padStart(9, "0")}` : remainder}`);
      }
      out.push(rows.join("\n"));
    }
  } else if (ljnsame(q, "classes")) {
    out.push(ANSI_NORMAL + [...gameData.classes.values()].map((c) => `${ANSI_GREY}${c.name}`).join("\n"));
    found = true;
  } else if (ljnsame(q, "races")) {
    out.push(ANSI_NORMAL + [...gameData.races.values()].map((r) => `${ANSI_GREY}${r.name}`).join("\n"));
    found = true;
  } else if (ljnsame(q, dll("1180:ec"))) {
    out.push(conversionRatesBlock().join("\n"));
    found = true;
  } else if (ljnsame(q, "actions")) {
    // `_DISPLAY_LIST_OF_ACTIONS`: every verb followed by a blank (the host wraps at 79 columns), same as the ACTION command.
    out.push([...gameData.actions.values()].map((a) => `${a.name} `).join(""));
    found = true;
  }

  // Nothing matched: no residue-colour of its own (the dispatcher's PRF residue opens the line, live n4a-help-residual `ESC[37;40m`).
  if (!found) out.push(dllLine("1180:10e"));
  return out;
}

export const helpCommand: CommandHandler = {
  name: "help",
  priority: 10,
  execute(ctx) {
    for (const chunk of helpText(ctx.gameData, ctx.args, ctx.player)) ctx.send(chunk);
  },
};
