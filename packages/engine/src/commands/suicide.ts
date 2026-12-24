import type { CommandHandler } from "./dispatch.js";

export const suicideCommand: CommandHandler = {
  name: "suicide",
  priority: 10,
  execute() {
    // Handled entirely in server.ts handleCommand (interactive password prompt)
  },
};
