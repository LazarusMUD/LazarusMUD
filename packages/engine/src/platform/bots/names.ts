/**
 * SYS-platform-beta/bots-accounts (ADR-0031 d5, bots.md §8 decision 10): a bot's name, made from syllable lists with an
 * injected RNG. Every name passes the creation wizard's own rules (`validateName`: letters only, 3-10 letters given, 3-18
 * family, no command word), and its given name is free: no account and no character holds it, in any case (the caller's
 * `taken` test). The account takes the given name too, so a bot reads like any player who named the account after the
 * character. The lists are ours (not game content).
 */
import { validateName } from "../../net/creation.js";
import type { Rng } from "../../util/rng.js";

const GIVEN_START = [
  "Al", "Ar", "Bal", "Bel", "Bor", "Bran", "Cal", "Cor", "Dar", "Dor", "Dun", "El", "Eld", "Fal", "Fen", "Gar", "Gil", "Gor",
  "Hal", "Hen", "Is", "Jar", "Kal", "Kor", "Lor", "Mal", "Mor", "Ned", "Nor", "Os", "Per", "Quin", "Ral", "Ren", "Ros", "Sar",
  "Sel", "Tal", "Tam", "Tor", "Ul", "Val", "Ver", "Vor", "Wen", "Wil", "Yor", "Zan",
] as const;
const GIVEN_MIDDLE = ["a", "e", "i", "o", "u", "an", "en", "ir", "ol"] as const;
const GIVEN_END = [
  "a", "ac", "an", "ar", "as", "den", "dor", "en", "er", "eth", "ia", "in", "is", "ith", "mir", "nor", "on", "or", "os", "ra",
  "ric", "rin", "ta", "us", "wen", "wyn", "ys",
] as const;
const FAMILY_START = [
  "Ash", "Black", "Bright", "Cold", "Dark", "Deep", "Dusk", "Elder", "Ember", "Fair", "Frost", "Gold", "Gray", "Green", "High",
  "Hollow", "Iron", "Long", "Moss", "Oak", "Raven", "Red", "River", "Silver", "Stone", "Storm", "Swift", "Thorn", "Wild", "Wolf",
] as const;
const FAMILY_END = [
  "bane", "blade", "born", "brook", "crest", "fall", "field", "forge", "hand", "heart", "helm", "hill", "mantle", "mere",
  "more", "ridge", "shade", "shield", "song", "stone", "vale", "ward", "water", "wind", "wood",
] as const;

/** How many names are tried before the pass gives up (the space holds tens of thousands; a full one is a real fault). */
// cap: safety bot name search retries
export const NAME_TRIES = 200;

const pick = <T>(rng: Rng, list: readonly T[]): T => list[rng.roll(0, list.length - 1)];

/** One candidate, before the rules and the taken test. Exported for the tests. */
export function candidateName(rng: Rng): { given: string; family: string } {
  const middle = rng.roll(1, 4) === 1 ? pick(rng, GIVEN_MIDDLE) : "";
  const given = pick(rng, GIVEN_START) + middle + pick(rng, GIVEN_END);
  const family = pick(rng, FAMILY_START) + pick(rng, FAMILY_END);
  return { given, family };
}

/**
 * A new bot name that passes the wizard's name rules and whose given name `taken` does not claim, or null after NAME_TRIES
 * candidates. `taken` sees the stored given name (first letter upper-cased) and must compare without case.
 */
export function generateBotName(rng: Rng, taken: (given: string) => boolean, opts: { tries?: number } = {}):
  { given: string; family: string; fullName: string } | null {
  for (let i = 0; i < (opts.tries ?? NAME_TRIES); i++) {
    const c = candidateName(rng);
    const check = validateName(c.given, c.family);
    if (!check.ok || taken(check.given)) continue;
    return { given: check.given, family: check.family, fullName: check.fullName };
  }
  return null;
}
