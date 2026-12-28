import { formatCopper } from "../model/currency.js";

/** One death in an offline run (engine offline/offlineReport.ts `OfflineCard.deaths`). */
export interface OfflineDeath {
  room: string;
  roomName: string;
  fighting: string;
  /** Who struck the last blow that hurt the character (a monster's name with its article, or a player's name); absent or "" when unknown. */
  killedBy?: string;
  gear: string[];
  at: number;
}

/**
 * A character's last offline run as the server lists it (ADR-0027 amended s353; engine offline/offlineReport.ts `OfflineCard`).
 * It holds only what the character saw in the game's output.
 */
export interface OfflineCard {
  running: boolean;
  target: string;
  startedAt: string;
  endedAt: string | null;
  why: string;
  quit: boolean;
  levelFrom: number;
  levelTo: number;
  livesLeft: number;
  seen: boolean;
  xp: number;
  kills: number;
  copper: number;
  items: Record<string, number>;
  deaths: OfflineDeath[];
  /** The wind-down ran out of time and the character was hung up here (engine `OfflineReport.leftIn`). */
  leftIn?: { room?: string; roomName: string; hp: number; maxHp: number };
}

/** The picker shows the card instead of entering when the run is going or its report is unseen. */
export function needsCard(card: OfflineCard | undefined): card is OfflineCard {
  return !!card && (card.running || !card.seen);
}

/** "2 hours 5 minutes", "40 minutes", "under a minute". */
export function spanText(ms: number): string {
  const mins = Math.floor(Math.max(0, ms) / 60_000);
  if (mins < 1) return "under a minute";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const part = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  return [h ? part(h, "hour") : "", m ? part(m, "minute") : ""].filter(Boolean).join(" ");
}

const sentence = (t: string): string => (/[.!?]$/.test(t) ? t : `${t}.`);

export interface CardDeath {
  /** "Killed by the rat in the Docks.", else "Killed in the Docks while fighting a rat." */
  text: string;
  /** "It wore: a sword, a helm." (null when nothing is listed) */
  gear: string | null;
}

export interface CardModel {
  /** Plain one-idea sentences, in order. */
  lines: string[];
  deaths: CardDeath[];
  /** After the deaths: lives, why it stopped, how it ended, the way back to the body. */
  notes: string[];
  /** The main button: "Take Over" while the run is going, else "Enter the Realm". */
  mainLabel: string;
}

/** The card's words. */
export function cardModel(card: OfflineCard): CardModel {
  const lines: string[] = [];
  if (card.target) lines.push(`It played ${card.target}.`);
  const start = Date.parse(card.startedAt);
  if (card.running) lines.push("Still playing now.");
  else if (card.endedAt && !Number.isNaN(start)) {
    const end = Date.parse(card.endedAt);
    if (!Number.isNaN(end)) lines.push(`It played for ${spanText(end - start)}.`);
  }
  const items = Object.entries(card.items).filter(([, n]) => n > 0);
  const levelled = card.levelTo > card.levelFrom;
  if (card.xp > 0) lines.push(`Experience gained: ${card.xp.toLocaleString("en-US")}.`);
  if (card.kills > 0) lines.push(`Monsters killed: ${card.kills.toLocaleString("en-US")}.`);
  if (card.copper > 0) lines.push(`Coins: ${formatCopper(card.copper)}.`);
  if (items.length) lines.push(`Items picked up: ${items.map(([name, n]) => `${name} × ${n}`).join(", ")}.`);
  if (levelled) lines.push(`It went from level ${card.levelFrom} to level ${card.levelTo}.`);
  if (!card.xp && !card.kills && !card.copper && !items.length && !levelled) lines.push("It gained nothing.");

  const deaths = card.deaths.map((d): CardDeath => ({
    text: d.killedBy
      ? `Killed by ${d.killedBy.replace(/^(The|An?) /, (a) => a.toLowerCase())} in ${d.roomName}.`
      : `Killed in ${d.roomName}${d.fighting ? ` while fighting ${d.fighting}` : ""}.`,
    gear: d.gear.length ? `It wore: ${d.gear.join(", ")}.` : null,
  }));

  const notes: string[] = [];
  if (deaths.length) notes.push(`Lives left: ${card.livesLeft}.`);
  if (card.why) notes.push(sentence(card.why));
  if (!card.quit && !card.running && card.leftIn) {
    const where = card.leftIn.roomName ? ` in ${card.leftIn.roomName}` : "";
    notes.push(`It couldn't get away in time and was disconnected${where} with ${card.leftIn.hp}/${card.leftIn.maxHp} HP.`);
  } else if (!card.quit && !card.running) notes.push("It was disconnected instead of logging off.");
  if (deaths.length) notes.push("Once you're in, if Travel lists \"Outside … (your body)\", choose it to go back for your things.");
  return { lines, deaths, notes, mainLabel: card.running ? "Take Over" : "Enter the Realm" };
}
