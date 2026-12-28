import type { CommandHandler } from "./dispatch.js";

export const quitCommand: CommandHandler = {
  name: "quit",
  priority: 10,
  execute() {},
};
