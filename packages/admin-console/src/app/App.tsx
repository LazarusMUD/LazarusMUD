import { Suspense, useEffect } from "react";
import { AskHost, Toasts } from "../kit";
import { pageFor } from "./pages";
import { useRoute } from "./router";
import { PageBoundary } from "./ErrorBoundary";
import { Layout } from "./Shell";
import { useZone } from "../lib/store";

export function App() {
  const route = useRoute();
  const { page, sub } = pageFor(route);
  const Body = page.component;
  // SYS-platform-beta/console-time-zone: a new zone re-renders the page in place (never a remount, so a half-filled form
  // keeps what was typed). Every time is written at render from lib/zone.ts; a page that keeps words with a time in its
  // own state reads useZone() and writes them again.
  useZone();
  useEffect(() => {
    document.title = `${page.title} · LazarusMUD console`;
    document.querySelector(".shell")?.scrollTo?.(0, 0);
    window.scrollTo?.(0, 0);
  }, [page]);
  return (
    <>
      <Layout current={page}>
        <PageBoundary key={page.path}><Suspense fallback={null}><Body sub={sub} /></Suspense></PageBoundary>
      </Layout>
      <Toasts />
      <AskHost />
    </>
  );
}
