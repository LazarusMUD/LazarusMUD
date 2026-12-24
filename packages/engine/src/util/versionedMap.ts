/**
 * A Map that counts its writes (set, delete, clear), so a cache built from it can tell it is stale without copying it.
 * SYS-platform-beta/tick-roster-sort-alloc: the server's player-to-session map, which keys the action-delay walk.
 */
export class VersionedMap<K, V> extends Map<K, V> {
  /** Bumps on every write that can change the map's entries or their order. */
  version = 0;

  override set(key: K, value: V): this {
    this.version++;
    return super.set(key, value);
  }

  override delete(key: K): boolean {
    this.version++;
    return super.delete(key);
  }

  override clear(): void {
    this.version++;
    super.clear();
  }
}
