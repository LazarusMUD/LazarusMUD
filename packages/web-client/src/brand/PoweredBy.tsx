/**
 * SYS-platform-beta/sysop-banner: the powered-by lines (platform-audit.md "Sysop branding"). Both read the product identity
 * (brand/product.ts), so a rename is one line. The Settings line is always shown, without a version number
 * (owner s878, SYS-platform-beta/client-no-version-shown; bug reports carry the build); a sysop who edits it out
 * does so at their own risk.
 */
import { PRODUCT } from "./product.js";

/** The product's name, linked once its URL is decided (brand/product.ts). */
export function ProductName() {
  return PRODUCT.url ? <a href={PRODUCT.url} target="_blank" rel="noopener noreferrer">{PRODUCT.name}</a> : <>{PRODUCT.name}</>;
}

/** The always-on line at the bottom of Settings. */
export function PoweredBySettings() {
  return <p className="powered-by settings-powered-by">Powered by <ProductName /></p>;
}
