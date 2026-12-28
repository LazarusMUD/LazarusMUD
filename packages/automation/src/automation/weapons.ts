import { TypedLines } from "./typedLines.js";
import { READ_PACK } from "./readPack.js";
import { isCurrencyName } from "../model/currency.js";

/**
 * The weapon side of the combat profile (`SYS-platform-beta/client-backstab-weapon-swap`, design
 * `mmud/docs/ideas/automation-party-requests-2026-10-24.md` A4, trace T1): get a named weapon into the hand. What it relies on,
 * from `commands/equip.ts`: WIELD swaps a held weapon back to the pack by itself (the now-holding line); a cursed one
 * stays (the cannot-remove line); a two-hander is refused while an off-hand item is worn (the two-hander-with-shield refusal), and that shield can't go back on while one is held. Every one of these lines breaks
 * autocombat and ends sneak and hide, so the runner wields between fights, or attacks again after.
 */

/** What the swap reads from the game state (`stream/game-state.ts`). */
export interface WeaponView {
  weapon: string | null;
  weaponKnown: boolean;
  shieldBlocks: number;
  blockingShield: string | null;
}

/** A view whose weapon fields may be absent (an older test or caller): none known. */
export const weaponView = (v: Partial<WeaponView>): WeaponView => ({
  weapon: v.weapon ?? null, weaponKnown: v.weaponKnown ?? false, shieldBlocks: v.shieldBlocks ?? 0, blockingShield: v.blockingShield ?? null,
});

export type ArmStep = { kind: "send"; command: string; note: string } | { kind: "stop"; why: string };

/** Wields per weapon (each followed by an `i` to see what is held) before giving up. */
// cap: safety retry count (2 wields per weapon) before the run gives up
const MAX_WIELDS = 2;

/**
 * The engine's item lookup (`commands/items.ts` `ljnsame`, DLL `_LJNSAME`): the typed text starts the name or one of its words,
 * ignoring case. So "dagger" is "silver dagger" in hand, as WIELD would take it.
 */
export function sameItem(typed: string, name: string): boolean {
  const t = typed.trim().toLowerCase();
  const n = name.toLowerCase();
  if (!t || !n) return false;
  for (let i = 0; i < n.length; ) {
    if (n.startsWith(t, i)) return true;
    while (i < n.length && n[i] !== " ") i++;
    while (i < n.length && n[i] === " ") i++;
  }
  return false;
}

export class WeaponSwap {
  /** `typed`: shared with the runner's `CombatLayer`. */
  constructor(private readonly typed: TypedLines = new TypedLines()) {}

  private wields = 0;
  /** The weapon the counts below are for: another weapon gets its own tries (bring-refused-after-pickup). */
  private wanted = "";
  /** After a wield that didn't show the weapon in hand: look (`i`) before wielding again. */
  private look = false;
  private looks = 0;
  private blocksAt: number | null = null;
  /** The shield this took off for a two-hander, and that weapon: it goes back on once something else is held. */
  private shieldOff: { shield: string; weapon: string } | null = null;
  /** The weapon held before this first wielded another, for `afterFight` (client-shield-restore-autocombat). */
  private before: string | null = null;

  /** The next step toward holding `want` (as typed to WIELD; empty = leave the hand alone), or null when it is held. */
  arm(want: string, v: WeaponView): ArmStep | null {
    this.blocksAt ??= v.shieldBlocks;
    const w = want.trim();
    if (!w) return null;
    if (w.toLowerCase() !== this.wanted) {
      this.wanted = w.toLowerCase();
      this.wields = 0;
      this.looks = 0;
    }
    if (v.shieldBlocks > this.blocksAt) {
      this.blocksAt = v.shieldBlocks;
      if (v.blockingShield && !this.shieldOff) {
        this.shieldOff = { shield: v.blockingShield, weapon: w };
        this.look = false;
        this.wields = Math.max(0, this.wields - 1);
        return { kind: "send", command: this.typed.typing(`remove ${v.blockingShield}`, () => (this.shieldOff = null)), note: `taking off ${v.blockingShield} for ${w}` };
      }
      return { kind: "stop", why: `Stopped: ${w} needs your ${v.blockingShield ?? "shield"} off, and it didn't come off.` };
    }
    if (v.weaponKnown && v.weapon && sameItem(w, v.weapon)) {
      this.wields = 0;
      this.looks = 0;
      this.look = false;
      return null;
    }
    if (!v.weaponKnown || this.look) {
      if (++this.looks > MAX_WIELDS + 1) return { kind: "stop", why: "Stopped: the client can't tell which weapon you hold." };
      this.look = false;
      return { kind: "send", command: READ_PACK, note: "checking your weapon" };
    }
    if (this.wields >= MAX_WIELDS) return { kind: "stop", why: `Stopped: couldn't wield ${w} (see the game's answer).` };
    if (this.before === null && v.weapon && !sameItem(w, v.weapon)) this.before = v.weapon;
    this.wields++;
    this.look = true;
    const command = this.typed.typing(`wield ${w}`, () => {
      this.wields = Math.max(0, this.wields - 1);
      this.look = false;
    });
    return { kind: "send", command, note: `wielding ${w}` };
  }

