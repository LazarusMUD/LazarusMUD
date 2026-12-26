import { Link } from "react-router-dom";
import { PRODUCT } from "../brand/product.js";
import { PRODUCT_NAME } from "../brand/systemName.js";

/**
 * SYS-platform-beta/about-page (mmud/docs/ideas/about-page.md): what LazarusMUD is, readable before sign-in. The opening section
 * (headed with the product name since s615; `VISION` in code) is the owner's own words and is never edited here; the one line after it says the rest was written with AI help. Plain words, one
 * idea per sentence. No original game content, no dated counts. The repo link is `PRODUCT.url`.
 */
export const VISION: readonly string[] = [
  "Nostalgia is a hell of a drug. What started as a love letter to MUDs (multi-user dungeons, the pre-cursors to many of today's games) from the past has turned into an attempt to drag them (kicking and screaming, mostly) into the modern world. LazarusMUD is platform for friends, fun, and storytelling through MUD gaming. It's not perfect, but it's built with love and the best intentions. I hope you enjoy it.",
];

export const AI_NOTE = "Everything below was written with AI help, from the project's own records.";

const FACTS: readonly (readonly [string, string])[] = [
  ["In one line", "A classic game, with everything else modern."],
  ["Built with", "TypeScript: a Node game server and a React web client."],
  ["Status", "The whole game is playable. It is a beta, open to everyone, and new features are in progress."],
  ["Self-hosting", "Free on GitHub. Anyone can run a server."],
];

const AREAS: readonly (readonly [string, readonly string[]])[] = [
  ["Platform", [
    "A game server, a gateway, a web client, and an admin console.",
    "Saves in SQLite, a single database file.",
    "Ships with its own game world and data. Add-ons add more options.",
    "Hosts on Linux, Windows, or a Mac. Players use any browser, and on an iPhone it installs as a Home Screen app.",
  ]],
  ["Game server", [
    "Players connect over a secure web connection. There is no public telnet.",
    "The game keeps its classic pace: a one-second tick, combat rounds, and a movement queue.",
    "Background upkeep runs at modern speed.",
    "The nightly cleanup runs while players stay online.",
  ]],
  ["Player client", [
    "A browser client with a lobby, a character view, an action bar, keyboard shortcuts, themes, a manual, and a first-time tour.",
    "Built-in helpers: auto-combat, party support, buffs, coin splitting, and a quick switch between your characters.",
  ]],
  ["For the sysop", [
    "A web console: who is online, accounts, bans, gangs, notices, reports, live events, game options, logs, backups, and updates.",
    "Settings change from the console. Most take effect at once.",
    "An optional content editor changes the world: rooms, monsters, items, shops, spells, and quests.",
    "The game plays by its standard rules unless the host chooses otherwise.",
  ]],
  ["Accounts and security", [
    "Web accounts that hold several characters, with sign-up controls, email, and bans.",
    "A dropped connection gets a short grace period to reconnect.",
    "The game is reachable only through Cloudflare. The console stays on the host or behind a sign-in.",
  ]],
  ["Hosting", [
    "The installer sets up a server for this computer only, or on your own domain through Cloudflare.",
    "The console opens as an app on the host.",
    "Backups from the console, an off-host copy, and a watchdog that restarts a stopped game.",
  ]],
  ["Added features", [
    "Timed events and several characters per account.",
    "Planned: computer-run companions.",
  ]],
];

const CF_GET: readonly string[] = [
  "No open port. Your router and firewall stay closed.",
  "Your home or server address stays hidden.",
  "Secure connections with certificates handled for you.",
  "Floods of junk traffic stop at Cloudflare.",
  "Players see a notice page if your server is down.",
  "Works behind a home router or a carrier that shares your address, with no port forwarding.",
];
const CF_COST: readonly string[] = [
  "A free Cloudflare account and a domain name.",
  "Cloudflare can see the traffic, because it handles the secure connection.",
  "If Cloudflare is down, players cannot reach the game.",
];

/** The About page (`/about`): public, its own scroller inside the Home Screen frame (screens.css `.auth-page`). */
export function AboutPage() {
  return (
    <div className="auth-page info-page about-page-wrap">
      <article className="auth-card info-card about-page">
        <h1>About {PRODUCT_NAME}</h1>
        <p className="about-lede">A classic MUD, running in your browser.</p>

        <section aria-labelledby="about-vision">
          <h2 id="about-vision">{PRODUCT_NAME}</h2>
          <div className="about-vision">
            {VISION.map((p, i) => <p key={i}>{p}</p>)}
          </div>
          <p className="about-ai-note">{AI_NOTE}</p>
        </section>

        <section aria-labelledby="about-what">
          <h2 id="about-what">What It Is</h2>
          <p>LazarusMUD runs a classic MUD (multi-user dungeon) in a web browser. It still plays by all the rules, it's just that it's running natively in a web browser with optional client additions.</p>
          <p>Everything around the game is new. You play in a modern browser client on a computer or a phone. The sysop runs the server from a web console. Nobody edits a configuration file.</p>
          <p>LazarusMUD ships with its own game world and data. Hosts can add more with add-ons.</p>
        </section>

        <section aria-labelledby="about-glance">
          <h2 id="about-glance">At a Glance</h2>
          <dl className="about-facts">
            {FACTS.map(([k, v]) => (
              <div key={k}><dt>{k}</dt><dd>{v}{k === "Self-hosting" && PRODUCT.url && <> <a href={PRODUCT.url} target="_blank" rel="noopener noreferrer">Get LazarusMUD</a></>}</dd></div>
            ))}
          </dl>
        </section>

        <section aria-labelledby="about-areas">
          <h2 id="about-areas">Area by Area</h2>
          {AREAS.map(([name, items]) => (
            <div className="about-area" key={name}>
              <h3>{name}</h3>
              <ul>{items.map((t) => <li key={t}>{t}</li>)}</ul>
            </div>
          ))}
        </section>

        <section aria-labelledby="about-cf">
          <h2 id="about-cf">Why Cloudflare</h2>
          <p>A public LazarusMUD server reaches players through a Cloudflare Tunnel. Your server makes one outgoing connection to Cloudflare, and players reach the game through it.</p>
          <p className="about-flow">player&apos;s browser → Cloudflare → tunnel (opened from your server) → LazarusMUD</p>
          <h3>What You Get</h3>
          <ul>{CF_GET.map((t) => <li key={t}>{t}</li>)}</ul>
          <h3>What It Costs</h3>
          <ul>{CF_COST.map((t) => <li key={t}>{t}</li>)}</ul>
          <p>Docker does a different job. It keeps the game in its own container on your server and makes updates simple. It does not connect players to you. A server for this computer only needs neither.</p>
        </section>

        <p className="auth-footnote"><Link to="/">Back</Link></p>
      </article>
    </div>
  );
}
