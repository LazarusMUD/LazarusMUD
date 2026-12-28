import type { MonsterInstance } from "../types/world.js";
import type { Player } from "../types/player.js";
import type { CommandContext } from "./dispatch.js";
import { findItemInInventory, ljnsame } from "./items.js";
import { givenName } from "../player/names.js";
import { seesHidden } from "../player/seeHidden.js";
import { roomKey } from "../types/templates.js";
import { hiddenSlots } from "../world/roomContents.js";

/**
 * Monster branch of DLL `_FIND_ACTION_TARGET`: the
 * WHOLE rest-of-line is matched (`_LJNSAME`, any-word prefix) against each room monster slot in
 * order; the first match is kept. On the first pass only, a monster whose full name `SAMEAS` the
 * text is returned at once (exact beats partial). After each pass the last word is dropped
 * (`LASTWD`) and the scan repeats — even after a match, which only feeds the discarded ambiguity
 * count — at most 50 passes. Shared by attack/look/track/rob/follow/aid/ask/greet/use/cast…; the
 * player/item branches (other flag bits) are not modelled here (SYS-command-parsing/action-target).
 */
export function findMonsterTarget(monsters: readonly MonsterInstance[], typed: string): MonsterInstance | null {
  let text = typed.trim();
  let first: MonsterInstance | null = null;
  for (let pass = 0; pass < 50 && text; pass++) {
    for (const m of monsters) {
      if (!ljnsame(text, m.name)) continue;
      if (pass === 0 && text.toLowerCase() === m.name.toLowerCase()) return m;
      first ??= m;
    }
    const cut = text.lastIndexOf(" ");
    if (cut <= 0) break;
    text = text.slice(0, cut).trimEnd();
  }
  return first;
}

/** `_FIND_ACTION_TARGET`'s result: the type code (plus 0x20 when ambiguous), the hit, and `_ADD_MULTIPLE_OPTION`'s names in call order. */
export type ActionTargetResult = {
  code: number;
  player?: Player;
  monster?: MonsterInstance;
  /** the carried (8) or room (4) item's name */
  itemName?: string;
  /** the carried item's template (code 8): what `_CAST_ITEM_TARGET`'s `_GET_ITEM_DATA` hands its handlers */
  itemTemplateId?: number;
  /** the book's spell (code 0x10): `_FIND_SPELL_IN_SPELLBOOK`'s record, what `_DISPLAY_SPELL_DESC` is handed */
  spell?: unknown;
  options: string[];
};

/** What `_FIND_SPELL_IN_SPELLBOOK` hands the shared finder (category 0x20, CAST's only). */
export type SpellbookFind = { spell?: unknown; count: number; options: string[] };

/**
 * `_FIND_ACTION_TARGET(room, text, &code,..., &count, mask)` (one shared match counter, see below). Codes: 2 a
 * monster (0x01: `findMonsterTarget`'s passes, the first hit kept, every hit counted, an exact name on the first pass returns), 1 a
 * player (0x02: the FIRST word `_H_LJNSAME` against each in-game player in the room, self skipped under 0x80, a hidden one only for
 * self or a see-hidden caster; the last hit kept, an exact name returns), 8 a carried item (0x04/0x08/0x40), 4 a room item (0x10),
 * 0x10 a spell in the caster's book (0x20). An item or spell returns at once when nothing was counted. Two or more counted hits
 * that did not end on a monster add 0x20 (ambiguous). Mask 0x800 splits the monster scan: enslaved monsters (+0x120 & 1) only in a
 * second scan (SYS-spells/enslave-pet-actions). Callers: CAST (`spellbook` = its book finder;
 * SYS-spells/cast-target-parse) and the social actions (SYS-command-parsing/action-target-shared-count).
 */
