// The Avatar gear nav badge: items not yet reviewed. The old console set it only once the tab had been opened; this
// loads it at start so the badge is right from the first paint (main.tsx may call startGearBadge; AvatarGear keeps it
// current after that).
import { api } from "./api";
import { arrOf, isBool, isStr, opt, optNul, shape } from "./reply";
import { setBadge } from "./store";

export const gearTodo = (items: { verdict?: string | null }[]): number => items.filter((it) => !it.verdict).length;

export async function startGearBadge(): Promise<void> {
  try {
    const r = await api(shape({ configured: opt(isBool), items: opt(arrOf(shape({ verdict: optNul(isStr) }))) }), "/api/gear");
    if (r.configured !== false && Array.isArray(r.items)) setBadge("gear", gearTodo(r.items));
  } catch {
    /* no badge until the page is opened */
  }
}
