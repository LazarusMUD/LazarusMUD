// Run: npx tsx scripts/help-review-page.ts <out.html> <doubts-json>. Republish to the Help Answers Review artifact.
// Builds the grouped FAQ review page from the live data (owner rule s650: tabs by group, doubts first).
import { writeFileSync } from "node:fs";
import { FAQ } from "../src/help/faq.ts";
import { CLASS_ADVICE } from "../src/help/classAdvice.ts";
import { splitCommands } from "../src/help/commandText.ts";

const doubts: Record<string, string> = JSON.parse(process.argv[3] ?? "{}");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const rich = (s: string) => splitCommands(s).map((p) => (p.cmd ? `<code class="cmd">${esc(p.text)}</code>` : esc(p.text))).join("");
const src = (ss: readonly any[]) => ss.map((s) => (s.kind === "game" ? `Game help: ${s.topic}` : s.kind === "manual" ? `Manual: ${s.id}` : `Code: ${s.file ?? s.id}`)).join(" · ");

const card = (f: any) => `<article class="card${doubts[f.id] ? " flag" : ""}" id="${f.id}">
<header><h3>${esc(f.q)}</h3><code class="id">${f.id}</code></header>
${doubts[f.id] ? `<p class="doubt"><b>Settled:</b> ${esc(doubts[f.id])}</p>` : ""}
${f.terminal ? `<p><span class="lbl">Type</span>${rich(f.terminal)}</p>` : ""}
${f.client ? `<p><span class="lbl app">In the app</span>${esc(f.client)}</p>` : ""}
<p class="src">${esc(src(f.sources))}</p></article>`;

const groups = new Map<string, any[]>();
for (const f of FAQ as any[]) groups.set(f.group, [...(groups.get(f.group) ?? []), f]);
const tabs: { key: string; label: string; n: number; body: string }[] = [];
const flagged = (FAQ as any[]).filter((f) => doubts[f.id]);
tabs.push({ key: "doubts", label: "Settled doubts", n: flagged.length, body: `<p class="intro">These six had a doubt in the first draft. Each says how it was settled. They also appear in their own group.</p>${flagged.map(card).join("")}` });
for (const [g, fs] of groups) tabs.push({ key: g.toLowerCase().replace(/[^a-z]+/g, "-"), label: g, n: fs.length, body: fs.map(card).join("") });
tabs.push({ key: "class", label: "Class advice", n: CLASS_ADVICE.length, body: `<p class="intro">Shows under each class's Help page.</p>` + (CLASS_ADVICE as any[]).map((a) => `<article class="card" id="class-${esc(a.className ?? a.id ?? "")}"><header><h3>${esc(a.className ?? a.id)}</h3></header><p>${rich(a.advice)}</p>${a.raceNotes ? `<p>${rich(a.raceNotes)}</p>` : ""}<p class="src"><i>This is general advice. You can spend your points differently to suit how you play.</i></p><p class="src">${esc(src(a.sources))}</p></article>`).join("") });

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Help Answers Review</title>
<style>
:root{--bg:#f6f4ef;--card:#fff;--fg:#1d1d1f;--mut:#5c5c63;--line:#d9d6cc;--acc:#7a3e00;--cmdbg:#efe7da;--cmdfg:#6b2f00;--flag:#9a5b00;--flagbg:#fff1d6;--tab:#ebe7dd}
@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--bg:#15161a;--card:#202228;--fg:#ececf0;--mut:#a0a0aa;--line:#34363e;--acc:#ffc266;--cmdbg:#2d2a22;--cmdfg:#ffd38a;--flag:#ffc266;--flagbg:#3a2c10;--tab:#26282f}}
:root[data-theme="dark"]{--bg:#15161a;--card:#202228;--fg:#ececf0;--mut:#a0a0aa;--line:#34363e;--acc:#ffc266;--cmdbg:#2d2a22;--cmdfg:#ffd38a;--flag:#ffc266;--flagbg:#3a2c10;--tab:#26282f}
*{box-sizing:border-box}body{background:var(--bg);color:var(--fg);font:16px/1.55 system-ui,sans-serif;margin:0}
.wrap{max-width:820px;margin:0 auto;padding:16px}
h1{margin:.2em 0 .2em;font-size:1.5rem}.lead{color:var(--mut);margin:0 0 12px}
nav{position:sticky;top:0;z-index:2;background:var(--bg);padding:8px 0;border-bottom:1px solid var(--line);display:flex;gap:6px;overflow-x:auto;scrollbar-width:thin}
nav button{flex:none;font:inherit;font-size:.9rem;border:1px solid var(--line);background:var(--tab);color:var(--fg);border-radius:999px;padding:6px 12px;cursor:pointer;white-space:nowrap}
nav button[aria-selected="true"]{background:var(--acc);color:var(--bg);border-color:var(--acc)}
nav .n{opacity:.7;margin-left:4px}
section[hidden]{display:none}
.intro{color:var(--mut);margin:12px 0}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin:12px 0}
.card.flag{border-left:4px solid var(--flag)}
.card header{display:flex;justify-content:space-between;gap:8px;align-items:baseline;flex-wrap:wrap}
h3{margin:0 0 6px;font-size:1.05rem}.id{color:var(--mut);font-size:.8rem}
.card p{margin:6px 0}
.lbl{display:inline-block;min-width:5.5em;font-size:.75rem;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--mut)}
code.cmd{font:.92em ui-monospace,Menlo,monospace;background:var(--cmdbg);color:var(--cmdfg);border:1px solid var(--line);border-radius:4px;padding:1px 6px;white-space:pre-wrap}
.doubt{background:var(--flagbg);color:var(--fg);border-radius:6px;padding:6px 10px}.doubt b{color:var(--flag)}
.src{color:var(--mut);font-size:.82rem}
</style></head><body><div class="wrap">
<h1>Help Answers Review</h1>
<p class="lead">${FAQ.length} FAQ answers in ${groups.size} groups, plus ${CLASS_ADVICE.length} class advice entries. Commands now show as <code class="cmd">attack skeleton</code>-style examples. Nothing shows in the game's Help until you approve it. Reply per group, e.g. "Combat: approve all" or "how-map: change X to Y".</p>
<nav role="tablist">${tabs.map((t, i) => `<button role="tab" aria-selected="${i === 0}" data-k="${t.key}">${esc(t.label)}<span class="n">${t.n}</span></button>`).join("")}</nav>
${tabs.map((t, i) => `<section role="tabpanel" data-k="${t.key}"${i ? " hidden" : ""}>${t.body}</section>`).join("")}
</div><script>
const bs=[...document.querySelectorAll('nav button')],ps=[...document.querySelectorAll('section')];
function show(k){bs.forEach(b=>b.setAttribute('aria-selected',b.dataset.k===k));ps.forEach(p=>p.hidden=p.dataset.k!==k);try{localStorage.setItem('tab',k)}catch(e){}window.scrollTo(0,0)}
bs.forEach(b=>b.onclick=()=>show(b.dataset.k));try{const k=localStorage.getItem('tab');if(k&&bs.some(b=>b.dataset.k===k))show(k)}catch(e){}
</script></body></html>`;
writeFileSync(process.argv[2]!, html);
console.log("tabs", tabs.map((t) => `${t.label}:${t.n}`).join(" "));
