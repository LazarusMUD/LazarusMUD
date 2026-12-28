// SYS-platform-beta/console-nav-topbar (owner s416). One sticky header line: the name, then short chips (game server,
// version, online, rates or event, update available, restart pending, watchdog paused) that open their page; then Sign
// out. The grouped nav sits beside the page on a wide screen. On a phone (≤ 760px) the menu button opens it as a panel
// that starts BELOW the header, so its first items are never under the bar (the s416 bug: the old full-height panel put
// Overview and Connections under the header, where they could not be tapped).
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { api } from "../lib/api";
import { Icon } from "../kit/Icon";
import { cap1, fmtAge, fmtCountdown, fmtSecs } from "../lib/format";
import { useShared, type Shared } from "../lib/store";
import { BOOSTS } from "../lib/words";
import { updateChipTag, type UpdateView } from "../lib/server-updates";
import { Badge, Chip, HelpButton, type Tone } from "../kit";
import { help } from "../pages/topBarHelp";
import { GROUP_TITLES, PAGES, type Group, type PageDef } from "./pages";
import RestartBar from "./RestartBar";
import { engineBanner, pendingText } from "../lib/engine-banner";
import { go } from "./router";
import { SearchBox } from "./Search";
import { isAddonsState, type AddonNavLink } from "../lib/server-addons";
import { isAny } from "../lib/reply";

const signOut = () => void api(isAny, "/api/signout", {}).catch(() => {}).finally(() => location.reload());

/** Seconds left on a planned restart or stop, counted down between status polls. */
export function useRestartLeft(): { left: number; stop: boolean; reset: boolean } | null {
  const s = useShared((x) => x.status);
  const at = useShared((x) => x.statusAt);
  const [, tick] = useState(0);
  const pending = s?.restartIn ?? null;
  useEffect(() => {
    if (pending === null) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [pending]);
  if (pending === null) return null;
  return { left: Math.max(0, pending - Math.floor((Date.now() - at) / 1000)), stop: !!s?.restartStop, reset: !!s?.restartReset };
}

/**
 * console-topbar-360 (owner s507, "urgent first"): true while chips are hidden past the bar's right edge, so the bar fades
 * there to say it scrolls. Checked after every render (chips come and go), on resize and on scroll.
 */
function useMoreRight(): [RefObject<HTMLDivElement | null>, boolean] {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const check = () => { const el = ref.current; if (el) setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 1); };
  useLayoutEffect(check);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    el.addEventListener("scroll", check, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener("scroll", check); };
  }, []);
  return [ref, more];
}

function serverChip(c: Shared["container"], err?: string): { text: string; tone?: Tone; title?: string } {
  if (err) return { text: "Game server: unknown", tone: "bad", title: err };
  if (!c) return { text: "Game server …" };
  if (!c.available) return { text: "Local game server" };
  if (!c.exists) return { text: "No game server", tone: "bad", title: "The game server is not installed, or it was removed." };
  if (!c.running) return { text: "Stopped", tone: "bad" };
  return c.health === "healthy" ? { text: "Running", tone: "ok" } : { text: c.health ? cap1(c.health) : "Starting", tone: "warn" };
}

export function TopBar({ menuOpen, onMenu }: { menuOpen: boolean; onMenu: () => void }) {
  const sh = useShared();
  const restart = useRestartLeft();
  const c = sh.container;
  const server = serverChip(c, sh.containerError);
  const build = (c?.image ?? "").split(":")[1]?.split("@")[0];
  const s = sh.status;
  const [chipsRef, more] = useMoreRight();
  // SYS-platform-beta/everyday-rates: the chip names drops, spawns and regen too when one is not ×1.
  const boosted = s?.rates ? BOOSTS.filter((b) => (s.rates?.[b.key] ?? 1) !== 1) : [];
  const rates = s?.rates && (s.rates.expMultiplier !== 1 || s.rates.cashMultiplier !== 1 || boosted.length) ? s.rates : null;
  const updTag = updateChipTag(sh.update as UpdateView | undefined);
  return (
    <header className="topbar">
      <button type="button" className="menu-btn" aria-label={menuOpen ? "Close menu" : "Open menu"} aria-expanded={menuOpen} aria-controls="nav" onClick={onMenu}>
        <Icon name={menuOpen ? "x" : "menu"} size={20} />
      </button>
      <div className="brand">LazarusMUD <span>console</span></div>
      <SearchBox />
      <div className={`chips${more ? " more" : ""}`} ref={chipsRef}>
        <Chip tone={server.tone} title={server.title ?? c?.detail} onClick={() => go("/server/updates")}>
          <Icon name="dot" size={10} /> {server.text}{s && !sh.statusError && <span className="phone-only">{` · ${s.players.length}`}</span>}
        </Chip>
        {build && <Chip className="wide-only" title={c?.image} onClick={() => go("/server/updates")}>{build}</Chip>}
        <Chip className="wide-only" tone={sh.statusError ? "bad" : undefined} title={sh.statusError ?? s?.players.map((p) => `${p.name} (L${p.level})`).join(", ")} onClick={() => go("/players/online")}>
          {sh.statusError ? "Online ?" : s ? `${s.players.length} online` : "Online …"}
        </Chip>
        {rates && <Chip className="wide-only" tone="accent" title={rates.bannerLabel} onClick={() => go("/game/live-ops/rates")}>Experience ×{rates.expMultiplier} · coins ×{rates.cashMultiplier}{boosted.map((b) => ` · ${b.words} ×${rates[b.key]}`).join("")}</Chip>}
        {updTag && <Chip className="late" tone="accent" title="A new release is ready to install" onClick={() => go("/server/updates")}>Update<span className="t-wide"> {updTag}</span></Chip>}
        {restart && <Chip tone="warn" onClick={() => go(restart.reset ? "/danger" : "/game/live-ops/restart")}>{restart.reset ? "World Reset" : restart.stop ? "Stop" : "Restart"}<span className="t-wide"> in {fmtSecs(restart.left)}</span><span className="phone-only"> {fmtCountdown(restart.left)}</span></Chip>}
        {c?.maintenance && <Chip tone="warn" title="The watchdog is not restarting the game server while the console has it stopped." onClick={() => go("/server/updates")}>
          <span className="t-wide">Watchdog paused{c.maintenanceSince ? ` · ${fmtAge(c.maintenanceSince)}` : ""}</span><span className="phone-only">Paused</span>
        </Chip>}
      </div>
      <HelpButton help={help.topBar} about="the top bar" />
      <button type="button" className="btn signout" title="Sign this browser out of the console" onClick={signOut}>Sign Out</button>
    </header>
  );
}

