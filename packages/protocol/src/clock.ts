// The time source the protocol pieces read (rate limits, the edge's link timers): epoch milliseconds only. The engine's
// injectable game clock (engine util/rng.ts `Clock`) has this shape and more, so the engine passes its own clock here.
export interface Clock {
  /** Epoch milliseconds (drop-in for Date.now()). */
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };
