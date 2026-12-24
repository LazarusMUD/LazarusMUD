import readline from "node:readline";

/**
 * Hand-rolled newline-delimited JSON-RPC MCP server (initialize / tools/list / tools/call / ping), shared by the oracle
 * daemon's front end (`harness/oracle-daemon/mcp.ts`), the engine rig's (`harness/engine-rig/mcp.ts`) and the editor's API
 * command until s766 (the editor now carries its own copy, admin/editorMcpStdio.ts, editor-addon-move M3 part 3b).
 * The surface is small, and it keeps the engine package free of an MCP dependency.
 */

const PROTOCOL = "2025-06-18";

export interface ToolSpec {
  description: string;
  params: Record<string, unknown>;
  required?: string[];
}

export function serveMcp(opts: {
  name: string;
  prefix: string;
  instructions: string;
  methods: Record<string, ToolSpec>;
  call: (method: string, args: Record<string, unknown>) => Promise<string>;
  /** Run calls one at a time in arrival order (the engine rig's single-threaded state); default: concurrent (the oracle daemon). */
  serial?: boolean;
  /** The JSON-RPC channel (default stdout); a host whose own code logs to stdout passes the real write and reroutes stdout. */
  write?: (line: string) => void;
  /** The JSON-RPC input (default stdin; tests pass a stream). */
  input?: NodeJS.ReadableStream;
  /** The server's own version, as `initialize` reports it. */
  version?: string;
}): void {
  const write = opts.write ?? ((line: string) => void process.stdout.write(line));
  const reply = (id: unknown, result: unknown): void => {
    write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
  };
  const fail = (id: unknown, code: number, message: string): void => {
    write(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }) + "\n");
  };
  const tools = Object.entries(opts.methods).map(([name, m]) => ({
    name: `${opts.prefix}${name}`,
    description: m.description,
    inputSchema: { type: "object", properties: m.params, required: m.required ?? [] },
  }));

  const handle = async (msg: { id?: unknown; method: string; params?: Record<string, unknown> }): Promise<void> => {
    const { id, method, params } = msg;
    if (id === undefined) return; // notifications (initialized, cancelled) need no answer
    switch (method) {
      case "initialize":
        return reply(id, {
          protocolVersion: (params?.protocolVersion as string) ?? PROTOCOL,
          capabilities: { tools: {} },
          serverInfo: { name: opts.name, version: opts.version ?? "0.1.0" },
          instructions: opts.instructions,
        });
      case "ping":
        return reply(id, {});
      case "tools/list":
        return reply(id, { tools });
      case "tools/call": {
        const name = String(params?.name ?? "");
        const method = name.slice(opts.prefix.length);
        if (!name.startsWith(opts.prefix) || !opts.methods[method]) return fail(id, -32602, `unknown tool ${name}`);
        try {
          const text = await opts.call(method, (params?.arguments as Record<string, unknown>) ?? {});
          return reply(id, { content: [{ type: "text", text }] });
        } catch (e) {
          return reply(id, { content: [{ type: "text", text: `error: ${(e as Error).message}` }], isError: true });
        }
      }
      default:
        return fail(id, -32601, `method not found: ${method}`);
    }
  };

  let chain = Promise.resolve();
  readline.createInterface({ input: opts.input ?? process.stdin }).on("line", (line) => {
    if (!line.trim()) return;
    let msg: { id?: unknown; method: string; params?: Record<string, unknown> };
    try {
      msg = JSON.parse(line);
    } catch {
      return fail(null, -32700, "parse error");
    }
    if (opts.serial) chain = chain.then(() => handle(msg));
    else void handle(msg);
  });
}
