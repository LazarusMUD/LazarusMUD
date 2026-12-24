// The worn-gear look the engine sends the client (wire shape; engine player/avatarGear.ts builds it from the item's fields,
// SYS-platform-beta/avatar-gear-pieces).
export type GearSlot = "head" | "hands" | "finger" | "feet" | "arms" | "back" | "neck" | "legs" | "waist" | "torso" | "offhand" | "wrist" | "ears" | "weapon";
export type Material = "cloth" | "silk" | "leather" | "studded" | "chain" | "scale" | "plate" | "fur" | "bone" | "wood" | "crystal" | "metal";

/** What the client draws for one worn item. Colours are #rrggbb. */
export interface GearLook {
  slot: GearSlot;
  piece: string;
  mat: Material;
  main: string;
  trim?: string;
  glow?: string;
  decal?: "spike" | "skull" | "rune";
  /** Weapons: held in both hands (weaponType 1 or 3, commands/inventory.ts weaponSlotLabel). */
  two?: boolean;
  /** 0-3, from the item number: a small stable variation (rivets, trim pattern) so like items differ. */
  v: number;
  /**
   * SYS-platform-beta/avatar-gear-seed (foundry request, owner s380): an unsigned 32-bit FNV-1a hash of `"item:<number>"`, a
   * per-item seed for the v2 pack's variation. From the item number only, so it is the same across restarts, reloads and
   * data load order. Optional: an older engine sends none.
   */
  seed?: number;
}
