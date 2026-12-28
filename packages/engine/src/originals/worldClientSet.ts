/**
 * The client text set a world's server sends its players (client-matchers-from-server), as one function for every place that
 * needs it: the sign-in `originals` message (net/server/serverFacts.ts) and the map-data builds (platform/clientGameData.ts),
 * whose loop lines word an alignment door with the set's reputation words (SYS-platform-beta/nav-data-server-alignment-words:
 * a build without the set said the door needed a stat). The server's own build reads the installed text; the updater's
 * prebuild and an editor sandbox read their world's text from its store (`storedWorldClientSet`).
 */
import { critLineOfWorld } from "../combat/critWord.js";
import { ContentStore } from "../content/store.js";
import { buildGameData, loadGameData } from "../data/loader.js";
import type { CommandWords } from "../shared/commandTable.js";
import type { GameData } from "../types/templates.js";
import { bootOriginals, storeProvider, storeTables } from "./bootOriginals.js";
import { type ClientOriginals, clientOriginals, worldTextOf } from "./clientSet.js";
import { factTable, factTablesLoaded } from "./factTables.js";
import { currentOriginals, setOriginals, type OriginalsText } from "./text.js";

/** The client's text with the world's crit word in place of (its `critVerb` role), so its matchers read the world's line. */
function withWorldCrit(textOf: (id: string) => string | undefined, gd: GameData): (id: string) => string | undefined {
  const line = critLineOfWorld(gd);
  return line === undefined ? textOf : (id) => (id === "1148:ab2" ? line : textOf(id));
}

const made = new WeakMap<GameData, { words: readonly CommandWords[]; text: OriginalsText | null; set: ClientOriginals }>();

/**
 * The set for `gd` under the installed game text and command words, made once per game data, word table and installed text
 * (a publish swaps the game data; a world switch installs new text).
 */
export function worldClientSet(gd: GameData, words: readonly CommandWords[] = factTablesLoaded() ? factTable("command_words") : []): ClientOriginals {
  const text = currentOriginals();
  const was = made.get(gd);
  if (was && was.words === words && was.text === text) return was.set;
  const set = clientOriginals(withWorldCrit(worldTextOf(gd.messages), gd), undefined, words);
  made.set(gd, { words, text, set });
  return set;
}

/** The set for a world whose text is not the installed one: `text` is put in for the making only (synchronous, so no tick sees it). */
export function worldClientSetWith(text: OriginalsText, words: readonly CommandWords[], gd: GameData): ClientOriginals {
  const was = currentOriginals();
  setOriginals(text);
  try {
    return clientOriginals(withWorldCrit(worldTextOf(gd.messages), gd), undefined, words);
  } finally {
    setOriginals(was);
  }
}

/**
 * The set the server will send for a stored world, read only (nothing is written):
 *  - `boot` (the updater's prebuild, prebuildMapData.ts): the text the next boot reads (bootOriginals over the live store and
 *    the game-data folder), and the world it will run (`contentDb`, or the JSON folder when null);
 *  - else (an editor sandbox, content/sandboxMapData.ts): the words and tables in `contentDb` itself.
 * null when the world has no words (the boot refuses it then; the build words no alignment door, as before).
 */
export function storedWorldClientSet(o: { contentDb: string | null; boot?: { liveDb: string; importDir: string } }): ClientOriginals | null {
  try {
    let text: OriginalsText | undefined;
    let words: readonly CommandWords[] = [];
    if (o.boot) {
      const b = bootOriginals({ contentDb: o.boot.liveDb, importDir: o.boot.importDir });
      text = b.provider;
      words = b.tables.command_words;
    } else if (o.contentDb) {
      text = storeProvider(o.contentDb);
      words = storeTables(o.contentDb)?.command_words ?? [];
    }
    if (!text) return null;
    let gd: GameData;
    if (o.contentDb) {
      const store = ContentStore.open(o.contentDb, { readonly: true });
      try {
        gd = buildGameData(store.rawContent());
      } finally {
        store.close();
      }
    } else if (o.boot) {
      gd = loadGameData(o.boot.importDir, { source: "json" });
    } else {
      return null;
    }
    return worldClientSetWith(text, words, gd);
  } catch {
    return null; // no-finding: a world the boot refuses has no set to word its map with
  }
}
