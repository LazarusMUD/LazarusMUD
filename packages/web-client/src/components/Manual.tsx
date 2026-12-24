import { useHelpPlace, type HelpPlace, type HelpWhere } from "../help/helpPlace.js";

/**
 * The manual's place in the URL (SYS-platform-beta/client-manual): the section id, "" for the contents, so the back button
 * walks sections. Opening it from Help replaces the Help topic in the same step, so back from the manual lands on Help again.
 */
export function useManual(where: HelpWhere): HelpPlace {
  return useHelpPlace(where, "manual");
}
