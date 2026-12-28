/**
 * The class stat plan at runtime (SYS-platform-beta/editor-sandbox-real-build-gear): how a real build spends its character
 * points, for a sandbox test character the editor sets up (content/realBuild.ts). The rule lives in shared/statPlan.ts, which
 * the runner and the bots import too (automation nav/stats.ts, SYS-platform-beta/automation-stat-plan-from-engine): one copy.
 */
export { PLAN_STAT_KEYS, planStatSpend, type PlanCarry, type PlanEditor } from "../shared/statPlan.js";
