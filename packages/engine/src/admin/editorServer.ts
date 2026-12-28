/**
 * SYS-platform-beta/editor-local-app: `lazarusmud editor --get` and `--send` in the terminal (admin/lazarusmud.ts): what is
 * asked, what is printed, and what Ctrl-C leaves. The work itself is getWorldFolder and sendWorldDraft (admin/editorLocal.ts).
 *
 * Results go to stdout, questions and progress to stderr. A question is asked only when somebody can answer it in a terminal;
 * a script gets a refusal that says what to give instead.
 */
import { createInterface, type Interface } from "node:readline";
import { Writable } from "node:stream";
import { EDITOR_PAGE } from "../platform/builderDoor.js";
import { copiedFrom, EditorLocalError, getWorldFolder, KeyRefused, openDraftsIn, sendWorldDraft, serverOrigin } from "./editorLocal.js";
import { forgetKey, keepKey, KEY_ENV, keptKey, keyInLines, readKeyFile } from "./editorServerKeys.js";

type Env = Record<string, string | undefined>;

export interface ServerCommand {
  env: Env;
  /** How the builder types this command, e.g. `node /opt/lazarusmud/deploy/lazarusmud.mjs`. */
  command: string;
  keyFile?: string;
  now: () => Date;
}

// cap: abuse keys asked for in one run before it gives up
const KEY_TRIES = 3;
// cap: screen records named one by one after a send; the draft itself shows them all
const CONFLICTS_SHOWN = 20;

const say = (text: string) => void process.stderr.write(`${text}\n`);
const canAsk = () => Boolean(process.stdin.isTTY && process.stderr.isTTY);

/** `arg` as it can be typed in this computer's shell, with nothing in it run: on Windows cmd or PowerShell, where a name needs it. */
export function shellWord(arg: string, platform: string = process.platform): string {
  if (platform === "win32") {
    if (/^[\w+=:./\\-]+$/.test(arg)) return arg;
    // PowerShell reads $ and ` inside double quotes, and takes curly quotes for straight ones; cmd knows double quotes only.
    return /[$`"\u201c-\u201e]/.test(arg) ? `'${arg.replace(/['\u2018-\u201b]/g, "$&$&")}'` : `"${arg}"`;
  }
  return /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
}

/** What Ctrl-C says now. The folder work is done in one go between signals, so stopping never leaves half of it. */
let stopped = "Stopped.";
let asking: Interface | undefined;
function stop(code: number): never {
  asking?.close(); // gives the terminal its echo back
  say(`\n${stopped}`);
  process.exit(code);
}
const SIGNALS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 } as const;

/** Runs `work`, with Ctrl-C (and the terminal closing) ending it cleanly. */
async function stoppable<T>(says: string, work: () => Promise<T>): Promise<T> {
  stopped = says;
  const on = Object.entries(SIGNALS).map(([name, code]) => [name, () => stop(code)] as const);
  for (const [name, f] of on) process.on(name, f);
  try {
    return await work();
  } finally {
    for (const [name, f] of on) process.off(name, f);
  }
}

/** Asks in the terminal. `hidden`: nothing typed shows, not even its length. */
function ask(question: string, hidden = false): Promise<string> {
  return new Promise((resolve) => {
    const nowhere = new Writable({ write: (_chunk, _enc, done) => done() });
    const rl = asking = createInterface({ input: process.stdin, output: hidden ? nowhere : process.stderr, terminal: true, historySize: 0 });
    let answered = false;
    rl.on("SIGINT", () => stop(SIGNALS.SIGINT));
    rl.on("close", () => {
      asking = undefined;
      if (!answered) stop(SIGNALS.SIGINT); // Ctrl-D
    });
    const take = (line: string) => {
      answered = true;
      rl.close();
      if (hidden) process.stderr.write("\n");
      resolve(line.trim());
    };
    if (hidden) {
      process.stderr.write(question); // the echo is off by now
      rl.once("line", take);
    } else rl.question(question, take);
  });
}