function NavLink({ p, on, onPick }: { p: PageDef; on: boolean; onPick: () => void }) {
  const badges = useShared((s) => s.badges);
  const n = (p.badges ?? []).reduce((a, k) => a + (badges[k] ?? 0), 0);
  return (
    <a href={`#${p.path}`} className={`nv${on ? " on" : ""}${p.group === "danger" ? " danger" : ""}`} aria-current={on ? "page" : undefined}
      onClick={(e) => { e.preventDefault(); go(p.path); onPick(); }}>
      <span>{p.title}</span>
      <Badge n={n} title={p.badges?.includes("gear") ? "Items left to check" : "Open bug reports and player requests"} />
    </a>
  );
}

/** addon-host-core H2b: the running add-ons' nav entries (ADR-0042 rule 6), read once when the console opens. They link
 *  to the add-on's own pages under its mount; with add-ons off there are none. A change waits for the console's restart,
 *  which reloads this page. */
function useAddonNav(): AddonNavLink[] {
  const [nav, setNav] = useState<AddonNavLink[]>([]);
  useEffect(() => {
    let live = true;
    void api(isAddonsState, "/api/addons").then((s) => { if (live && s.configured !== false) setNav(s.nav ?? []); }).catch(() => {});
    return () => { live = false; };
  }, []);
  return nav;
}

export function Nav({ current, open, onPick }: { current: PageDef; open: boolean; onPick: () => void }) {
  const groups: Group[] = ["top", "players", "game", "server", "danger"];
  const addonNav = useAddonNav();
  return (
    <nav id="nav" className={`side${open ? " open" : ""}`} aria-label="Console">
      {groups.map((g) => (
        <Fragment key={g}>
          <div className={`nav-group ${g}`}>
            {GROUP_TITLES[g] && <div className="grp">{GROUP_TITLES[g]}</div>}
            {PAGES.filter((p) => p.group === g).map((p) => <NavLink key={p.path} p={p} on={p === current} onPick={onPick} />)}
          </div>
          {g === "server" && addonNav.length > 0 && (
            <div className="nav-group addons">
              <div className="grp">Add-ons</div>
              {addonNav.map((n) => <a key={`${n.addon}${n.href}`} className="nv" href={n.href}><span>{n.label}</span></a>)}
            </div>
          )}
        </Fragment>
      ))}
      <a className="nv guide" href="/guide/" target="_blank" rel="noopener">Sysop guide <Icon name="external" size={14} /></a>
      <button type="button" className="nv nav-signout" onClick={signOut}>Sign Out</button>
    </nav>
  );
}

export function UpdateBanner() {
  const fresh = useShared((s) => s.newVersion);
  if (!fresh) return null;
  const tap = matchMedia("(pointer: coarse)").matches ? "tap" : "click";
  return <button type="button" className="update-banner" onClick={() => location.reload()}>A new version of the console is ready. To update, {tap} here.</button>;
}

/** SYS-platform-beta/console-instant-reads (R9): why the page may be out of date (the game server restarting, or this
 *  console on the slower path), and the writes the game server accepted and has not finished. */
export function EngineBanner() {
  const engine = useShared((s) => s.engine);
  const container = useShared((s) => s.container);
  const pending = useShared((s) => s.pending);
  const b = engineBanner(engine, container);
  return (
    <>
      {b && <div className={`engine-banner ${b.tone}`} role="status">{b.text}</div>}
      {pending.length > 0 && <div className="engine-banner pending" role="status">{pendingText(pending)}</div>}
    </>
  );
}

export function Layout({ current, children }: { current: PageDef; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const grey = useShared((s) => engineBanner(s.engine, s.container)?.grey ?? false);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [open]);
  return (
    <>
      <UpdateBanner />
      <TopBar menuOpen={open} onMenu={() => setOpen(!open)} />
      <div className="shell">
        {open && <div className="scrim" onClick={() => setOpen(false)} />}
        <Nav current={current} open={open} onPick={() => setOpen(false)} />
        <main className={grey ? "stale" : undefined} aria-busy={grey || undefined}><EngineBanner />{children}</main>
      </div>
      <RestartBar />
    </>
  );
}
