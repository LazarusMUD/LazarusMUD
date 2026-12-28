import { useCallback, useLayoutEffect, useState, type ReactNode } from "react";
import { useAuth } from "../auth/AuthContext.js";
import { SkinContext, SkinPickerContext, applySkin, skinById } from "./index.js";
import { loadSkinId, saveSkinId } from "./storage.js";

/**
 * The signed-in account's skin (client-ui-spec §5.1, §7.3): Ironbound until the account picks
 * another. Switching sets `data-skin` before paint, with no reload; the terminal refits itself
 * once the new skin's font has loaded (`Terminal`).
 */
export function SkinProvider({ children }: { children: ReactNode }) {
  const { username } = useAuth();
  const [picked, setPicked] = useState(() => ({ account: username, skin: skinById(loadSkinId(username)) }));
  // A different account (sign-in, log-out) brings its own saved choice.
  const skin = picked.account === username ? picked.skin : skinById(loadSkinId(username));
  if (picked.account !== username) setPicked({ account: username, skin });

  useLayoutEffect(() => {
    void applySkin(skin);
  }, [skin]);

  const pick = useCallback(
    (id: string) => {
      const next = skinById(id);
      saveSkinId(username, next.id);
      setPicked({ account: username, skin: next });
    },
    [username],
  );

  return (
    <SkinContext.Provider value={skin}>
      <SkinPickerContext.Provider value={pick}>{children}</SkinPickerContext.Provider>
    </SkinContext.Provider>
  );
}
