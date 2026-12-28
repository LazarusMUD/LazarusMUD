/**
 * A counter a content publish bumps once its templates are in place (content/liveApply.ts, ADR-0034). Caches whose inputs are
 * template ids rather than template objects (net/settleSweep.ts, net/selfView.ts, data/creationHelpPages.ts,
 * data/emptyCacheSlot.ts) include it, so a publish that edits a template behind an unchanged id makes them recompute.
 * Vanilla never bumps it.
 */
let epoch = 0;

export function contentEpoch(): number {
  return epoch;
}

export function bumpContentEpoch(): void {
  epoch++;
}
