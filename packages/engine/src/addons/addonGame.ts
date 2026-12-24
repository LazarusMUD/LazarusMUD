/**
 * SYS-platform-beta/editor-runic-name-shown: `ctx.game` (addon-api 2.14.0), the sysop's game options an add-on may read, each
 * by its own name. The console host asks its own CLI (the same runner its pages use: the engine's channel when the game is up,
 * else the CLI against the player database), so a read needs no game server running and no one signed in. Read only: the
 * CLI verbs it sends change nothing.
 */
import type { AddonGame, AddonGossip } from "@lazarus/addon-api";
import type { CliResult } from "../platform/adminConsole.js";
import type { GossipPostResult } from "../admin/consoleChannelClient.js";

/** What `ctx.game.gossip` needs of the console's channel to the engine (admin/consoleChannelClient.ts). */
export interface GossipChannel {
  setGossipRelay(on: boolean): void;
  postGossip(who: string, text: string, from?: string): Promise<GossipPostResult>;
}

/**
 * addon-discord-gossip D2: `ctx.game.gossip` over the console channel. Listeners from every add-on share one relay: the
 * first turns it on in the engine, the last to leave turns it off. `deliver` is the channel's `onGossip` event. Without a
 * channel (a local console) nothing is heard and every post rejects.
 */
export class GossipHub {
  private readonly listeners = new Set<(who: string, text: string) => void>();

  constructor(private readonly channel: GossipChannel | undefined, private readonly log: (event: string, fields: Record<string, unknown>) => void = () => {}) {}

  /** A player's gossip from the engine, to every listener (one that throws is logged, never stops the others). */
  deliver(who: string, text: string): void {
    for (const f of [...this.listeners]) {
      try {
        f(who, text);
      } catch (err) {
        this.log("addon_gossip_listener_failed", { error: err instanceof Error ? err.message : String(err) });
      }
    }
  }

  readonly gossip: AddonGossip = {
    onGossip: (fn) => {
      const wrapped = (who: string, text: string) => fn(who, text);
      this.listeners.add(wrapped);
      if (this.listeners.size === 1) this.channel?.setGossipRelay(true);
      return () => {
        if (!this.listeners.delete(wrapped)) return;
        if (this.listeners.size === 0) this.channel?.setGossipRelay(false);
      };
    },
    post: async (name, text, from) => {
      if (!this.channel) throw new Error("this console cannot reach the game server's gossip");
      let r: GossipPostResult;
      try {
        r = await this.channel.postGossip(name, text, from);
      } catch {
        throw new Error("the game server is not reachable right now");
      }
      if (r.result === "refused") throw new Error(r.why);
      return r.result;
    },
  };
}

const why = (r: CliResult) => (r.stderr || r.stdout).trim().slice(0, 200) || `exit ${r.code}`;

/** `ctx.game` over the console's CLI (`runner.cli`, which adds `--json`). */
export function addonGame(cli: (args: string[]) => Promise<CliResult>, gossip: AddonGossip = new GossipHub(undefined).gossip): AddonGame {
  return {
    gossip,
    async currencyName() {
      const r = await cli(["currency-name"]);
      if (r.code !== 0) throw new Error(`the game's settings could not be read: ${why(r)}`);
      let name: unknown;
      try {
        name = (JSON.parse(r.stdout.trim().split("\n").at(-1) ?? "") as { name?: unknown }).name;
      } catch {
        name = undefined;
      }
      if (typeof name !== "string" || name === "") throw new Error("the game's settings answered with no currency name");
      return name;
    },
  };
}

/** A console with no game to ask (tests, a host started without one): every read rejects. */
export const NO_GAME: AddonGame = {
  currencyName: () => Promise.reject(new Error("this console has no game server to read the settings of")),
  gossip: new GossipHub(undefined).gossip,
};
