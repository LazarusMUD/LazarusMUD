import { useEffect, useState } from "react";

/**
 * The current time, refreshed every `intervalMs`, for readouts that change as time passes. `clock` is the wall clock by
 * default; a readout measured against the game's own stamps passes `gameNow` (gameClock.ts).
 */
export function useNow(intervalMs: number, clock: () => number = Date.now): number {
  const [now, setNow] = useState(() => clock());
  useEffect(() => {
    const id = setInterval(() => setNow(clock()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs, clock]);
  return now;
}
