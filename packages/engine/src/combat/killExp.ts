/**
 * A monster kill's experience: LXMUL (MAJORBBS.659) of the monster's level / ExpMulti (unsigned long, +0x56) and experience (long, +0x6f),
 * the low 32 bits handed to `_DISTRIBUTE_EXPERIENCE` as an unsigned long. One computation at every kill site
 * - melee (F-223): the defender fighter's words [4],[5] = LXMUL(instance +0x8, +0x10e) (`_MOVE_MONSTER_TO_FIGHTER`), the
 *   instance's copies of the template fields as `_GENERATE_MONSTER` makes them;
 * - spells: `kmon->exp * kmon->level` on the template itself, `_CAST_MONSTER_TARGET`'s kill epilogue and `_CAST_NO_TARGET`'s
 *   three area kills (ability 1, ability 17, steal-HP; cast_no_target / cast_monster_target).
 *   cast_no_target pays 1 when `get_known_monster_data` finds no record; the engine never holds a monster without its template (a
 *   deleted template's live monsters despawn or are replaced: content/liveApply.ts), so that arm cannot be reached.
 * Driven past 2^53, where a float product loses its low bits: cmt.json q4/q5-xp-*, caa.json d-kill-xp-* / x5-* (SYS-spells/cast-kill-exp-product-width).
 */
export function killExp(template: { expMulti: number; experience: number }): number {
  return Math.imul(template.expMulti, template.experience) >>> 0;
}

/** The kill-exp words a live monster carries: its spawn-time copies (absent on a save written before they were kept). */
export interface KillExpCopies { expMulti?: number; experience?: number }

/**
 * Melee and monster-vs-monster (SYS-platform-beta/editor-live-melee-kill-exp-instance): the defender fighter's expval =
 * instance exp x instance level (`move_monster_to_fighter`), the copies `_GENERATE_MONSTER` made
 * . They differ from the template only after a live publish changed it; a save without them falls back to it.
 */
export function instanceKillExp(monster: KillExpCopies, template: { expMulti: number; experience: number }): number {
  return killExp({ expMulti: monster.expMulti ?? template.expMulti, experience: monster.experience ?? template.experience });
}

/**
 * The medium-tick reap (`medium_update_monster`): the instance's exp (+0x10e, words
 * 0x87/0x88) pushed straight to `_DISTRIBUTE_EXPERIENCE`'s unsigned long, never multiplied by the level.
 * Driven: medium_update_monster_reap.json, 70 rows (combat/reapExp.drivenTrace.test.ts; SYS-melee-combat/reap-exp-unmultiplied-driven).
 */
export function reapExp(monster: KillExpCopies, template: { experience: number }): number {
  return (monster.experience ?? template.experience) >>> 0;
}
