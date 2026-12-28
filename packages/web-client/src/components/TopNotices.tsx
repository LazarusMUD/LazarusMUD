import { useEffect, useRef } from "react";
import { UpdateBanner } from "../update/UpdateBanner.js";
import { MaintenanceStrip } from "./MaintenanceStrip.js";
import { SandboxStrip } from "../embedded/EmbeddedScreens.js";

/**
 * SYS-platform-beta/maintenance-notice-other-pages: the notices across the top of every page, in one fixed box (the "new
 * version" banner first, then the maintenance strip). Many screens are fixed to the window, so plain flow can't make room: the
 * box measures itself and publishes `--top-notices-h` (0px when empty) on <html>, and each page's top offset adds it
 * (layout.css, phone.css, screens.css). With no notice showing the variable is 0px and every page is as it was.
 */
export function TopNotices() {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const root = document.documentElement;
    const set = () => root.style.setProperty("--top-notices-h", `${el.offsetHeight}px`);
    set();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(set);
    ro?.observe(el);
    return () => { ro?.disconnect(); root.style.removeProperty("--top-notices-h"); };
  }, []);
  return (
    <div className="top-notices" ref={box}>
      <SandboxStrip />
      <UpdateBanner />
      <MaintenanceStrip />
    </div>
  );
}
