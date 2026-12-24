/**
 * SYS-platform-beta/party-spell-short-names: which spell a line under `st` belongs to, for the Party panel's buff tags.
 * A spell's line is its (ability 115): the message's third line (engine `commands/status.ts`
 * `statusSpellLine`, show_status). The table maps a line to the spell's short name when exactly ONE spell prints
 * it; a line two or more spells print (line 3) is left out, so the page keeps it as a shortened word. Spells that
 * share one short name (a class's own copy of rcol) count as one spell.
 * `full` maps the same lines to the spell's full name, for the tag's hover/tap list (owner s527: short on the row, full on tap).
 * Built at runtime from the operator's data folder into nav.json (`buffNames`); never committed or bundled (BYO data).
 */
export interface BuffSpell {
  id: number;
  shortName?: string;
  name?: string;
  abilities?: { id: number; value: number }[];
  msgStyle?: number;
  target?: number;
  castMsgB?: number;
}

export function buildBuffNames(
  spells: readonly BuffSpell[],
  line3: (messageId: number) => string | undefined,
): { short: Record<string, string>; full: Record<string, string> } {
  const seen = new Map<string, BuffSpell[]>();
  for (const s of spells) {
    const msg = s.abilities?.find((a) => a.id === 115)?.value ?? 0;
    const line = msg ? line3(msg) : "";
    if (!line || !s.shortName) continue;
    (seen.get(line) ?? seen.set(line, []).get(line)!).push(s);
  }
  const short: Record<string, string> = {};
  const full: Record<string, string> = {};
  for (const [line, [one, ...more]] of seen) {
    if (more.some((s) => s.shortName !== one.shortName)) continue;
    short[line] = one.shortName!;
    full[line] = one.name || one.shortName!;
  }
  return { short, full };
}

/** A message record's three lines (messages.json). */
export interface BuffMessage { line1?: string; line2?: string; line3?: string }

/**
 * SYS-platform-beta/party-buff-names-from-casts: one spell that puts a line under `st`, with the lines a cast of it prints, for
 * the client's learner (nav/buffSources.ts). `short` is the name you type (a spell with none, an item's, is keyed by its full
 * name); `line` its `st` line (ability 115's line 3); `l1`-`l3` its castMsgB lines (caster / target / room), or the built-in
 * ones when castMsgB is 0 or missing (`dflt`, engine `commands/castNoTarget.ts` displayDefaultLines); `s1`-`s3` ability 120's
 * starting lines. Empty lines are left out.
 */
export interface BuffCast {
  short: string;
  name: string;
  line: string;
  msgStyle: number;
  target: number;
  l1?: string;
  l2?: string;
  l3?: string;
  s1?: string;
  s2?: string;
  s3?: string;
  dflt?: true;
}

/** One spell that prints a line: the name to show (`short`, as `BuffCast.short`) and the full name for the hover list. */
export interface BuffCandidate { short: string; full: string }


/**
 * The cast table and, for each `st` line, every spell that prints it (`candidates`, in spell-id order, one entry per
 * short and full name: "bles" is bless and an item's own bless). Built at runtime from the operator's data folder into nav.json (`buffCasts`, `buffCandidates`); never bundled.
 */
export function buildBuffCasts(
  spells: readonly BuffSpell[],
  message: (messageId: number) => BuffMessage | undefined,
): { casts: BuffCast[]; candidates: Record<string, BuffCandidate[]> } {
  const casts: BuffCast[] = [];
  const candidates: Record<string, BuffCandidate[]> = {};
  for (const s of [...spells].sort((a, b) => a.id - b.id)) {
    const ability = (id: number) => s.abilities?.find((a) => a.id === id)?.value ?? 0;
    const id115 = ability(115);
    const line = id115 ? message(id115)?.line3 : undefined;
    const name = s.name || s.shortName || "";
    if (!line || !name) continue;
    const short = s.shortName || name;
    const m = s.castMsgB ? message(s.castMsgB) : undefined;
    const id120 = ability(120);
    const m120 = id120 ? message(id120) : undefined;
    // No castMsgB: the built-in lines (engine `displayDefaultLines`), which the learner reads from the login set (`castLines`).
    const lines = m ? [m.line1, m.line2, m.line3] : [];
    const opt = (k: string, v: string | undefined) => (v ? { [k]: v } : {});
    casts.push({
      short, name, line, msgStyle: s.msgStyle ?? 0, target: s.target ?? 0,
      ...opt("l1", lines[0]), ...opt("l2", lines[1]), ...opt("l3", lines[2]),
      ...opt("s1", m120?.line1), ...opt("s2", m120?.line2), ...opt("s3", m120?.line3),
      ...(m ? {} : { dflt: true as const }),
    });
    const list = (candidates[line] ??= []);
    if (!list.some((c) => c.short === short && c.full === name)) list.push({ short, full: name });
  }
  return { casts, candidates };
}
