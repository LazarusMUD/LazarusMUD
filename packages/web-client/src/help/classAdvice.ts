/**
 * SYS-platform-beta/help-class-stat-advice: one short stat suggestion per playable class, drafted from the game's own class
 * help pages and the per-stat help topics (Strength, Agility, Intellect, Willpower, Health, Charm). Draft text: the owner
 * edits it. An entry shows only once the owner approves it (`approved: true`). Each is keyed by its class's id
 * (SYS-platform-beta/client-class-gates-by-id): a world that renames the class shows it under the world's name; a class the
 * world doesn't have gets none.
 */
import type { ClassAdvice } from "./types.js";

export const CLASS_ADVICE: readonly ClassAdvice[] = [
  {
    classId: 1,
    className: "Warrior",
    advice:
      "Raise Strength first: it helps you hit, adds to your damage, and sets how much you can carry. Raise Health next, because it sets your starting Hit Points and the Hit Points you gain each level. Agility comes next: it makes your attacks quicker, and fewer of them miss.",
    sources: [
      { kind: "game", topic: "Warriors" },
      { kind: "game", topic: "Strength" },
      { kind: "game", topic: "Health" },
      { kind: "game", topic: "Agility" },
    ],
    approved: true,
  },
  {
    classId: 2,
    className: "Witchunter",
    advice:
      "Raise Strength first: it helps you hit and adds to your damage. Raise Health next for more Hit Points each level. Willpower is the main part of Magic Resistance, and the Willpower help page names the Witchunter as a class that gains a lot from it.",
    sources: [
      { kind: "game", topic: "Witchunters" },
      { kind: "game", topic: "Strength" },
      { kind: "game", topic: "Health" },
      { kind: "game", topic: "Willpower" },
    ],
    approved: true,
  },
  {
    classId: 3,
    className: "Paladin",
    advice:
      "Raise Strength first: it helps you hit, adds to damage, and sets how much you can carry. Raise Health next for Hit Points. Willpower is the stat priestly spells use, so it matters for your Priest magic.",
    sources: [
      { kind: "game", topic: "Paladins" },
      { kind: "game", topic: "Strength" },
      { kind: "game", topic: "Health" },
      { kind: "game", topic: "Willpower" },
    ],
    approved: true,
  },
  {
    classId: 4,
    className: "Cleric",
    advice:
      "Raise Willpower first: it is the stat priestly characters use for spell-casting. Raise Health next for more Hit Points and faster healing. Strength helps you hit and do damage in the fights Clerics prefer.",
    sources: [
      { kind: "game", topic: "Clerics" },
      { kind: "game", topic: "Willpower" },
      { kind: "game", topic: "Health" },
      { kind: "game", topic: "Strength" },
    ],
    approved: true,
  },
  {
    classId: 5,
    className: "Priest",
    advice:
      "Raise Willpower first: the help page calls it a must for any priestly character because spells use it. Raise Health next, because everyone takes damage and Health gives you Hit Points. Strength helps a caster too, for the fights where your mana runs out.",
    sources: [
      { kind: "game", topic: "Priests" },
      { kind: "game", topic: "Willpower" },
      { kind: "game", topic: "Health" },
      { kind: "game", topic: "Strength" },
    ],
    approved: true,
  },
  {
    classId: 6,
    className: "Missionary",
    advice:
      "Raise Willpower first: Priest spells use it. Raise Agility next, because it is part of Stealth, Traps, and Lockpicking. Raise Health after that for more Hit Points.",
    sources: [
      { kind: "game", topic: "Missionary" },
      { kind: "game", topic: "Willpower" },
      { kind: "game", topic: "Agility" },
      { kind: "game", topic: "Health" },
    ],
    approved: true,
  },
  {
    classId: 7,
    className: "Ninja",
    advice:
      "Raise Agility first: it is part of Stealth and Traps, and it helps your Accuracy, critical hits, and Dodge. Raise Intellect next, because it also helps critical hits, Tracking, Lockpicking, Stealth, and Traps. Raise Health after that for more Hit Points.",
    sources: [
      { kind: "game", topic: "Ninjas" },
      { kind: "game", topic: "Agility" },
      { kind: "game", topic: "Intellect" },
      { kind: "game", topic: "Health" },
    ],
    approved: true,
  },
  {
    classId: 8,
    className: "Thief",
    advice:
      "Raise Agility first: the help page recommends it for thieves, and it is part of Traps, Thievery, Stealth, and Lockpicking. Raise Intellect next, because it helps the same skills. Raise Health after that for more Hit Points.",
    sources: [
      { kind: "game", topic: "Thief" },
      { kind: "game", topic: "Agility" },
      { kind: "game", topic: "Intellect" },
      { kind: "game", topic: "Health" },
    ],
    approved: true,
  },
  {
    classId: 9,
    className: "Bard",
    advice:
      "Raise Charm first: Bard spells depend on it more than on any other stat. Raise Agility next, because it is part of Traps, Thievery, Stealth, and Lockpicking. Raise Health after that for more Hit Points.",
    sources: [
      { kind: "game", topic: "Bards" },
      { kind: "game", topic: "Charm" },
      { kind: "game", topic: "Agility" },
      { kind: "game", topic: "Health" },
    ],
    approved: true,
  },
  {
    classId: 10,
    className: "Gypsy",
    advice:
      "Raise Intellect first: it is the main stat for Mage spells, and it also helps Traps, Thievery, Stealth, and Lockpicking. Raise Agility next, because it is part of the same skills. Raise Health after that for more Hit Points.",
    sources: [
      { kind: "game", topic: "Gypsy" },
      { kind: "game", topic: "Intellect" },
      { kind: "game", topic: "Agility" },
      { kind: "game", topic: "Health" },
    ],
    approved: true,
  },
  {
    classId: 11,
    className: "Warlock",
    advice:
      "Raise Intellect first: it is the main stat for Mage spells. Raise Strength next, because it helps you hit and adds to damage. Raise Health after that for more Hit Points.",
    sources: [
      { kind: "game", topic: "Warlocks" },
      { kind: "game", topic: "Intellect" },
      { kind: "game", topic: "Strength" },
      { kind: "game", topic: "Health" },
    ],
    approved: true,
  },
  {
    classId: 12,
    className: "Mage",
    advice:
      "Raise Intellect first: it is the main stat for Mage spells, and a Mage who has little of it struggles. Raise Health next, because it sets your Hit Points and Mages have few. Strength helps for the fights where your mana runs out.",
    sources: [
      { kind: "game", topic: "Mages" },
      { kind: "game", topic: "Intellect" },
      { kind: "game", topic: "Health" },
      { kind: "game", topic: "Strength" },
    ],
    approved: true,
  },
  {
    classId: 13,
    className: "Druid",
    advice:
      "Raise Willpower and Intellect first: Druids use both for their spells. Raise Health next for more Hit Points and faster healing.",
    sources: [
      { kind: "game", topic: "Druids" },
      { kind: "game", topic: "Intellect" },
      { kind: "game", topic: "Willpower" },
      { kind: "game", topic: "Health" },
    ],
    approved: true,
  },
  {
    classId: 14,
    className: "Ranger",
    advice:
      "Raise Agility and Strength first: they help you hit, and Agility is part of Stealth. Willpower and Intellect both power Druid spells, so raise those next if you want to cast well.",
    sources: [
      { kind: "game", topic: "Rangers" },
      { kind: "game", topic: "Agility" },
      { kind: "game", topic: "Strength" },
      { kind: "game", topic: "Intellect" },
      { kind: "game", topic: "Willpower" },
    ],
    approved: true,
  },
  {
    classId: 15,
    className: "Mystic",
    advice:
      "Raise Agility first: your attacks are quicker and miss less, and it adds to your critical hits and Dodge. Raise Health next for more Hit Points. Strength helps you hit and do damage.",
    sources: [
      { kind: "game", topic: "Mystic" },
      { kind: "game", topic: "Agility" },
      { kind: "game", topic: "Health" },
      { kind: "game", topic: "Strength" },
    ],
    approved: true,
  },
];
