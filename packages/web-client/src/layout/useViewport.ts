import { useEffect, useState } from "react";
import { keyboardTookHeight, layoutSize, mapOnScreen, onLayoutSize, touchTextFocus } from "./layoutSize.js";
import { isPhoneViewport, keyboardOpen, keyboardShowsAsGap } from "./phone.js";

export interface Viewport {
  /** The layout size (layoutSize.ts): the window without the on-screen keyboard. Every layout choice reads these two. */
  width: number;
  height: number;
  /** The visible area (§7.4.1 item 3): it shrinks and moves when the iOS keyboard opens. */
  visibleHeight: number;
  visibleTop: number;
  keyboard: boolean;
  /** The large map is open over the page (phone.ts `keyboardClearsPage`). Read with the rest, so current whenever the keyboard changes. */
  mapOpen: boolean;
  /**
   * The on-screen keyboard has taken height from the window itself. Unlike `keyboard` it stays true while the keyboard slides away
   * after the field lost focus, and is false for a focused field with no keyboard on screen (a real one is attached).
   */
  shortened: boolean;
  phone: boolean;
}

/** This page has seen the keyboard as a viewport gap (phone.ts `keyboardShowsAsGap`); kept for the page's life. */
let gapShowsKeyboard = false;

function read(): Viewport {
  const vv = window.visualViewport;
  const { width, height } = layoutSize();
  const windowHeight = window.innerHeight;
  const visibleHeight = vv ? vv.height : windowHeight;
  const touchFocus = touchTextFocus();
  if (keyboardShowsAsGap(windowHeight, visibleHeight, touchFocus)) gapShowsKeyboard = true;
  return {
    width,
    height,
    visibleHeight,
    visibleTop: vv ? vv.offsetTop : 0,
    keyboard: keyboardOpen(windowHeight, visibleHeight, touchFocus, gapShowsKeyboard),
    mapOpen: mapOnScreen(),
    shortened: keyboardTookHeight(),
    phone: isPhoneViewport(width, height),
  };
}

/** The window and its visible area, kept current through resizes, rotation and the keyboard. */
export function useViewport(): Viewport {
  const [v, setV] = useState(() => read());
  useEffect(() => {
    let frame = 0;
    const on = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setV(read()));
    };
    const vv = window.visualViewport;
    const stop = onLayoutSize(on); // the window's resizes, focus moves, and the keyboard's close
    vv?.addEventListener("scroll", on);
    return () => {
      cancelAnimationFrame(frame);
      stop();
      vv?.removeEventListener("scroll", on);
    };
  }, []);
  return v;
}

/** Whether the phone layout applies (for behaviour outside the layout, e.g. focus). */
export function usePhoneLayout(): boolean {
  return useViewport().phone;
}
