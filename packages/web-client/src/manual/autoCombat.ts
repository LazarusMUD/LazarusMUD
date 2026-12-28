import { AUTOMATION_OFF } from "@lazarus/automation/model/serverOptions";
import type { ManualSection } from "./types.js";
import { said } from "../copy/gameText.js";

/**
 * Section 6 of the client manual (SYS-platform-beta/client-manual). This describes the client's Auto-combat button and the
 * settings it reads. The game's own Help covers fighting itself. Every claim, and the code that does it:
 * - The button and its tooltip; off at every page load; pressing again turns it off; the status line shows what it
 *   does or why it stopped, with a Close ×: components/AutoCombatChip.tsx `AutoCombatButton`, layout/statusModel.ts `statusLine`, automation/useAutoCombat.ts (`start`, `stop`,
 *   `dismissStatus`; the comment "Off on every page load"). On a phone the button is in Menu, on a computer in the top bar:
 *   manual/theScreen.ts, pages/CharacterView.tsx `topBarActions`.
 * - Server switch: the button is dimmed and the tooltip says automation is off on this server: pages/CharacterView.tsx
 *   (`disabled={... travel.blocked}`), serverOptions.ts `automationBlock`, `AUTOMATION_OFF`. A change to the switch mid-session
 *   turns it off: useAutoCombat.ts (`blocked` effect).
 * - What it does and never does: automation/autocombat.ts header and `decide`: attacks a foe here, moves you only in a party (`keyDoor`, `vanishStep`); players in
 *   the room do not stop it; it sends one line at a time and waits for the game to finish each; your own typed commands go
 *   first and typing does not turn it off (`holdFor`, `useAutoCombat.userCommand`); a changed setting applies at once
 *   (useAutoCombat.ts "A profile edit while it's on applies at once"), which also starts its spell and buff bookkeeping over.
 * - The foe: `foe` (a monster the game marks as possibly hostile unless its rule is Avoid or Ignore, else one set to Attack);
 *   Monsters rules Attack / Avoid / Ignore: components/SettingsCards.tsx `MonsterRules`, `RULE_LABEL`; nav/travel.ts MonsterRule.
 * - Why it stops, with the chip's words: `decide` ("Auto-combat off: you're down.", "...the game didn't answer." after
 *   `ANSWER_TIMEOUT_MS`), `combat.ts` `MAX_TRIES` (an attack that starts no fight, a rest that does not take: 3 tries), the weapon
 *   that cannot be wielded (`weaponGaveUp`, "Can't wield X: fighting with what's in hand.", off once nothing is left to fight).
 * - Below Leave the Fight (HP Below): no new fight, note "no new fight (move away to escape)": `decide`, `CombatLayer.mustRun`. It never steps away.
 *   A monster striking you is answered even then (`AutoCombat.striking`, autocombat-fight-back-below-run).
 * - Recovery: `CombatLayer.recovery`, `recover`, `noteFor`: starts below Rest Below (HP) or Recover Below (mana), goes on until both
 *   marks; 0 = never (`SettingsCards.tsx` `MarkerBar`: run, rest and recover-below read "never" at 0; hints); order kept by
 *   nav/settingsModel.ts `clampMarker` (drag) and `placeMarker` (typed, moves neighbours); mana by resting or meditating
 *   (`recoverWith`; labels in SettingsCards.tsx `GroupEditor` "manabar"); meditate that does not take falls back to rest with the note "meditate didn't take: resting instead".
 * - Heals: `healSpell`, `listHeal`, `fightHeal`, `CAST_ROUND_MS`; labels "Heal With Spells", "Cure in Fights Too" (`fightCure`; `selfCure`/`cureDue` in combat.ts), "Cure Held and Blind" (`cureHeldBlind`; combat.ts `signs`/`heldSign`/`blindSign`, Cure Items routed by `cureKindsOf`), "Which Heal", "Best Heal Available", "Heal in a Fight Below", "Keep Mana for N Heals", "By how
 *   hurt I am" (gone), "My Heals", "In Fights", "Resting", "Suggest a List": SettingsCards.tsx `HealFields`; "Keep Mana for Heals": `HealKeep`;
 *   carry-over `withHealListCarry` (healList.ts); one cast a round: `CastRound`.
 * - Heal and cure items (SYS-platform-beta/automation-item-use, owner picks H-A + C-A, s684): `CombatLayer.healItem`, `cureItem`,
 *   `automation/itemUse.ts` `ItemUser` (one use a round, refused / out of uses skipped); labels "Heal Items", "Cure Items",
 *   "Use Heal Items Below HP %", "Add Item": SettingsCards.tsx `ItemUseList`.
 * - Attack and room spells: `CombatLayer.attack`, `attackSpell`, `roomSpell`, `manaOut`, `castable` (reserve), refused spells
 *   skipped (`refused`); labels "Attack Spells", "Add Spell", "Room Spell", "Room Spell From": SettingsCards.tsx
 *   `AttackSpellFields`, `RoomSpellFields`. The room spell waits while a player outside the party is here (`strangers`).
 * - The ladder (automation-caster-attack-ladder, automation-room-spell-ladder; Layout A, owner s679): combat.ts `spellStep`,
 *   `watchRoom` (the game recasts a room spell each round: typed once, held), castLands.ts (landed casts);
 *   labels "Opener", "Opener Casts", "Main Spells", "Main Spell Casts per Monster", "Stop Spells When Foe Is",
 *   "Keep Casting While at Least", "Room Spell Casts per Fight" (greyed for a `castLine: null` spell, pick 2a),
 *   "Keep {pool} Above %" (Attack Spells card; Room Spell card when no attack spell is known), "Leave the Fight" card `LeaveFields` (U47 S2); the silent wound read: combat.ts `lookStep`.
 * - Crowds (solo-crowd-limit): nav/crowd.ts `crowdSkip` (count over `crowdCap` + party members here; count only, owner s732),
 *   nav/travel.ts (walk on, no pickups; back off with `startFlee`, stop after
 *   `MAX_CROWD_BACKOFFS`); label "Most Monsters to Fight Alone": SettingsCards.tsx `GroupEditor` "crowd". Runners only.
 * - Buffs and Light: automation/buffs.ts (`BuffKeeper.next`, `light`, MAX_FAILS, RETRY_MS), `CombatLayer.fightBuff` (a fight
 *   buff for yourself only, when no fight heal is due); labels "Buffs", "Add Buff", "Add Light", "every", "on you", "on party
 *   members here", "Light: ..., when too dark": SettingsCards.tsx `BuffFields`.
 * - A carried light with no Light spell ready (automation-carried-light, -recorded-path): automation/carriedLight.ts `CarriedLight`
 *   (autocombat.ts, runner.ts), darkHold.ts `light-item` (Travel); the light from the catalogue, nav/travelView.ts `lampOf`.
 * - Up at the start, and one of two buffs sharing an `st` line ending (buff-recast-while-active): `BuffKeeper.lineMarks`, fed the
 *   `self` push's `upLines` (engine commands/status.ts `statusSpellLines`).
 * - Why a buff waits (buff-skip-visible): `BuffKeeper.waits`, `buffWaitText` / `buffWaitCard`; one status-line item per wait (layout/statusModel.ts).
 * - Member buffs by the member's report (party-buff-reports): automation/buffReport.ts `BuffReporter`, `BuffKeeper.memberMarks`.
 * - Wait Below {pool} % in the Buffs card (automation-spell-mana-priority): buffs.ts `lowMana`; the Buffs button (automation-buffs-toggle):
 *   components/AutoCombatChip.tsx `BuffsButton`, `hasCastableBuff`; `CombatProfile.buffsMode`.
 * - Weapons: automation/weapons.ts `WeaponSwap` (wield, check with a silent pack read, shield off for a two-hander, restore); labels
 *   "Fight Weapon", "Backup Weapon" (automation-no-effect-handling: combat.ts `weaponFor`, `learn`; noEffect.ts), "After a fight",
 *   the two options: SettingsCards.tsx "weapons".
 * - Sneak and backstab (SYS-platform-beta/autocombat-follower-stealth): the travel settings' Sneak (`stealth`, passed as
 *   `sneak`) and the profile's Backstab and backstab weapon; automation/stealth.ts `Stealth` (shared with travel.ts): `sneak`
 *   last of all, once nothing else is due, not with a hostile monster here or in a fight, MAX_SNEAKS a room; `bs` only while
 *   sneaking with the backstab weapon in hand; a weapon refusal means `a` from then on; the fight weapon waits for the `bs`
 *   round (`afterBs`). The engine keeps SNEAK on a follow hop (engine commands/move.ts performMove, "Sneaking...").
 * - Martial Arts (SYS-platform-beta/automation-martial-attack-choice, owner s472): a martial-arts class only, Mystic in vanilla (`isMartialClass`, the server's `martial` capability; settingsModel.ts
 *   `offered`: no other class sees the card or a "Hidden for" entry); "Attack With" and its four options: SettingsCards.tsx
 *   "martial". The verb replaces `a` for every fight opener, re-engage and the mana-short switch (`CombatLayer.meleeVerb`,
 *   `manaOut`); a spell opener still goes first; a backstab opens and the verb follows once
 *   (`followBackstab`, travel.ts and autocombat.ts). All three verbs at every level: test only `user_has_ability`.
 * - Coins (and, following a leader, the list items: party-member-item-pickups), only after a fight, under the carry limit "Pick Up While Carrying": `decide` (`planLoot`), MAX_COIN_TRIES.
 * - Presets: nav/settingsModel.ts `PRESETS`, `presetsFor`, `presetIntact`; "Start from", "Undo", "unchanged"/"changed":
 *   SettingsCards.tsx `PresetBar`. Caster is offered only to a character with a mana or kai pool (`applies`).
 * - Where: Settings, "Automation…" (components/SettingsMenu.tsx), sections "Health & Recovery", "Fighting", "Spells", "Party"
 *   (settingsModel.ts `SECTIONS`). A kai class's pool is called kai there (`SettingsContext.pool`).
 * - A character entered from the Characters panel while another plays starts with Auto-combat on: pages/CharacterView.tsx
 *   `altArmedRef`; pages/TerminalPage.tsx `enter(slot, true)`.
 */
