import type { CommandHandler } from "./dispatch.js";

/**
 * GLOBAL (code 0x82, GLO..GLOBAL): `cmd_global`, the bridge to the kernel's global commands. With two or more
 * words it copies word 2 over word 1 inside INPUT (world/margv.ts `global()`), then offers the line to the host's registered
 * global handlers. The oracle's host registers none (MBBSEmu keeps `globalcmd` registrations in its own handler list, so the
 * module's table stays empty: no-finding: no DLL-side handler exists to reproduce), so it returns 0 and the rewritten line runs
 * on to the exits, actions and speech. Live session 58 (fixtures/session58/speech-global.json): `global hi` says "hi bal hi",
 * `global who is on` says "who is on  is on", `glo page hclrtmp hey` says "page hclrtmp hey hey", bare `global` says "global".
 */
export const globalCommand: CommandHandler = {
  name: "global",
  priority: 10,
  execute(ctx) {
    const margv = ctx.world.margv;
    return margv.global() ? { fallthrough: true, reparsed: margv.words() } : { fallthrough: true };
  },
};
