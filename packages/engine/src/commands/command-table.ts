// The command table lives in shared/commandTable.ts, a module that imports nothing from the engine, so the browser client can
// use it (SYS-platform-beta/automation-engine-deep-imports). Engine code keeps importing it from here.
export * from "../shared/commandTable.js";