  /** The weapon given up may take now: its tries start over. */
  retry(): void {
    this.wanted = "";
  }

  /** Between fights: a shield taken off for a two-hander goes back on once that weapon is no longer held. Null = nothing to do. */
  restore(v: WeaponView): ArmStep | null {
    const off = this.shieldOff;
    if (!off || !v.weaponKnown || (v.weapon !== null && sameItem(off.weapon, v.weapon))) return null;
    this.shieldOff = null;
    return { kind: "send", command: this.typed.typing(`wear ${off.shield}`, () => (this.shieldOff = off)), note: `putting ${off.shield} back on` };
  }

  /**
   * Between fights, with the profile's `afterFight` "restore": the weapon held before the fight weapon was wielded, then a shield
   * taken off for a two-hander. One that won't wield is let go (the fight weapon stays). Null = nothing to do.
   */
  afterFight(v: WeaponView): ArmStep | null {
    if (this.before !== null) {
      const back = this.arm(this.before, v);
      if (back?.kind === "send") return back;
      this.before = null;
    }
    return this.restore(v);
  }

  /** Whether `want` is in hand as far as the client knows (empty = any weapon will do). */
  static holds(want: string, v: WeaponView): boolean {
    return !want.trim() || (v.weaponKnown && v.weapon !== null && sameItem(want, v.weapon));
  }
}

/** What `BackstabArm` reads: the weapon view and the last `i` listing. */
export interface BackstabArmView extends WeaponView {
  inventory?: readonly { name: string; slot: string | null }[];
  inventorySeen?: number;
}

/**
 * The backstab weapon between fights, for a run that must go on without it (SYS-platform-beta/bring-refused-after-pickup: a
 * character that had dropped its gear at a death could not travel at all, as the missing weapon ended every run). Tried as
 * `WeaponSwap` tries any weapon; when that gives up, it is left alone until it is in hand, or an `i` lists it carried after one
 * that didn't. One that was carried and still wouldn't wield is not tried again at each `i`.
 */
export class BackstabArm {
  protected gaveUp: { want: string; carried: boolean } | null = null;

  constructor(private readonly swap: WeaponSwap) {}

  /** The next step toward holding `want`, or null: it is held, or the run goes on without it. */
  step(want: string, v: BackstabArmView): ArmStep | null {
    const w = want.trim();
    if (!w) {
      this.gaveUp = null;
      return null;
    }
    const carried = (v.inventorySeen ?? 0) > 0 && !!v.inventory?.some((i) => i.slot === null && sameItem(w, i.name));
    if (this.gaveUp) {
      const again = this.gaveUp.want !== w || WeaponSwap.holds(w, v) || (carried && !this.gaveUp.carried);
      if (!again) {
        this.gaveUp.carried = carried;
        return null;
      }
      this.gaveUp = null;
      this.swap.retry();
    }
    const step = this.swap.arm(w, v);
    if (step?.kind !== "stop") return step;
    this.gaveUp = { want: w, carried };
    return null;
  }

  /** Whether `want` was given up: the hand is free for whatever else the run would hold. */
  without(want: string): boolean {
    return this.gaveUp !== null && this.gaveUp.want === want.trim();
  }

  /** The words for the player while the run goes on without it. */
  get notice(): string | null {
    if (!this.gaveUp) return null;
    const { want, carried } = this.gaveUp;
    return carried ? `Can't wield ${want}: this run goes on without backstabbing.`
      : `No ${want} with you: this run goes on without backstabbing until you carry it.`;
  }
}

/** What a carried name is, from the catalogue (lower-cased name; same-named items are OR'd). */
export interface ItemKind {
  weapon: boolean;
  backstab: boolean;
}

/**
 * The catalogue's weapon flags by lower-cased name (ADR-0028), or undefined for a catalogue built before them (no item has
 * `weapon`): the pickers then list every carried item, as before.
 */
