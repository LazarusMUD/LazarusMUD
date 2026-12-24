import type { KeyboardEvent, MouseEvent, PointerEvent } from "react";
import { compassActivates } from "../../modules/controls.js";
import { ROSE_POINTS, rosePoint, roseExits, roseTitle } from "./rose.js";

/**
 * SYS-platform-beta/vellum-place-leaf: the Exits wind rose on the Place leaf (greenlit Vellum design; parity for the 1.5 Compass).
 * The rose is drawn in SVG (decoration, hidden from screen readers); each point is a real button laid over its label, so
 * keyboard and screen readers get the same buttons the 1.5 Compass has. Same move commands as typing, one send per press.
 */
export function ExitsRose({ exits, send }: { exits: readonly string[]; send(line: string): void }) {
  // Compass only (owner s779, parity pick 2): no separate list of exit words beside or under the rose.
  const { lit } = roseExits(exits);
  const press = (command: string) => ({
    onPointerDown: (e: PointerEvent) => {
      if (!compassActivates(e)) return;
      e.preventDefault();
      send(command);
    },
    // Keeps the focus in the command line, as the Compass does.
    onMouseDown: (e: MouseEvent) => e.preventDefault(),
    onKeyDown: (e: KeyboardEvent) => {
      if (!compassActivates(e)) return;
      e.preventDefault();
      send(command);
    },
  });
  return (
    <section className="vl-exits" aria-label="Exits">
      <h3 className="vl-rub">Exits</h3>
      <div className="vl-rosebox">
        <div className="vl-rose">
          <RoseArt lit={lit} />
          {ROSE_POINTS.map((p) => {
            const exit = lit.get(p.command);
            const [x, y] = rosePoint(81, p.deg);
            return (
              <button
                key={p.command}
                type="button"
                className={`vl-pt${exit ? " on" : ""}`}
                style={{ left: `${x / 2}%`, top: `${y / 2}%` }}
                data-dir={p.command}
                aria-label={exit && exit.includes(" ") ? exit : undefined}
                title={roseTitle(p.command, exit)}
                {...press(p.command)}
              >
                {p.label}
              </button>
            );
          })}
        </div>
        <div className="vl-updown">
          {(["u", "d"] as const).map((c) => {
            const exit = lit.get(c);
            return (
              <button key={c} type="button" className={`vl-ud${exit ? " on" : ""}`} data-dir={c}
                aria-label={exit && exit.includes(" ") ? exit : undefined} title={roseTitle(c, exit)} {...press(c)}>
                {c === "u" ? "Up" : "Down"}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

/** The rose itself (mockup `rose()`): rings, ticks, eight arms (cardinals over ordinals), a lit arm where the game listed the way. */
function RoseArt({ lit }: { lit: ReadonlyMap<string, string> }) {
  const ticks = [];
  for (let a = 0; a < 360; a += 11.25) {
    const big = a % 45 === 0;
    const [x1, y1] = rosePoint(60, a);
    const [x2, y2] = rosePoint(big ? 51 : 55.5, a);
    ticks.push(<line key={a} x1={x1} y1={y1} x2={x2} y2={y2} className={big ? "tk big" : "tk"} />);
  }
  const arms = [];
  for (const cardinal of [false, true]) {
    for (const p of ROSE_POINTS) {
      if ((p.deg % 90 === 0) !== cardinal) continue;
      const r = cardinal ? 54 : 37;
      const w = cardinal ? 10 : 7.5;
      const tip = rosePoint(r, p.deg).join(" ");
      const l = rosePoint(w, p.deg - 90).join(" ");
      const rr = rosePoint(w, p.deg + 90).join(" ");
      const on = lit.has(p.command) ? " on" : "";
      arms.push(
        <g key={p.command} className={`arm${on}`}>
          <path d={`M100 100 L${l} L${tip} Z`} className="lt" />
          <path d={`M100 100 L${rr} L${tip} Z`} className="dk" />
        </g>,
      );
    }
  }
  return (
    <svg viewBox="0 0 200 200" aria-hidden="true" focusable="false">
      <circle cx="100" cy="100" r="60" className="ring" />
      <circle cx="100" cy="100" r="55.5" className="ring thin" />
      {ticks}
      {arms}
      <circle cx="100" cy="100" r="6.5" className="hub" />
      <circle cx="100" cy="100" r="2.2" className="pin" />
    </svg>
  );
}
