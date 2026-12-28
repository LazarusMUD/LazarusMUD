import { Wordmark } from "./Wordmark.js";
import { useSkin } from "../skins/index.js";
import { PRODUCT_NAME, useSystemName } from "./systemName.js";

/**
 * The game top bar's brand (SYS-platform-beta/sysop-system-name): the sysop's system name as text when set, else the
 * LazarusMUD mark (the cropped poster still, owner s374 `client-brand-ansi-look`; on a phone it heads the Menu). A skin with
 * `brandMark: "text"` (ANSI Revival, owner s375) shows the product name as text in its own style instead.
 */
export function TopBarBrand() {
  const name = useSystemName();
  const skin = useSkin();
  if (name) return <span className="system-name" title={name}>{name}</span>;
  return skin.brandMark === "text" ? <span className="system-name">{PRODUCT_NAME}</span> : <Wordmark width={140} />;
}
