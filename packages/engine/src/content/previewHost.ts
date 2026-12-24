import { Worker } from "node:worker_threads";
import { FROM_SOURCE } from "../platform/workerBundles.js";
import { trackWorker } from "../platform/threadStats.js";
import type { PreviewAsk, PreviewAskBody, PreviewReply, RealBuildResult } from "./previewWorker.js";
import type { RealBuildAsk } from "./realBuild.js";
import type { PreviewKind, PreviewResult, ScriptTryAsk, ScriptTryResult } from "./preview.js";

/**
 * The console's side of the printed-preview worker (content/previewWorker.ts; SYS-platform-beta/editor-preview-printed). One
 * worker, started on the first ask and idle (unref'd) between asks; asks are answered in order. A worker that dies fails what
 * it held and the next ask starts a fresh one. A build that takes longer than `timeoutMs` is answered with a refusal and the
 * worker is replaced (a big world's first build is seconds, never minutes).
 */
export class PrintedPreviews {
  private worker: Worker | null = null;
  private seq = 0;
  private readonly waiting = new Map<number, { resolve: (r: never) => void; timer: NodeJS.Timeout }>();

  constructor(private readonly timeoutMs = 60_000) {}

  ask(contentDb: string, draftId: number | null, kind: PreviewKind, id: string): Promise<PreviewResult> {
    return this.post({ contentDb, draftId, kind, id });
  }

  /** A quest script's test run (editor-quests S4; content/preview.ts ScriptTryAsk). */
  tryScript(contentDb: string, draftId: number | null, ask: ScriptTryAsk): Promise<ScriptTryResult> {
    return this.post({ contentDb, draftId, kind: "try", ask });
  }

  /** A real build for a class over the world (content/realBuild.ts; editor-sandbox-real-build-gear). */
  realBuild(contentDb: string, draftId: number | null, ask: RealBuildAsk): Promise<RealBuildResult> {
    return this.post({ contentDb, draftId, kind: "build", ask });
  }

  private post<R extends PreviewResult | ScriptTryResult | RealBuildResult>(body: PreviewAskBody): Promise<R> {
    const w = this.worker ?? this.start();
    const seq = ++this.seq;
    return new Promise<R>((resolve) => {
      const timer = setTimeout(() => {
        this.fail("The preview took too long to build.");
      }, this.timeoutMs);
      timer.unref();
      this.waiting.set(seq, { resolve: resolve as (r: never) => void, timer });
      w.ref();
      w.postMessage({ seq, ...body } as PreviewAsk);
    });
  }

  close(): Promise<void> {
    const w = this.worker;
    this.fail("The editor closed.");
    return w ? w.terminate().then(() => undefined) : Promise.resolve();
  }

  private start(): Worker {
    const worker = new Worker(new URL(FROM_SOURCE ? "./previewWorker.ts" : "./previewWorker.js", import.meta.url), {
      name: "preview",
      execArgv: FROM_SOURCE ? ["--import", "tsx"] : [],
    });
    trackWorker("preview", worker);
    worker.unref();
    worker.on("message", (r: PreviewReply) => {
      const w = this.waiting.get(r.seq);
      if (!w) return;
      this.waiting.delete(r.seq);
      clearTimeout(w.timer);
      if (this.waiting.size === 0) worker.unref();
      const { seq: _seq, ...result } = r;
      w.resolve(result as never);
    });
    worker.on("error", (e) => this.fail(`The preview stopped: ${e instanceof Error ? e.message : String(e)}`, worker));
    worker.on("exit", () => this.fail("The preview stopped.", worker));
    this.worker = worker;
    return worker;
  }

  /** Answer everything waiting with `message` and drop the worker (`only`: if it is still this one). */
  private fail(message: string, only?: Worker): void {
    if (only && this.worker !== only) return;
    const w = this.worker;
    this.worker = null;
    for (const [, x] of this.waiting) {
      clearTimeout(x.timer);
      x.resolve({ ok: false, message } as never);
    }
    this.waiting.clear();
    if (w && !only) void w.terminate();
  }
}

export type { PreviewKind };
/** The kinds the engine prints (preview.ts render; `@lazarus/addon-api` PREVIEW_KINDS). Here, not in preview.ts: that one
 * imports the game server, and the content service (which re-exports this) must not. */
export const PREVIEW_KINDS: readonly PreviewKind[] = ["rooms", "items", "monsters"];
