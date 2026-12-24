import { useSyncExternalStore } from "react";

/**
 * SYS-platform-beta/vellum-exitkeys-touch-only (owner s821, main's rule): "touch" is a primary pointer that is coarse, the
 * `(pointer: coarse)` media query vellum.css and useViewport.ts already use. A touchscreen laptop (fine primary pointer) counts
 * as a computer; an iPad with a keyboard still counts as touch. Live: a change of primary pointer re-renders.
 */
export const COARSE_POINTER = "(pointer: coarse)";

function media(): MediaQueryList | null {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(COARSE_POINTER) : null;
}

function subscribe(onChange: () => void): () => void {
  const mq = media();
  if (!mq) return () => {};
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

const coarseNow = () => media()?.matches ?? false;

/** True on a touch screen (primary pointer coarse); false on a computer and wherever matchMedia is missing (server render). */
export function useCoarsePointer(): boolean {
  return useSyncExternalStore(subscribe, coarseNow, () => false);
}
