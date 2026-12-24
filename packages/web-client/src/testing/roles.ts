// SYS-platform-beta/test-client-markup-pins: read React's static markup the way a screen reader does, so a render test asserts
// what a player meets (a link named "LazarusMUD", an image whose alt is the system name) rather than class names and attribute
// order. Test-only and dependency-free: it parses only renderToStaticMarkup output (well-formed, quoted attributes).

/** One element of the parsed markup. */
export interface El {
  tag: string;
  attrs: Record<string, string>;
  kids: (El | string)[];
  parent: El | null;
}

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#x27": "'", "#39": "'", nbsp: "\u00a0" };
const unescape = (s: string) => s.replace(/&(amp|lt|gt|quot|#x27|#39|nbsp);/g, (_m, e: string) => ENTITY[e]!);

/** Parse renderToStaticMarkup output into a tree under a synthetic root. */
export function parse(html: string): El {
  const root: El = { tag: "#root", attrs: {}, kids: [], parent: null };
  let at = root;
  const token = /<!--[\s\S]*?-->|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^\s=>/]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/g;
  for (const m of html.matchAll(token)) {
    const [, close, open, attrText, selfClose, text] = m;
    if (text !== undefined) at.kids.push(unescape(text));
    else if (close !== undefined) {
      if (at.tag !== close.toLowerCase()) throw new Error(`roles.parse: </${close}> closes <${at.tag}>`);
      at = at.parent!;
    } else if (open !== undefined) {
      const attrs: Record<string, string> = {};
      for (const a of (attrText ?? "").matchAll(/([^\s=>/]+)(?:="([^"]*)")?/g)) attrs[a[1]!] = unescape(a[2] ?? "");
      const el: El = { tag: open.toLowerCase(), attrs, kids: [], parent: at };
      at.kids.push(el);
      if (!selfClose && !VOID.has(el.tag)) at = el;
    }
  }
  if (at !== root) throw new Error(`roles.parse: <${at.tag}> never closed`);
  return root;
}

function* walk(el: El): Generator<El> {
  for (const k of el.kids) if (typeof k !== "string") { yield k; yield* walk(k); }
}

/** Hidden from assistive tech: the element or an ancestor has aria-hidden="true" or hidden. */
function hidden(el: El | null): boolean {
  for (let e = el; e; e = e.parent) if (e.attrs["aria-hidden"] === "true" || "hidden" in e.attrs) return true;
  return false;
}

/** The element's role: its role attribute, else the implicit one for the few tags the client uses. */
export function roleOf(el: El): string | null {
  if (el.attrs.role) return el.attrs.role.split(/\s+/)[0]!;
  const t = el.tag;
  if (t === "a") return "href" in el.attrs ? "link" : null;
  if (t === "img") return el.attrs.alt === "" ? "presentation" : "img";
  if (/^h[1-6]$/.test(t)) return "heading";
  if (t === "input") {
    const type = el.attrs.type ?? "text";
    return ({ checkbox: "checkbox", radio: "radio", range: "slider", button: "button", submit: "button", number: "spinbutton", hidden: null } as Record<string, string | null>)[type] ?? "textbox";
  }
  return ({ button: "button", select: "combobox", textarea: "textbox", ul: "list", ol: "list", li: "listitem", nav: "navigation", main: "main",
    dialog: "dialog", progress: "progressbar", table: "table", tr: "row", option: "option", form: "form", header: "banner", footer: "contentinfo" } as Record<string, string>)[t] ?? null;
}

const BLOCK = new Set(["address", "article", "aside", "blockquote", "br", "dd", "div", "dl", "dt", "fieldset", "figure", "footer", "form", "h1", "h2",
  "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "nav", "ol", "p", "pre", "section", "table", "td", "th", "tr", "ul"]);

/** All the text inside an element, as a screen reader would read it (hidden parts left out, blocks apart, spaces squeezed). */
export function textOf(el: El): string {
  const out: string[] = [];
  const go = (e: El) => {
    for (const k of e.kids) {
      if (typeof k === "string") out.push(k);
      else if (!hidden(k)) { const gap = BLOCK.has(k.tag) ? " " : ""; out.push(gap); go(k); out.push(gap); }
    }
  };
  go(el);
  return out.join("").replace(/\s+/g, " ").trim();
}

/** The accessible name: aria-label, then aria-labelledby, then alt (images), a <label for>, then the text inside, then title. */
export function nameOf(el: El, root: El = top(el)): string {
  if (el.attrs["aria-label"]) return el.attrs["aria-label"].trim();
  if (el.attrs["aria-labelledby"]) {
    const ids = el.attrs["aria-labelledby"].split(/\s+/);
    return ids.map((id) => { for (const e of walk(root)) if (e.attrs.id === id) return textOf(e); return ""; }).join(" ").trim();
  }
  if (el.tag === "img") return (el.attrs.alt ?? "").trim();
  if (el.attrs.id) for (const e of walk(root)) if (e.tag === "label" && e.attrs.for === el.attrs.id) return textOf(e);
  for (let e = el.parent; e; e = e.parent) if (e.tag === "label" && ["input", "select", "textarea"].includes(el.tag)) return textOf(e);
  const text = ["link", "button", "heading", "listitem", "option", "checkbox", "radio", "tab", "menuitem", "cell", "row"].includes(roleOf(el) ?? "") ? textOf(el) : "";
  return text || (el.attrs.title ?? "").trim();
}

function top(el: El): El {
  let e = el;
  while (e.parent) e = e.parent;
  return e;
}

/** What a player meets: one entry per element with this role, its name, and its attributes for the few facts that live there. */
export interface Found { role: string; name: string; attrs: Record<string, string>; el: El }

/** Every element with this role that assistive tech would see, optionally only those with this name (string = exact, RegExp = match). */
export function allByRole(html: string | El, role: string, name?: string | RegExp): Found[] {
  const root = typeof html === "string" ? parse(html) : html;
  const out: Found[] = [];
  for (const el of walk(root)) {
    if (roleOf(el) !== role || hidden(el)) continue;
    const n = nameOf(el, root);
    if (name === undefined || (typeof name === "string" ? n === name : name.test(n))) out.push({ role, name: n, attrs: el.attrs, el });
  }
  return out;
}

/** The single element with this role and name; throws (failing the test) when there are none or several. */
export function byRole(html: string | El, role: string, name?: string | RegExp): Found {
  const all = allByRole(html, role, name);
  if (all.length !== 1) {
    const seen = allByRole(html, role).map((f) => JSON.stringify(f.name)).join(", ") || "none";
    throw new Error(`byRole(${role}, ${String(name ?? "")}): ${all.length} found; with that role: ${seen}`);
  }
  return all[0]!;
}

/** Every element that shows words on hover (its title), hidden ones left out; optionally only those whose title matches (string = exact). */
export function allByTitle(html: string | El, title?: string | RegExp): El[] {
  const root = typeof html === "string" ? parse(html) : html;
  return [...walk(root)].filter((el) => {
    const t = el.attrs.title;
    if (t === undefined || hidden(el)) return false;
    return title === undefined || (typeof title === "string" ? t === title : title.test(t));
  });
}

/** The page's visible text, as a screen reader reads it. */
export function pageText(html: string | El): string {
  return textOf(typeof html === "string" ? parse(html) : html);
}

/** A description list's entries inside an element, term to definition (each <dt> with the <dd> after it, a wrapping <div> read through), as read aloud. */
export function definitionsOf(el: El): Record<string, string> {
  const out: Record<string, string> = {};
  for (const dl of [el, ...walk(el)].filter((e) => e.tag === "dl" && !hidden(e))) {
    // A <div> may wrap each term and its definitions (HTML allows it); read through it.
    const kids = dl.kids.flatMap((k) => (typeof k !== "string" && k.tag === "div" && !hidden(k) ? k.kids : [k]));
    const items = kids.filter((k): k is El => typeof k !== "string" && (k.tag === "dt" || k.tag === "dd"));
    items.forEach((k, i) => { if (k.tag === "dt" && items[i + 1]?.tag === "dd") out[textOf(k)] = textOf(items[i + 1]!); });
  }
  return out;
}

/** The nearest ancestor (or the element) that passes the test: the card around a button, say. */
export function closest(el: El, test: (e: El) => boolean): El | null {
  for (let e: El | null = el; e; e = e.parent) if (test(e)) return e;
  return null;
}

/** The accessible description: the text of the elements aria-describedby names, hidden or not (a screen reader reads them). */
export function descriptionOf(el: El, root: El = top(el)): string {
  const ids = (el.attrs["aria-describedby"] ?? "").split(/\s+/).filter(Boolean);
  return ids.map((id) => { for (const e of walk(root)) if (e.attrs.id === id) return shownText(e, true); return ""; }).join(" ").trim();
}

/**
 * What the eye sees: the text inside, aria-hidden marks included (a key's drawn digit), `hidden` parts left out. With
 * `evenHidden` (a description's own words), nothing is left out.
 */
export function shownText(el: El, evenHidden = false): string {
  const out: string[] = [];
  const go = (e: El) => {
    for (const k of e.kids) {
      if (typeof k === "string") out.push(k);
      else if (evenHidden || !("hidden" in k.attrs)) { const gap = BLOCK.has(k.tag) ? " " : ""; out.push(gap); go(k); out.push(gap); }
    }
  };
  go(el);
  return out.join("").replace(/\s+/g, " ").trim();
}
