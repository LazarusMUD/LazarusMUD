import { CAPABILITIES, type Capability } from "@lazarus/automation/model/actions/catalog";

/**
 * The `caps` of an engine `capabilities` message (spec §6.1). Unknown entries are dropped, so
 * an engine that adds a capability before the client knows it changes nothing here. A malformed
 * message yields null: the client keeps showing no gated controls rather than guess.
 */
export function parseCapabilities(raw: unknown): Capability[] | null {
  if (!Array.isArray(raw)) return null;
  return CAPABILITIES.filter((c) => raw.includes(c));
}

/**
 * The pool bar shows for a caster (`spells`) once the prompt has carried a pool value. Its
 * label and values come from the prompt (spec §6.2); an L1 Mystic's prompt has no pool yet,
 * so neither does the bar.
 */
export function showPoolBar(caps: readonly Capability[] | null, pool: number | null): boolean {
  return pool !== null && (caps?.includes("spells") ?? false);
}
