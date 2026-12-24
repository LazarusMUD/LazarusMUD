/**
 * The app icon scheme (`SYS-platform-beta/client-brand-icons`, owner s342): seven NodeMMUD icon schemes, chosen per device
 * under Settings → App icon. The choice swaps the page's icon, apple-touch-icon and manifest links. The tab icon changes at
 * once; a Home Screen icon is fixed when the app is added, so the player removes and re-adds it.
 * Artwork: our own (files in public/icons and public/manifests).
 */
export interface IconScheme { id: string; name: string; description: string }

export const ICON_SCHEMES: readonly IconScheme[] = [
  { id: "arcane", name: "Arcane", description: "Red shield, blue spell glow" },
  { id: "ironclad", name: "Ironclad", description: "Black shield on charcoal" },
  { id: "oxblood", name: "Oxblood", description: "Dark red shield on charcoal" },
  { id: "frost", name: "Frost", description: "Blue shield, icy glow" },
  { id: "verdant", name: "Verdant", description: "Green shield, green glow" },
  { id: "void", name: "Void", description: "Purple shield, violet glow" },
  { id: "ember", name: "Ember", description: "Black shield, fire glow" },
];

export const DEFAULT_ICON = "arcane";
export const ICON_KEY = "lazarusmud.appIcon";

const known = (id: string | null | undefined): id is string => !!id && ICON_SCHEMES.some((s) => s.id === id);

/** The saved scheme for this device, or the default when there is none or storage can't be read. */
export function loadIconId(storage: () => Storage = () => localStorage): string {
  try {
    const id = storage().getItem(ICON_KEY);
    return known(id) ? id : DEFAULT_ICON;
  } catch {
    return DEFAULT_ICON;
  }
}

/** Saves the choice; a storage failure is ignored (the icon still changes for this page). */
export function saveIconId(id: string, storage: () => Storage = () => localStorage): void {
  try {
    storage().setItem(ICON_KEY, id);
  } catch {
    // Private mode, blocked site data or a full quota: keep it for this page only.
  }
}

/** The file each head link points at for a scheme. */
export const iconHrefs = (id: string) => ({
  icon: `/icons/${id}-favicon-32.png`,
  appleTouch: `/icons/${id}-apple-touch-icon.png`,
  manifest: `/manifests/${id}.json`,
});

/** Points the head's icon, apple-touch-icon and manifest links at `id` (unknown ids fall back to the default). */
export function applyIcon(id: string, doc: Document = document): void {
  const h = iconHrefs(known(id) ? id : DEFAULT_ICON);
  const set = (rel: string, href: string) => {
    const link = doc.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
    if (link && link.getAttribute("href") !== href) link.setAttribute("href", href);
  };
  set("icon", h.icon);
  set("apple-touch-icon", h.appleTouch);
  set("manifest", h.manifest);
}
