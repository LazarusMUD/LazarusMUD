import { useEffect, useState, type ComponentType } from "react";

/**
 * A page in its own chunk, drawn the moment the chunk is in, with no Suspense boundary. React holds a boundary's content
 * back until 300 ms after its fallback showed: with the chunk in at about 35 ms the game page still opened at about 340 ms on
 * every load (SYS-platform-beta/game-page-suspense-hold), and the fixture page cost the mocked Playwright lane the same on
 * some 2,500 loads (SYS-platform-beta/test-restructure step 9). Nothing shows while the chunk loads, as the empty fallback
 * did; a chunk that fails to load throws from the render, as `lazy` did. A page already loaded draws in its first render.
 */
export function chunkRoute(load: () => Promise<ComponentType>): ComponentType {
  let loaded: ComponentType | null = null;
  let pending: Promise<ComponentType> | null = null;
  const fetchOnce = () => (pending ??= load().then((page) => (loaded = page)));
  return function ChunkRoute() {
    const [page, setPage] = useState<{ Page: ComponentType | null; error?: unknown }>({ Page: loaded });
    useEffect(() => {
      if (page.Page) return;
      let live = true;
      fetchOnce().then(
        (Page) => live && setPage({ Page }),
        (error: unknown) => {
          pending = null; // the next visit asks again
          if (live) setPage({ Page: null, error });
        },
      );
      return () => {
        live = false;
      };
    }, [page.Page]);
    if (page.error !== undefined) throw page.error;
    return page.Page ? <page.Page /> : null;
  };
}