/**
 * Runs `work` with a key for `address`: the key file's, else the environment's, else the kept one, else one asked for. A
 * refused kept or typed key is asked for again; a typed one is kept once the server takes it.
 */
async function withKey<T>(o: ServerCommand, address: string, about: string, work: (key: () => Promise<string>, onKey: (key: string) => void) => Promise<T>): Promise<T> {
  let from = "";
  let useKept = true;
  let asked = 0;
  const line = `${address} <key>`;
  const find = async (): Promise<string> => {
    if (o.keyFile !== undefined) {
      from = `the key file ${o.keyFile}`;
      const key = keyInLines(readKeyFile(o.keyFile), address, from);
      if (!key) throw new EditorLocalError(`The key file ${o.keyFile} has no key for ${address}. Add this line to it: ${line}`);
      return key;
    }
    from = KEY_ENV;
    const given = keyInLines(o.env[KEY_ENV] ?? "", address, KEY_ENV);
    if (given) return given;
    from = "kept";
    const kept = useKept ? keptKey(o.env, address) : undefined;
    if (kept) return kept;
    if (!canAsk()) {
      throw new EditorLocalError(`This needs an API key for ${address}, and there is no terminal to ask for it in.\n`
        + `Write this line in a file, and give the file with --key-file <file>:\n\n  ${line}\n\nOr put the same line in the environment variable ${KEY_ENV}.`);
    }
    from = "typed";
    if (!asked++) say(about);
    return ask(`API key for ${address}: `, true);
  };
  const onKey = (key: string) => {
    if (from !== "typed") return;
    try {
      keepKey(o.env, address, key);
      say(`The key is kept on this computer, so you are not asked again. To forget it:\n\n  ${o.command} editor --forget-key ${shellWord(address)}\n`);
    } catch {
      say("The key could not be kept on this computer, so you are asked for it next time.\n");
    }
  };
  for (;;) {
    try {
      return await work(find, onKey);
    } catch (e) {
      if (!(e instanceof KeyRefused)) throw e;
      if (from !== "typed" && from !== "kept") throw new EditorLocalError(`${e.message}\nThe key came from ${from}.`);
      if (!canAsk()) throw new EditorLocalError(`${e.message}\nThe key was the one kept on this computer. Run this in a terminal to give another.`);
      if (asked >= KEY_TRIES) throw e;
      say(`${e.message}\n`);
      useKept = false;
    }
  }
}

export async function getCommand(o: ServerCommand & { address: string; folder: string }): Promise<void> {
  const address = serverOrigin(o.address);
  const about = `Copying a world needs an API key. The people who run ${address} can make you one, on the editor's Builders page.\n`
    + "Paste the key and press Enter. It does not show on the screen, and it is sent to that address only.\n";
  const line = process.stderr.isTTY ? (text: string) => process.stderr.write(`\r${text}`) : () => undefined;
  let pages = 0;
  const { dir, name, from } = await stoppable("Stopped. Nothing was copied.", () => withKey(o, address, about, (key, onKey) => getWorldFolder({
    folder: o.folder, address, key, now: o.now(),
    onKey: (k) => {
      onKey(k);
      say(`Copying the world from ${address}. This can take a few minutes.`);
    },
    onPage: (n) => line(`  Parts so far: ${pages = n}   `),
  })).finally(() => pages && line("\n\n")));
  console.log([
    `The world “${name}” is copied into ${dir}.`, "",
    "It is your own copy: what you change in it stays on this computer until you send it.", "",
    "To open it in the editor:", "", `  ${o.command} editor ${shellWord(dir)}`, "",
    `To send your changes to ${from.address} as a draft:`, "", `  ${o.command} editor --send ${shellWord(dir)}`,
  ].join("\n"));
}