export function itemKinds(items: readonly { name: string; weapon?: true; backstab?: true }[] | undefined): ReadonlyMap<string, ItemKind> | undefined {
  if (!items?.some((i) => i.weapon)) return undefined;
  const out = new Map<string, ItemKind>();
  for (const i of items) {
    const k = i.name.toLowerCase();
    const was = out.get(k);
    out.set(k, { weapon: !!i.weapon || !!was?.weapon, backstab: !!i.backstab || !!was?.backstab });
  }
  return out;
}

/** Which items a picker lists: Fight weapon takes weapons, Backstab weapon only the weapons that can backstab. */
/** `backup`: the Backup Weapon (automation-no-effect-handling): weapons, and the empty choice is none at all. */
export type PickerWant = "weapon" | "backstab" | "backup";

/** What the settings pickers offer (`SYS-platform-beta/automation-weapon-picker`): the weapon in hand, then every unworn carried item. */
export interface ItemChoices {
  /** The weapon in hand, when the client has seen it (`weaponKnown`). */
  held: string | null;
  /** Unworn carried items from the last `i` listing, the game's own names, one per name (case-insensitive). */
  carried: string[];
  /** An inventory listing has been seen this session. */
  seen: boolean;
  /** The catalogue's weapon flags (`itemKinds`); absent: no filter. */
  kinds?: ReadonlyMap<string, ItemKind>;
}

/**
 * The names the game listed: the weapon in hand, then the unworn carried items. Coins are the Wealth line, not items, so they
 * are left out (they print in the same `i` list: a count plus a coin name). Which are weapons is `pickerOptions`' filter.
 */
export function itemChoices(state: { weapon: string | null; weaponKnown: boolean; inventory: readonly { name: string; slot: string | null }[]; inventorySeen: number }, kinds?: ReadonlyMap<string, ItemKind>): ItemChoices {
  const held = state.weaponKnown && state.weapon ? state.weapon : null;
  const carried: string[] = [];
  const seen = new Set<string>(held ? [held.toLowerCase()] : []);
  for (const it of state.inventory) {
    const k = it.name.toLowerCase();
    if (it.slot !== null || seen.has(k) || isCurrencyName(it.name)) continue;
    seen.add(k);
    carried.push(it.name);
  }
  return { held, carried, seen: state.inventorySeen > 0, ...(kinds ? { kinds } : {}) };
}

/**
 * The picker's options in order: whatever you hold, the weapon in hand, the carried items that fit `want` (ADR-0028: weapons;
 * for Backstab, weapons that can backstab), then a saved name that is none of them. A name the catalogue doesn't know stays
 * listed. A saved name that is carried but doesn't fit says why.
 */
export function pickerOptions(c: ItemChoices, saved: string, want: PickerWant = "weapon"): { value: string; label: string }[] {
  const fits = (n: string) => {
    const k = c.kinds?.get(n.toLowerCase());
    return !k || (want === "backstab" ? k.backstab : k.weapon);
  };
  const out = [{ value: "", label: want === "backup" ? "no backup weapon" : "whatever you hold" }];
  const all = [...(c.held ? [c.held] : []), ...c.carried];
  const names = all.filter(fits);
  for (const n of names) out.push({ value: n, label: n });
  const v = saved.trim();
  const same = (n: string) => n.toLowerCase() === v.toLowerCase() || sameItem(v, n);
  if (v && !names.some(same)) {
    const why = all.some(same) ? (want === "backstab" ? "can't backstab" : "not a weapon") : "not carried";
    out.push({ value: saved, label: `${v} (${why})` });
  }
  return out;
}

/**
 * The Fight Weapon on a trip to a place (SYS-platform-beta/travel-missing-fight-weapon): one lost at a death, or that won't
 * wield for any reason, never ends the trip. It fights on with what is in hand and says so once, and the weapon is tried again
 * when it is in hand, when an `i` lists it carried after one that didn't, or at a new run or Resume (`reset`). A loop does not
 * use this: hunting lap after lap without the weapon is the danger its stop is there for.
 */
export class FightArm extends BackstabArm {
  /** A new run or Resume tries the weapon again. */
  reset(): void {
    this.gaveUp = null;
  }

  override get notice(): string | null {
    if (!this.gaveUp) return null;
    const { want, carried } = this.gaveUp;
    return carried ? `Can't wield ${want}: this trip fights with what's in hand.`
      : `No ${want} with you: this trip fights with what's in hand until you carry it.`;
  }
}