export const AUTO_COMBAT: ManualSection = {
  id: "auto-combat",
  title: "Auto-Combat",
  summary: "The Auto-Combat button, Start From, and every setting it reads.",
  blocks: (ctx) => [
    { kind: "p", text: "The game's own Help covers fighting itself; this part covers the client's Auto-Combat button and the settings it reads." },
    { kind: "h", text: "What It Does" },
    { kind: "p", text: "Auto-combat fights for you in the room you are in: it attacks monsters that may attack you and any you set to Attack, and it rests, heals, and casts spells by your settings. Players in the room do not stop it. It moves you only in a party, and only in two cases. It follows your leader through a key door, and if a party member leaves the game mid-fight while your HP is below Leave the Fight, it steps back one room and turns off." },
    { kind: "devices", phone: "The Auto-Combat button is in Menu.", desktop: ctx.lazarus ? "The Auto-Combat button is beside the status line, under the command line." : "The Auto-Combat button is in the top bar." },
    { kind: "p", text: "Press the button to turn auto-combat on or off. It is off each time the page loads, except for a character you enter from the Characters panel while another is playing. A chip beside the button says what it is doing or why it stopped, and its × closes it. You can type while it runs." },
    ctx.server === null
      ? { kind: "p", text: "A sysop can turn automation off. The button is then dimmed, and hovering over it says why." }
      : ctx.server.automation
        ? { kind: "p", text: "Automation is on for this server." }
        : { kind: "p", text: `Automation is off for this server. The button is dimmed and says: ${AUTOMATION_OFF}` },
    { kind: "h", text: "Where the Settings Are" },
    { kind: "p", text: "Open Settings, then Automation. Auto-combat reads the Health & Recovery, Fighting, Spells, and Party sections, which loops and Travel share, and each character keeps its own settings." },
    { kind: "devices", phone: "Each section is a card. Press a card to open it.", desktop: "Choose a section on the left to see its settings on the right." },
    { kind: "see", id: "settings-and-devices", text: "Settings and Devices" },
    { kind: "h", text: "Start From" },
    { kind: "p", text: "Start From sets up a character in one press, as Solo Melee, Caster, or Party Follower." },
    { kind: "list", items: [
      "Solo Melee: rests below 60% HP until 95%, leaves below 25%, and clears your attack and room spells, though heals and buffs still work. A character that can sneak also gets Sneak Before Moving and Backstab While Sneaking on.",
      "Caster: for a character with mana or kai. It rests below 60% HP until 95%, leaves below 30%, and recovers mana below 30% until 90%. It opens with your costliest attack spell and keeps mana for one heal if you know a healing spell.",
      "Party Follower: rests below 55% HP until 95%, leaves below 30%, and tells its leader to wait. It heals party members below 60% between fights and below 50% in a fight, and cures poison, in fights too. A character with mana or kai also recovers it below 25% until 90%.",
    ] },
    { kind: "devices", phone: "Start From is above the cards. Copy From lists your other characters.", desktop: "Start From is at the top of the window. Copy From… beside it lists your other characters." },
    { kind: "p", text: "Start From leaves your weapons, stat goals, banking, monster rules, and item list alone, and Undo restores your old settings." },
    { kind: "h", text: "Fighting and the Monster Rules" },
    { kind: "p", text: "Under Fighting, Monsters gives each name you add a rule: Attack First, Attack, Attack Last, Avoid, Leave on Sight, or Ignore." },
    { kind: "list", items: [
      "Attack: auto-combat, loops, and a trip set to Fight Everything on the Way start a fight with it, even if the game says it won't attack you.",
      "Attack First and Attack Last: the same as Attack, except when there are several monsters here to fight. An Attack First one is fought first, an Attack Last one only once no other is left, and plain Attack goes in turn.",
      "Avoid and Ignore: auto-combat never starts a fight with it. Loops and Travel leave an Avoid monster's room as soon as they see it, without a fight, and keep out of that room for 10 minutes.",
      "Leave on Sight: a loop walks on to the next room of its lap the moment it shows, even in a fight, and never fights it. A trip to a place leaves the way Leave the Fight does and keeps out of that room for 10 minutes. If the monster follows, the trip walks on with it behind you. A trip you lead still waits for your party, but not for long when a member only needs rest. Auto-combat on its own stays in the room: while that monster is here, it starts no fight and tells you the monster is here.",
      "Not listed: auto-combat fights it only if the game says it may attack.",
    ] },
    { kind: "p", text: "With Backstab While Sneaking on, each Attack row has a Backstab box, ticked for a character that can sneak. Untick it to open on that monster with a plain attack." },
    { kind: "h", text: "Crowds" },
    { kind: "p", text: "Under Fighting, Crowds sets Most Monsters to Fight Alone. The default is 3, each party member in the room adds 1, and 0 means no limit. Only loops and Travel use it: auto-combat on its own has no crowd limit." },
    { kind: "p", text: "A loop or Travel run never starts a fight with more hostile monsters than that: it walks on past them, and the chip says why, for example \"skipped: 5 monsters here\". If such a group attacks first, the run backs off. If they swing at you while it rests, it moves to a room with nothing hostile in it and rests there." },
    { kind: "p", text: "Only the number counts, not how hard they hit. A room spell gets no exception." },
    { kind: "h", text: "Weapons and Backstab" },
    { kind: "p", text: "Fight Weapon lists the weapons you hold and carry. The default is whatever you hold. Auto-combat wields it before the fight, taking off your shield if the weapon needs both hands, and After a Fight sets what you hold afterwards." },
    { kind: "p", text: "When the game says your weapon can't hurt a monster, auto-combat wields your Backup Weapon and attacks again. With no Backup Weapon, or if that one has no effect either, it casts your attack spells. If none of them can hurt it, it leaves the monster." },
    { kind: "p", text: "Those spells still follow Main Spell Casts per Monster, Keep Mana Above % under Attack Spells, and Stop Spells When Foe Is, and once those stop them, auto-combat leaves the monster too. Auto-combat, loops, and trips all remember what had no effect on which monster until you leave the Realm." },
    { kind: "p", text: "With Sneak Before Moving on, under Sneaking, auto-combat sneaks when the room is quiet. With Backstab While Sneaking on, it opens a fight with a backstab while you are sneaking, and with a plain attack otherwise." },
    { kind: "p", text: "Your Backstab Weapon is wielded before it sneaks, and your fight weapon after the backstab. If the game says it cannot backstab, auto-combat opens with a plain attack from then on." },
    { kind: "h", text: "Martial Arts (Mystics)" },
    { kind: "p", text: "A Mystic gets one more group under Fighting, Martial Arts. Other classes do not see it. Attack With sets how you fight: a normal attack, punches, kicks, or jumpkicks. A backstab still opens the fight with your weapon, and auto-combat then switches to your choice." },
    { kind: "h", text: "Attack Spells" },
    { kind: "p", text: "Under Spells, Attack Spells sets the spells cast in a fight. Opener is cast first at each new monster, Opener Casts times, and Main Spells lists the spells that come next, in order. Until you change it, that is every attack spell you know, costliest first, and new spells join as you learn them. Add Spell adds one, the arrows reorder them, and with every spell removed you fight with the weapon only. The first one you know and can pay for is cast, and when none is, or your mana runs out, your weapon takes over. If the game says a spell is beyond your level, auto-combat skips it until you turn auto-combat off and on." },
    { kind: "p", text: "Main Spell Casts per Monster stops the main spell after that many casts at one monster, and your weapon finishes it. Only casts that land count, so a fizzle or a resist doesn't, and 0 means no limit. Keep Mana Above %, under Attack Spells, stops attack and room spells when a cast would leave less mana than that, and your weapon goes on." },
    { kind: "p", text: "Stop Spells When Foe Is checks the monster once a round while a spell is in play, and once the game says it is that wounded or worse, your weapon finishes it." },
    { kind: "p", text: "You can cast one spell a round, so another spell waits about 5 seconds. A round goes to your own heal first, then your own cure, then a member's heal, then a member's cure, then a light, then a buff on you, then an attack spell. The spell that opens a fight still comes before any buff. Attack spells and buffs leave the mana that Keep Mana for Heals holds back, and for a character who knows no heal it holds back nothing." },
    { kind: "p", text: "Room Spell casts at the whole room once at least Room Spell From monsters are here, every one of them a monster auto-combat would fight. It waits while a player outside your party is in the room. The game casts it again each round until no monster is left, so auto-combat types it once." },
    { kind: "p", text: "Keep Casting While at Least, which can't go above Room Spell From, ends the room spell once fewer monsters are left. Room Spell Casts per Fight ends it after that many casts that land, and 0 means no limit for either. The fight then goes on with your opener or main spell, or your weapon. A few room spells show nothing when they land, so their casts can't be counted and Room Spell Casts per Fight is greyed for them." },
    { kind: "h", text: "Buffs and Light" },
    { kind: "p", text: "Under Spells, Buffs lists lasting spells to keep up, and Add Buff adds one. It offers spells you can cast on yourself or on a party member, so a spell that goes on a foe, like slow, is not listed. A buff is cast when auto-combat starts, when the game says it wore off, and at the interval you set. Buffs on you also go on in a fight, unless Cast Buffs says Between Fights, and buffs on party members go on between fights only. For a character with mana, the list holds the defensive spells they know until you change it." },
    { kind: "p", text: "If `st` already lists a buff as up on you, it is not cast at the start. A buff that can name a player can go On Party Members Here as well, and you can keep the same spell up on yourself and on the party at once: Add Buff lists it again for the other target. A spell only another player can take, like benediction, is listed for the party only. A buff on a member is cast again when their `st` no longer lists it, and you can list any number of buffs." },
    { kind: "p", text: "In the Party view, a member's row marks each buff you keep on party members that their `st` does not show now. The mark has a dashed border, and hovering over it shows the full spell name." },
    { kind: "p", text: "Wait Below Mana %, under Buffs, holds every buff while your mana is below it, and 0 means never. A light spell never waits. A buff that needs more mana than you have beyond the mana kept for heals says so under Buffs in Spells." },
    { kind: "p", text: "Each buff's When says Always or While Resting. A While Resting buff is cast right before you rest, never in a fight or on the way, and not again until your next rest. It suits spells that make you heal faster, like rapid healing or song of life. If a party member is here, a buff that reaches the whole party is cast instead of a one-player buff. If you rest alone, a one-player buff on you is cast instead of a party one. A buff of one kind only is cast either way." },
    { kind: "p", text: "The Buffs button next to auto-combat turns buffs off and back on, and its arrow menu chooses Always, Between Fights, or Never. Always also casts buffs in a fight. It is the same setting as Cast Buffs under Spells, Buffs." },
    { kind: "p", text: "If a cast fails three times in a row, auto-combat leaves that buff alone for a minute, and a waiting buff says why under Buffs in Spells." },
    { kind: "p", text: "A Light buff is cast at once when your room is too dark to see, even in a fight. If it wears off in a room the game showed too dark, it is cast again there, but not in a room the game has since shown lit. In a party, a member with no light asks for one, a member with a Light spell casts it, and a cast light lights the room for everyone in it. Light requests between members need everyone on the client." },
    { kind: "p", text: "With no Light spell ready (none set, or not enough mana for it), Auto-Combat, Travel and your paths light a light you carry instead, the brightest one, once in each dark room, then look around. A party member is asked for light only if the room is still too dark after that." },
    { kind: "p", text: "A leader on Travel or a loop who can't light a dark room waits there for a member's light. If none comes in about half a minute, it goes on, and it stops waiting for party lights for the rest of that run. Illuminate is not offered as a Light buff: it gives you a light ball, and the room stays dark until you type `light ball`." },
    { kind: "h", text: "Heals" },
    { kind: "p", text: "Under Health & Recovery, Healing starts with Heal With Spells, which is on by default. With it off, auto-combat rests instead of casting a heal and casts no cure on you, though it still uses your Cure Items. With it on, My Heals is your list of heal spells, for you and your party members alike:" },
    { kind: "list", items: [
      "Each row has a Below HP % and two boxes, In Fights and Resting, where Resting means between fights. A row casts in a fight when In Fights is ticked, between fights when Resting is ticked, and never when neither is.",
      "Rows are tried from the top, lowest mark first, and on the same mark the bigger heal first. The first row your HP is under and your mana pays for is cast. If none fits in a fight, nothing is cast and your attacks go on.",
      "Each row says who the spell reaches: You Only, You or a Member, or Whole Party. With Heal Party Members on, party members are healed by the same list, each by their own HP, skipping any heal that reaches only you.",
      "Add Heal adds one heal, and Suggest a List adds the heals you know: the biggest for fights, the rest for resting. An empty list casts none.",
    ] },
    { kind: "p", text: "The first time your spellbook is seen, a character with no list gets a suggested one, from the heal marks it used before. A list you made is kept, sorted by mark." },
    { kind: "p", text: `If you know a cure that works on yourself with no target, auto-combat also cures your own poison. It acts when the game says ${said("ill", "you feel ill")} or ${said("tooSick", "you're too ill to rest")}, and casts the cheapest such cure, before resting when it is between fights. In a fight, or before a spell that would open one, the round's one cast goes to your heal first, then your cure, a member's heal, and a member's cure. One cure answers one ${said("ill", "sign of poison")}, since a cure can leave some poison. ` },
    { kind: "p", text: "Cure in Fights Too, under Healing, is on unless you turn it off, and with it off, cures wait for the fight to end. It shows when you know a cure or a spell that frees a member or clears their sight, have a Cure Item, or turn on Cure Held and Blind. It also shows until your spellbook has been seen." },
    { kind: "p", text: `Cure Held and Blind, under Healing, is off unless you turn it on, and covers you, and your party members when Cure Party Members is on. With it off, you wait until being held or blind wears off. With it on, auto-combat casts the cheapest spell you know that frees you or clears your sight. It does this when the game says ${said("held", "you can't move")} or you are blind. If none can be cast, it uses the first Cure Item that does. One cure answers one sign, and a new sign or a failed cast tries again. In a fight it needs Cure in Fights Too.` },
    { kind: "p", text: "In a fight auto-combat casts one heal a round." },
    { kind: "p", text: "Keep Mana for Heals, under Healing, sets how many casts of your costliest heal to keep mana for. It starts at 1, applies only to a character who knows a heal, and 0 means never hold mana back. Heals between fights spend only the mana above it, and a heal in a fight can use all of it." },
    { kind: "p", text: "Heal Items, under Healing, lists things you carry, like healing potions. In a fight, when your HP is below Use Heal Items Below HP % and no heal spell is due, auto-combat uses the first item on the list that you have, one a round. Your attacks go on." },
    { kind: "p", text: "Use Heal Items Below HP % stays above Leave the Fight's HP Below: raise the leave mark and it moves up too. Between fights you rest as usual." },
    { kind: "p", text: "Add Item offers what you carry, except weapons and armor you have never used (rings and amulets are offered). An item you don't have now is skipped, not taken off the list." },
    { kind: "p", text: "Cure Items, also under Healing, works the same way for poison, and for held and blind with Cure Held and Blind on. When the game says you're poisoned and no cure spell can be cast, auto-combat uses the first item on the list that you have and that cures it, going by the item's own spell. Between fights it does this before resting, and in a fight it needs Cure in Fights Too." },
    { kind: "p", text: "If the game says an item has no more uses, it is skipped until you reload the page or reconnect. If the game won't let you use an item, auto-combat tries it again in each new room, and a loop skips it until the run stops." },
    { kind: "p", text: "On a loop, the run's note says \"Low on\" and the item when you are down to your last two of an item on either list. It says \"Out of uses\" and the item when the game says an item has none left. It shows at the start of each lap until something else happens, and auto-combat on its own shows no such note. An item you keep after using it, like an amulet, only says when it is out of uses. Type `i` so the loop knows what you carry, and after you use an item the next lap starts with an `i`." },
    { kind: "h", text: "Resting and Mana" },
    { kind: "p", text: "Under Health & Recovery, Leave the Fight comes first, then the HP bar with markers for Rest Below and Rest Until. Drag a marker or type a number." },
    { kind: "list", items: [
      "Heal in a Fight Below: in a fight, auto-combat casts a heal when your HP falls below this. It starts at 50, and 0 means never. Its marker shows only with Heal With Spells on, a heal known, and no My Heals list, since a list decides instead.",
      "Rest Below: when your HP falls below this and nothing hostile is here, auto-combat rests. It starts at 60, and 0 means never.",
      "Rest Until: it rests until your HP is back to this.",
    ] },
    { kind: "p", text: "Leave the Fight has HP Below, where 0 means never. It starts at 25, or at 30 for a character with mana who knows a spell. When your HP is below that setting, auto-combat starts no new fight but still fights back when a monster strikes you. It moves you only in a party, so move yourself to escape. The marks keep their order: HP Below stays at or under Heal in a Fight Below, which stays at or under Rest Below, which stays under Rest Until." },
    { kind: "p", text: "A character with mana or kai also has Recover Below and Recover Until, where 0 means no stopping for mana. Recover Mana By chooses how to recover. For a character with mana who knows a spell, Recover Below starts at 30 and Recover Until at 90. A quest lets some casters meditate. Once yours can, Best Way, the default, meditates for mana when your HP is at or above Rest Until, and rests otherwise. Always Rest never meditates." },
    { kind: "p", text: "Leave the Fight also has Mana Below for a character with mana or kai (Kai Below for kai). Below it, auto-combat starts no new fight, as with HP. It stays at or under Recover Below. It starts at 0, which means never. After a trip or loop leaves a fight for mana, it rests until your mana is back to Recover Until." },
    { kind: "p", text: "While you are blind, auto-combat, loops, and trips start no new fight and don't move on. They still fight back when a monster strikes you, and once a minute they look, in case your sight came back without a message. With Cure Held and Blind on, they cure it first if they can, and when you can see again, they go on." },
    { kind: "h", text: "Coins" },
    { kind: "p", text: "After a fight, auto-combat picks up coins, up to the Pick Up While Carrying limit under The Loop, Picking Up, and each party member picks up their own. A party member holds to that limit when it buys a key item for the way. Toll coins from the bank ignore it, but never leave you too heavy to move. While you follow a party leader, auto-combat also picks up the items on your list in a room with no monsters." },
    { kind: "h", text: "When It Turns Itself Off" },
    { kind: "list", items: [
      "Your HP is zero or below, and the chip says Auto-combat off: you're down. A member following a leader waits to be aided, and so does a character on a run.",
      "The game did not answer a command for 20 seconds while the connection was up. While the connection is silent, it waits instead.",
      "Three attacks in a row started no fight.",
      "A rest did not take three times in a row.",
      "A weapon could not be wielded and nothing is left to fight.",
      "The sysop turned automation off.",
    ] },
    { kind: "see", id: "party", text: "Party and Companions" },
    { kind: "see", id: "paths-and-loops", text: "Paths and Loops" },
  ],
};
