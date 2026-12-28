/**
 * SYS-platform-beta/sysop-system-name (owner s344, mmud/docs/ideas/platform-audit.md "Sysop branding"): the name the sysop gives
 * their system, from the engine's public `serverFacts`. It is the page title and the game top bar's brand; "" (not set, or not
 * known yet) keeps the product name and wordmark. Client branding, not game content (ADR-0021).
 */
import { useEffect, useSyncExternalStore } from "react";
import { PRODUCT } from "./product.js";

/** The product's own name: the page title while no system name is set (index.html's `<title>`). */
export const PRODUCT_NAME = PRODUCT.name;

let current = "";
let asked = false;
const listeners = new Set<() => void>();

/** The page the title goes on: only what it needs, so a node test can stand in for `document`. */
interface TitlePage {
  title: string;
}
const page = (): TitlePage | undefined => (typeof document === "undefined" ? undefined : document);

export const pageTitle = (name: string): string => name || PRODUCT_NAME;

/** A new answer from the server (every `serverFacts` the client reads lands here). */
export function setSystemName(name: string, on: TitlePage | undefined = page()): void {
  const next = name.trim();
  if (on) on.title = pageTitle(next);
  if (next === current) return;
  current = next;
  for (const fn of listeners) fn();
}

export const systemNameNow = (): string => current;

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/**
 * The system name for a page that does not run the facts feed (the game screen): asks the server once per page load, then
 * follows any later answer (a sign-in page's feed). A failed ask keeps the product name.
 */
export function useSystemName(): string {
  const name = useSyncExternalStore(subscribe, systemNameNow, systemNameNow);
  useEffect(() => {
    if (asked) return;
    asked = true;
    void import("../hooks/accountApi.js").then((m) => m.fetchServerFacts()).then((f) => {
      if (f) setSystemName(f.systemName);
    }).catch(() => { /* keep the product name */ });
  }, []);
  return name;
}
