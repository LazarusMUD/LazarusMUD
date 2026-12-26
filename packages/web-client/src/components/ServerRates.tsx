import { useEffect, useState } from "react";
import { boostLabel, ratesLine, type ServerFacts } from "@lazarus/automation/model/serverOptions";
import { setSystemName } from "../brand/systemName.js";
import { setBrand } from "../brand/banner.js";

/** How often an open sign-in page or character list asks again, so a console change shows without a reload. */
// cap: engineering facts refresh poll
export const FACTS_REFRESH_MS = 30_000;

type FetchFacts = () => Promise<ServerFacts | null>;

/** Loaded on first use, so a page that only renders the line pulls in no socket code (and the node-env tests stay DOM-free). */
const fetchLive: FetchFacts = () => import("../hooks/accountApi.js").then((m) => m.fetchServerFacts());

/** The page the feed watches: only what it needs, so a test can stand in for `document`. */
export interface FeedPage {
  visibilityState: string;
  addEventListener(type: "visibilitychange", fn: () => void): void;
  removeEventListener(type: "visibilitychange", fn: () => void): void;
}

/**
 * Ask on start, every FACTS_REFRESH_MS while the page is visible, and when it becomes visible again; each answer goes to
 * `onFacts` (a failed ask keeps the last one). Returns the stop function.
 */
export function startFactsFeed(fetchFacts: FetchFacts, onFacts: (f: ServerFacts) => void, page: FeedPage): () => void {
  let live = true;
  const ask = () => {
    if (page.visibilityState === "hidden") return;
    void fetchFacts().then((f) => {
      if (live && f) onFacts(f);
    });
  };
  ask();
  const timer = setInterval(ask, FACTS_REFRESH_MS);
  const onVisible = () => {
    if (page.visibilityState === "visible") ask();
  };
  page.addEventListener("visibilitychange", onVisible);
  return () => {
    live = false;
    clearInterval(timer);
    page.removeEventListener("visibilitychange", onVisible);
  };
}

/** Each answer also sets the page title, the top bar's name and the banner (SYS-platform-beta/sysop-system-name + sysop-banner). */
function applyFacts(f: ServerFacts) {
  setSystemName(f.systemName);
  setBrand({ banner: f.banner, poweredBy: f.bannerPoweredBy, effect: f.bannerEffect });
}

/** One facts feed per page, shared by everything that uses the default ask (the strip, the rates line): first in starts it, last out stops it. */
const sharedSubscribers = new Set<(f: ServerFacts) => void>();
let sharedLast: ServerFacts | null = null;
let sharedStop: (() => void) | null = null;

function subscribeShared(onFacts: (f: ServerFacts) => void): () => void {
  sharedSubscribers.add(onFacts);
  if (sharedLast) onFacts(sharedLast);
  if (!sharedStop) {
    sharedStop = startFactsFeed(fetchLive, (f) => { sharedLast = f; for (const fn of sharedSubscribers) fn(f); }, document);
  }
  return () => {
    sharedSubscribers.delete(onFacts);
    if (sharedSubscribers.size === 0 && sharedStop) { sharedStop(); sharedStop = null; sharedLast = null; }
  };
}

/**
 * The server's public facts for a page; null until the first answer, and while the server can't be asked. The default ask is
 * shared (one per page, however many components use it); a custom `fetchFacts` (tests) keeps its own feed.
 */
export function useServerFacts(fetchFacts?: FetchFacts): ServerFacts | null {
  const [facts, setFacts] = useState<ServerFacts | null>(null);
  useEffect(() => {
    const on = (f: ServerFacts) => { setFacts(f); applyFacts(f); };
    return fetchFacts ? startFactsFeed(fetchFacts, on, document) : subscribeShared(on);
  }, [fetchFacts]);
  return facts;
}

/**
 * SYS-platform-beta/rates-line (mmud/docs/ideas/server-rates-line.md): the sysop's notice and the event text, if set, over the rates
 * line ("Exp ×2 · Coin drops ×1.5 · PvP: level 4+, within 9 levels"). Sign-in, sign-up and the character list.
 */
export function ServerRates({ facts }: { facts: ServerFacts | null }) {
  if (!facts) return null;
  const event = boostLabel(facts);
  return (
    <div className="server-rates" aria-label="Server Rates">
      {facts.notice && <p className="server-rates-event">{facts.notice}</p>}
      {event && <p className="server-rates-event">{event}</p>}
      <p className="server-rates-line">{ratesLine(facts)}</p>
    </div>
  );
}

/** The line with its own facts feed (pages that don't already hold the facts). */
export function LiveServerRates() {
  return <ServerRates facts={useServerFacts()} />;
}