/** The open draft to send, asked for when the folder has any and none was picked. Undefined = only what is published there. */
async function pickDraft(o: { folder: string; draft?: string; now: () => Date }): Promise<number | undefined> {
  const want = o.draft?.trim().toLowerCase();
  if (want === "none") return undefined;
  if (want !== undefined) {
    if (!/^[1-9]\d{0,14}$/.test(want)) throw new EditorLocalError("--draft takes a draft's number, or none.");
    return Number(want);
  }
  const drafts = openDraftsIn(o.folder, o.now());
  if (!drafts.length) return undefined;
  const list = ["This folder has drafts that are not published yet:", "", ...drafts.map((d) => `  ${d.id}  “${d.name}”, ${count(d.changes, "change")}`), ""].join("\n");
  if (!canAsk()) throw new EditorLocalError(`${list}\nSay which one goes too with --draft <number>, or --draft none to send only what is published in this folder.`);
  say(`${list}\nEverything you published in this folder is sent. ${drafts.length === 1 ? "This draft" : "One of these drafts"} can go with it.`);
  for (;;) {
    const answer = await ask("Type a draft's number, or press Enter for none: ");
    if (!answer) return undefined;
    const d = drafts.find((x) => String(x.id) === answer);
    if (d) return d.id;
    say("That is not one of the numbers above.");
  }
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export async function sendCommand(o: ServerCommand & { folder: string; draft?: string; name?: string }): Promise<void> {
  const { address } = copiedFrom(o.folder);
  const about = `Sending needs an API key with the Builder role. The people who run the server can make you one, on the editor's Builders page.\n`
    + `The key goes to ${address}, the address this folder says its world came from. If somebody else gave you the folder, check that address first.\n`
    + "Paste the key and press Enter. It does not show on the screen.\n";
  const unsent = "Stopped. Nothing was sent.";
  const sent = await stoppable(unsent, async () => {
    const draftId = await pickDraft(o);
    return withKey(o, address, about, (key, onKey) => sendWorldDraft({
      folder: o.folder, now: o.now(), onKey,
      key: (to) => {
        if (to !== address) throw new EditorLocalError("The folder changed while this ran: it names another server now. Nothing was sent.");
        stopped = unsent; // again, when the server refused the changes with the key before
        return key();
      },
      ...(draftId === undefined ? {} : { draftId }), ...(o.name === undefined ? {} : { name: o.name }),
      onSend: (unsure) => {
        stopped = `Stopped while the changes were on their way to ${address}. ${unsure}`;
        say(`Sending the changes to ${address}…`);
      },
    }));
  });
  const { conflicts } = sent.since;
  console.log([
    `Sent as draft ${sent.draft.id}, “${sent.draft.name}”: ${count(sent.records, "changed record")}${sent.deletes ? `, ${sent.deletes} of them deleted` : ""}.`, "",
    ...(conflicts.length ? [
      `${count(conflicts.length, "record")} changed on both sides, here and on the server. Settle ${conflicts.length === 1 ? "it" : "them"} in that draft:`, "",
      ...conflicts.slice(0, CONFLICTS_SHOWN).map((c) => `  ${c.kind} ${c.id}`),
      ...(conflicts.length > CONFLICTS_SHOWN ? [`  and ${conflicts.length - CONFLICTS_SHOWN} more`] : []), "",
    ] : []),
    "Nothing is published: the draft waits there to be reviewed and published. Open it in the editor:", "", `  ${address}${EDITOR_PAGE}`, "",
    "If you send this folder again, that makes a second draft with everything in it. Discard the older one there.",
  ].join("\n"));
}

export function forgetCommand(o: ServerCommand & { address: string }): void {
  const address = serverOrigin(o.address);
  console.log(forgetKey(o.env, address)
    ? `The key for ${address} is forgotten on this computer. It still works until it is revoked on that server's Builders page.`
    : `No key for ${address} is kept on this computer.`);
}
