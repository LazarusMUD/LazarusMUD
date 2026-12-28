import { useCallback, useEffect, useRef } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

/** Where Help stands: a sheet over the game, or a page of the account area. */
export type HelpWhere = "game" | "account";
/** The URL parameter of Help in each place, and of the client manual in both. */
export const HELP_PARAM: Record<HelpWhere, string> = { game: "gamehelp", account: "help" };
export const MANUAL_PARAM = "manual";

/**
 * Pages followed since Help (or the Manual) opened, from a history entry's state. An entry with no count is a first page. So is
 * one opened in the other place: a reload in the game can land on the character list, which can't show the sheet's topics.
 */
export function helpSteps(state: unknown, where: HelpWhere): number {
  const s = state as { helpSteps?: unknown; helpIn?: unknown } | null;
  return s?.helpIn === where && typeof s.helpSteps === "number" && s.helpSteps > 0 ? s.helpSteps : 0;
}

export interface HelpPlace {
  /** The topic or section; "" for the overview or contents; null when closed. */
  at: string | null;
  open: (id?: string) => void;
  close: () => void;
  /** Returns to the previous Help or Manual page; absent on the first page, so it can never leave Help. */
  back: (() => void) | undefined;
}

/**
 * SYS-platform-beta/help-manual-back-button: one Help or Manual page's place in the URL. Each page is a history entry that
 * carries its own step count, so the buttons stay right through a reload and the browser's Back and Forward. Help and the
 * Manual share the count: the Manual opened from a topic is one step on from it.
 */
export function useHelpPlace(where: HelpWhere, page: "help" | "manual"): HelpPlace {
  const param = page === "help" ? HELP_PARAM[where] : MANUAL_PARAM;
  const [params, setParams] = useSearchParams();
  const { key, state } = useLocation();
  const navigate = useNavigate();
  const steps = helpSteps(state, where);
  const at = params.get(param);

  const open = useCallback((id = "") => {
    if (params.get(param) === id) return; // already here: no step that Back would seem to do nothing on
    const inHelp = params.has(HELP_PARAM[where]) || params.has(MANUAL_PARAM);
    const next = new URLSearchParams(params);
    for (const p of [HELP_PARAM.game, HELP_PARAM.account, MANUAL_PARAM]) next.delete(p);
    next.set(param, id);
    setParams(next, { state: inHelp ? { helpSteps: steps + 1, helpIn: where } : null });
  }, [params, setParams, param, steps, where]);

  const close = useCallback(() => {
    const next = new URLSearchParams(params);
    next.delete(param);
    setParams(next);
  }, [params, setParams, param]);

  // A second press before the browser has moved would go back two pages, and could leave Help.
  const leaving = useRef(false);
  useEffect(() => {
    leaving.current = false;
  }, [key]);
  const back = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    navigate(-1);
  }, [navigate]);

  return { at, open, close, back: at !== null && steps > 0 ? back : undefined };
}
