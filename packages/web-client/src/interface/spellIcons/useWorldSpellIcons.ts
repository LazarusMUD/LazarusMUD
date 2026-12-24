import { useEffect, useState } from "react";
import { loadGameData, useGameDataVersion } from "../../gameData.js";
import type { WorldSpellIcons } from "./slotIcon.js";

/**
 * SYS-platform-beta/client-spell-icon-from-world: the Action Bar icons the world's spells name (nav.json `spellIcons`, built from
 * the editor's spells.icon), fetched with the other nav.json readers' shared copy and again after a publish; null until it lands.
 */
export function useWorldSpellIcons(): WorldSpellIcons | null {
  const [icons, setIcons] = useState<WorldSpellIcons | null>(null);
  const dataVersion = useGameDataVersion();
  useEffect(() => {
    let live = true;
    void loadGameData<{ spellIcons?: unknown }>("/data/nav.json", {}).then((c) => {
      if (!live) return;
      const t = c.spellIcons;
      setIcons(t && typeof t === "object" && !Array.isArray(t) ? (t as WorldSpellIcons) : null);
    });
    return () => {
      live = false;
    };
  }, [dataVersion]);
  return icons;
}
