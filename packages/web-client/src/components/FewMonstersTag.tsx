import type { LoopEntry } from "@lazarus/automation/nav/loops";
import { fewMonstersWords } from "@lazarus/automation/nav/generate";

/**
 * A small "few monsters" tag beside a starved built-in loop's name (SYS-platform-beta/nav-loop-starved-owner-pick, owner
 * s537: shown on every starved lap; `nav/families.ts` `familyLap` marks it with `LoopWhy.starved`). Text only, no icon.
 */
export function FewMonstersTag({ loop }: { loop: Pick<LoopEntry, "why"> }) {
  if (!loop.why?.starved) return null;
  const per = loop.why.supply ?? 0;
  const title = fewMonstersWords(per);
  return <span className="few-monsters" title={title}>Few Monsters</span>;
}
