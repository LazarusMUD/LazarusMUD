/**
 * SYS-platform-beta/help-everyday-words: the Help search takes everyday words. Each entry adds search words the game's help or
 * the manual uses for the same thing, so "heal" finds Rest and Healer and "level up" finds Train. Only words already in a game
 * topic's keywords or a manual title are targets (`everyday.test.ts` checks each one finds something): the table points at
 * existing text, it never adds facts. Expanded words count for less than the player's own (search.ts).
 */
export const EVERYDAY_WORDS: Readonly<Record<string, readonly string[]>> = {
  attack: ["combat", "kill"],
  fight: ["combat", "attack"],
  hit: ["combat", "attack"],
  kill: ["combat", "attack"],
  monster: ["combat"],
  magic: ["spells", "cast"],
  spell: ["spells", "cast"],
  heal: ["rest", "healer", "hp"],
  healing: ["rest", "healer", "hp"],
  health: ["hp", "rest"],
  hurt: ["hp", "rest"],
  wounded: ["hp", "rest"],
  sleep: ["rest", "meditate"],
  level: ["train", "experience"],
  "level up": ["train", "experience"],
  levelling: ["train", "experience"],
  leveling: ["train", "experience"],
  xp: ["experience"],
  money: ["currency", "banking"],
  gold: ["currency"],
  coins: ["currency"],
  bank: ["banking"],
  shop: ["shops", "buy", "sell"],
  store: ["shops", "buy", "sell"],
  buy: ["shops"],
  sell: ["shops"],
  armor: ["items", "wear"],
  armour: ["items", "wear"],
  weapon: ["items", "wear"],
  equip: ["items", "wear"],
  gear: ["items", "wear"],
  inventory: ["items", "encumbrance"],
  carry: ["items", "encumbrance"],
  carrying: ["items", "encumbrance"],
  bag: ["items"],
  pvp: ["practice"],
  duel: ["practice"],
  spar: ["practice"],
  trail: ["tracking"],
  hunt: ["tracking"],
  beginner: ["tips"],
  newbie: ["tips"],
  start: ["tips"],
  first: ["tips"],
  weight: ["encumbrance"],
  heavy: ["encumbrance"],
  chat: ["communications", "gossip"],
  talk: ["communications"],
  message: ["communications", "telepathy"],
  whisper: ["telepathy"],
  group: ["party"],
  team: ["party"],
  friends: ["party"],
  die: ["lives", "death"],
  dead: ["lives", "death"],
  death: ["lives"],
  map: ["movement", "travel"],
  walk: ["movement"],
  move: ["movement"],
  go: ["movement"],
  directions: ["movement"],
  hide: ["stealth"],
  sneak: ["stealth"],
  steal: ["rob"],
  lock: ["doors"],
  door: ["doors"],
  quit: ["exit"],
  logout: ["exit", "quit"],
  stats: ["stats1", "train"],
  stat: ["stats1", "train"],
  points: ["train"],
  guild: ["gang"],
  clan: ["gang"],
};

/** The query's own words, lower case (one-letter words dropped), then each everyday word's targets that the query lacks. */
export function expandQuery(query: string): { own: string[]; extra: string[] } {
  const lower = query.toLowerCase().replace(/[^a-z0-9' -]/g, " ").replace(/\s+/g, " ").trim();
  const own = [...new Set(lower.split(" ").filter((w) => w.length > 1))];
  const extra = new Set<string>();
  const add = (k: string) => {
    for (const t of EVERYDAY_WORDS[k] ?? []) if (!own.includes(t)) extra.add(t);
  };
  for (const w of own) add(w);
  for (const k of Object.keys(EVERYDAY_WORDS)) if (k.includes(" ") && ` ${lower} `.includes(` ${k} `)) add(k);
  return { own, extra: [...extra] };
}
