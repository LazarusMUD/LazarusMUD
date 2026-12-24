/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Overrides the game WebSocket URL (src/config.ts). */
  readonly VITE_WS_URL?: string;
  /** Build identifier shown to the engine in bug reports. */
  readonly VITE_BUILD_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
