import { useEffect, useMemo, useState } from "react";
import type { RealmViewReply } from "../hooks/useGameConnection.js";
import { approvedFaq, helpDocs, type GameTopic, type HelpDoc } from "./search.js";
import type { WorldClass } from "@lazarus/automation/nav/classId";
import type { WorldKindNames } from "@lazarus/protocol/messages";

/**
 * SYS-platform-beta/client-help-unified: the game's help topics for the Help search, fetched once (about 130 KB) and kept for ten
 * minutes, so reopening Help costs nothing and a sysop's help edit shows up soon after. Without them (signed out, the fixture,
 * a failed fetch) the search still covers the manual and the FAQ.
 */
// cap: engineering help index cache life
const KEEP_MS = 10 * 60_000;
let cached: { at: number; topics: GameTopic[]; classes?: WorldClass[]; kindNames?: WorldKindNames } | null = null;

/** Tests only: forget the kept topics. */
export function resetHelpIndexCache(): void {
  cached = null;
}

/** `lazarus`: the Lazarus interface is showing, so its own manual text and FAQ entries are searched too. */
export function useHelpDocs(fetchIndex?: () => Promise<RealmViewReply>, now: () => number = () => performance.now(), lazarus = false) {
  return useHelpIndex(fetchIndex, now, lazarus).docs;
}

/** The searchable documents, the world's classes (the helpindex reply's `classes`: class advice by class id, client-class-gates-by-id) and its kind words (`kindNames`, world-kind-names-client). */
export function useHelpIndex(fetchIndex?: () => Promise<RealmViewReply>, now: () => number = () => performance.now(), lazarus = false): { docs: HelpDoc[]; classes?: WorldClass[]; kindNames?: WorldKindNames } {
  const fresh = cached && now() - cached.at < KEEP_MS ? cached : null;
  const [got, setGot] = useState<{ topics: GameTopic[]; classes?: WorldClass[]; kindNames?: WorldKindNames } | null>(fresh);
  useEffect(() => {
    if (!fetchIndex || fresh) return;
    let live = true;
    void fetchIndex().then((r) => {
      if (!r.ok || r.rows?.view !== "helpindex") return;
      const next = { topics: r.rows.topics, ...(r.rows.classes ? { classes: r.rows.classes } : {}), ...(r.rows.kindNames ? { kindNames: r.rows.kindNames } : {}) };
      cached = { at: now(), ...next };
      if (live) setGot(next);
    });
    return () => {
      live = false;
    };
    // fetch once per mount; `fresh` and `now` are read at mount on purpose
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchIndex]);
  return useMemo(() => ({ docs: helpDocs(got?.topics ?? [], approvedFaq(lazarus, got?.classes, got?.kindNames), lazarus), ...(got?.classes ? { classes: got.classes } : {}), ...(got?.kindNames ? { kindNames: got.kindNames } : {}) }), [got, lazarus]);
}
