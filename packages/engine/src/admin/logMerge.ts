// SYS-platform-beta/edge-log-into-console (F33, owner s497: one timeline): the console's game log is the engine's and the
// edge's container logs merged by each line's `time` (platform/log.ts writes it last). A line with no time (a console
// banner, a stack line) keeps the time of the line before it in its own log, so it stays with that line.

const TIME = /"time":"([^"]+)"\}\s*$/;

/** The line's own time (ms), or undefined. */
export function lineTime(line: string): number | undefined {
  const m = TIME.exec(line);
  if (!m) return undefined;
  const t = Date.parse(m[1]);
  return Number.isNaN(t) ? undefined : t;
}

type Head = { line: string; key: number };

/** Each log in its own order; across logs, by time; a tie goes to the earlier log in `sources` (the engine). */
export async function* mergeLogLines(sources: AsyncIterable<string>[]): AsyncGenerator<string> {
  const its = sources.map((s) => s[Symbol.asyncIterator]());
  const last = sources.map(() => -Infinity);
  const heads: (Head | undefined)[] = [];
  const pull = async (i: number): Promise<Head | undefined> => {
    const r = await its[i].next();
    if (r.done) return undefined;
    last[i] = lineTime(r.value) ?? last[i];
    return { line: r.value, key: last[i] };
  };
  for (let i = 0; i < its.length; i++) heads.push(await pull(i));
  for (;;) {
    let best = -1;
    for (let i = 0; i < heads.length; i++) if (heads[i] && (best < 0 || heads[i]!.key < heads[best]!.key)) best = i;
    if (best < 0) return;
    yield heads[best]!.line;
    heads[best] = await pull(best);
  }
}

/** Whole texts (a `docker logs --tail`), merged; the last `tail` lines kept. */
export async function mergeLogText(texts: string[], tail: number): Promise<string> {
  const lines = (t: string) => (async function* () { yield* t.split("\n").filter((l, i, a) => l !== "" || i < a.length - 1); })();
  const out: string[] = [];
  for await (const l of mergeLogLines(texts.map(lines))) out.push(l);
  const kept = out.slice(-tail);
  return kept.length ? `${kept.join("\n")}\n` : "";
}