export function findActionTarget(
  ctx: CommandContext,
  text: string,
  mask: number,
  spellbook?: (text: string) => SpellbookFind,
  raw = false,
): ActionTargetResult {
  const p = ctx.player;
  // `raw`: `text` is a `margv` slot read as the DLL reads it (world/margv.ts), not trimmed. `_LJNSAME` of an empty string is
  // `SAMETO("", name)`, true for every name, and the player word is cut at the first space, so a leading space leaves it empty
  // (live session 55: a stale empty GIVE target lists every monster and player in the room).
  const same = raw ? (t: string, n: string) => t === "" || ljnsame(t, n) : ljnsame;
  // `*param_9`: ONE match counter shared by every finder below (monsters and players add their hits; `_FIND_ITEM_IN_INVENTORY`,
  // `_FIND_ITEM_IN_ROOM` and `_FIND_SPELL_IN_SPELLBOOK` add their own candidates and zero it on an exact name), and ONE
  // `_ADD_MULTIPLE_OPTION` buffer (`options`) that the ambiguity list prints. Driven: castGates E-y-* / E-x-*.
  let count = 0;
  const options: string[] = [];
  let best: ActionTargetResult = { code: 0, options };
  if (mask & 0x01) {
    const monsters = ctx.world.monstersInRoom(p.room);
    // Under mask 0x800 (spell targets 4 and 8) the first scan skips enslaved monsters (+0x120 & 1) and a second scan, from the
    // whole text again, takes only them (-78105): a pet is found after every other match.
    const scans: ((m: MonsterInstance) => boolean)[] = mask & 0x800
      ? [(m) => ((m.flags120 ?? 0) & 1) === 0, (m) => ((m.flags120 ?? 0) & 1) !== 0]
      : [() => true];
    for (const want of scans) {
      let t = raw ? text : text.trim();
      for (let pass = 0; pass < 50 && (t || raw); pass++) {
        for (const m of monsters) {
          if (!want(m) || !same(t, m.name)) continue;
          if (count === 0) best = { code: 2, monster: m, options };
          count++;
          if (pass === 0 && t.toLowerCase() === m.name.toLowerCase()) return { code: 2, monster: m, options };
          options.push(m.name);
        }
        const cut = t.lastIndexOf(" ");
        if (cut <= 0) break;
        t = t.slice(0, cut).trimEnd();
      }
    }
  }
  if (mask & 0x02) {
    const word = raw ? text.split(" ")[0] : (text.trim().split(/\s+/)[0] ?? "");
    const here = roomKey(p.room);
    for (const q of ctx.world.playersInChannelOrder()) {
      if (q.hungUp || roomKey(q.room) !== here || (q === p && mask & 0x80)) continue;
      const name = givenName(q);
      if (!same(word, name)) continue;
      if (q.hidden && q !== p && !seesHidden(p, ctx.gameData)) continue;
      count++;
      best = { code: 1, player: q, options };
      if (word.toLowerCase() === name.toLowerCase()) return best;
      options.push(name);
    }
  }
  if (mask & 0x4c) {
    const r = findItemInInventory(p, text, 0, ctx.gameData);
    if (r.exact) count = 0;
    else {
      count += r.count;
      options.push(...r.options);
    }
    if (r.match) {
      best = { code: 8, itemName: r.match.template.name, itemTemplateId: r.match.template.id, options };
      if (count === 0) return best;
    }
  }
  if (mask & 0x10) {
    // `_FIND_ITEM_IN_ROOM`: each visible item whose name answers and whose id differs from the FIRST one recorded adds to the shared
    // counter and the options; the first is recorded only while the counter reads 1 (so only when nothing was counted before it), and the
    // item comes back only if one was recorded. An exact name zeroes the counter and returns. The hidden-item conditions: SYS-command-parsing/action-target.
    const room = ctx.world.getRoom(p.room);
    let first = 0;
    let firstName = "";
    for (const it of room?.groundItems ?? []) {
      const name = ctx.gameData.items.get(it.templateId)?.name;
      if (!name || !ljnsame(text, name) || it.templateId === first) continue;
      count++;
      if (count === 1) {
        first = it.templateId;
        firstName = name;
      }
      options.push(name);
      if (text.toLowerCase() === name.toLowerCase()) {
        count = 0;
        best = { code: 4, itemName: name, itemTemplateId: it.templateId, options };
        return best;
      }
    }
    // Then the 15 hidden slots: a fit sets `hidden` (even when a visible item is the one returned), counts
    // and is recorded as above. One SEARCH has found (room +0x55f bit, `foundMask`) or that can never be picked up is returned
    // at once; any other only by its exact name.
    let hidden = false;
    let revealed = false;
    let hit: { name: string; id: number } | null = null;
    const found = room?.foundMask ?? 0;
    for (const [i, it] of (room ? hiddenSlots(room) : []).entries()) {
      if (!it) continue;
      const tmpl = ctx.gameData.items.get(it.id);
      if (!tmpl || !ljnsame(text, tmpl.name) || it.id === first) continue;
      hidden = true;
      count++;
      if (count === 1) {
        first = it.id;
        firstName = tmpl.name;
      }
      if ((found & (1 << i)) !== 0 || !tmpl.gettable) {
        revealed = true;
        options.push(tmpl.name);
        count = 0;
        hit = { name: tmpl.name, id: it.id };
        break;
      }
      if (text.toLowerCase() === tmpl.name.toLowerCase()) {
        count = 0;
        hit = { name: tmpl.name, id: it.id };
        break;
      }
    }
    if (!hit && firstName) hit = { name: firstName, id: first };
    // `find_action_target`: with a hidden fit the item counts only when it was revealed or cannot be picked up.
    const gettable = hit ? ctx.gameData.items.get(hit.id)?.gettable !== false : true;
    if (hit && (!hidden || revealed || !gettable)) {
      best = { code: 4, itemName: hit.name, itemTemplateId: hit.id, options };
      if (count === 0) return best;
    }
  }
  if (mask & 0x20 && spellbook) {
    const f = spellbook(text);
    if (f.spell) {
      count += f.count;
      if (f.count) options.push(...f.options);
      else count = 0;
      best = { code: 0x10, spell: f.spell, options };
      if (count === 0) return best;
    }
  }
  if (count > 1 && best.code !== 2) best.code |= 0x20;
  return best;
}

/**
 * `find_any_action_target` (`_FIND_ANY_ACTION_TARGET`), the realm-wide search TRACK, INVITE, UNINVITE
 * PROMOTE and DEMOTE fall back on: the players in channel order (usrnum, `world.channelOf`), the first whose name answers
 * `_H_LJNSAME` wins, then the active monsters by `find_monster_in_memory` (a case-insensitive substring of the name, `samein`), in the
 * cache's slot order (world/monsterCache.ts).
 * The channel loop runs while the result (the channel) is 0, so a match on channel 0 is replaced by a later match
 * (SYS-party/name-ambiguity-residuals). Room and map are not used.
 */
export function findAnyActionTarget(ctx: CommandContext, text: string): { player?: Player; monster?: MonsterInstance } {
  const online = ctx.world.playersInChannelOrder().filter((o) => !o.hungUp);
  let player: Player | undefined;
  for (const o of online) {
    if (!ljnsame(text, o.name)) continue;
    player = o;
    if ((ctx.world.channelOf(o.id) ?? 0) !== 0) break;
  }
  if (player) return { player };
  const needle = text.toLowerCase();
  const monster = ctx.world.monstersInCacheOrder().find((m) => m.name.toLowerCase().includes(needle));
  return monster ? { monster } : {};
}
