import { useEffect, useState } from "react";
import { AuthProvider } from "./auth/AuthContext.js";
import { takeEmailLink, takeEmailLinkOnce } from "./auth/emailLinks.js";
import { EmailLinkPage } from "./pages/EmailLinkPage.js";
import { AppRouter } from "./routes/Router.js";
import { SkinProvider } from "./skins/SkinProvider.js";
import { TopNotices } from "./components/TopNotices.js";
import { installScrollMore } from "./layout/scrollMore.js";

export function App() {
  // A mail link (#verify=, #unsubscribe=, #reset=) shows its own screen first; the hash is already gone from the URL.
  const [link, setLink] = useState(takeEmailLinkOnce);
  // A link pasted into a tab that already has the client open only changes the hash: no reload, so listen for it too.
  // Every scroll area marks the edges that have more (layout/scrollMore.ts; page.css fades them), on every page.
  useEffect(() => installScrollMore(), []);
  useEffect(() => {
    const onHash = () => {
      const next = takeEmailLink();
      if (next) setLink(next);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return (
    <AuthProvider>
      {link ? <SkinProvider><EmailLinkPage link={link} onDone={() => setLink(null)} /></SkinProvider> : <AppRouter />}
      <TopNotices />
    </AuthProvider>
  );
}
