// SYS-platform-beta/update-prebuild-map-data: when the console starts `update.mjs prepare <tag>` by itself.
export interface PrepareRecord { tag?: string; status?: string; pid?: number; interrupted?: boolean }

/**
 * After a check: prepare the ready game-server release in the background. Never for a web-page-only release, never while
 * another job runs, and once per tag: a prepare that ended (done or failed) for this tag is not started again, so a
 * failure cannot loop. A "running" record whose process is gone counts as ended.
 */
export function shouldPrepare(o: {
  latest: { tag: string; kind: string; ready: boolean } | null | undefined;
  enabled: boolean;
  updateRunning: boolean;
  restoreRunning: boolean;
  prepare: PrepareRecord | null;
  prepareRunning: boolean;
}): boolean {
  const l = o.latest;
  if (!l || !l.ready || l.kind !== "engine" || !o.enabled) return false;
  if (o.updateRunning || o.restoreRunning || o.prepareRunning) return false;
  return o.prepare?.tag !== l.tag;
}
