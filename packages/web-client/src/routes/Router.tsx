import { BrowserRouter, MemoryRouter, Routes, Route, Navigate, Outlet } from "react-router-dom";
import { EMBEDDED } from "../embedded/embedded.js";
import { EmbeddedEnded } from "../embedded/EmbeddedScreens.js";
import { LoginPage } from "../pages/LoginPage.js";
import "./gameStyles.js"; // the game page's sheets, eager and in order, ahead of the lazy page below
import { chunkRoute } from "./chunkRoute.js";
import { ProtectedRoute } from "./ProtectedRoute.js";
import { PrivacyPage } from "../pages/PrivacyPage.js";
import { AboutPage } from "../pages/AboutPage.js";
import { SkinProvider } from "../skins/SkinProvider.js";
import { AvatarsShownProvider } from "../avatar/shown.js";
import { InterfaceProvider } from "../interface/InterfaceProvider.js";
import { installFixtureSocket } from "../fixture/fixtureSocket.js";

/** The layout fixture for the parity tests (client-ui-spec §8.1); its own chunk, loaded only here. */
const FixtureRoute = chunkRoute(() => import("../fixture/FixturePage.js").then((m) => m.FixturePage));
/**
 * The game page (xterm, the interfaces, the book): its own chunk, so the sign-in page loads without it
 * (client-bundle-lazy-chunks), and no Suspense boundary, which held it back 300 ms on every load (routes/chunkRoute.tsx).
 */
const TerminalPage = chunkRoute(() => import("../pages/TerminalPage.js").then((m) => m.TerminalPage));

// The fixture has no server: its game socket is answered in the page, before anything asks (client-console-errors-uncounted).
if (location.pathname === "/fixture") installFixtureSocket();
export function AppRouter() {
  // web-client-embedded-play: the sandbox play page keeps its own address (core serves it under the editor's mount) and has
  // only the game page; a dead sign-in shows a Reload card where the sign-in form would be.
  if (EMBEDDED) {
    return (
      <MemoryRouter>
        <Routes>
          <Route element={<SkinProvider><InterfaceProvider><AvatarsShownProvider><Outlet /></AvatarsShownProvider></InterfaceProvider></SkinProvider>}>
            <Route path="/login" element={<EmbeddedEnded />} />
            <Route element={<ProtectedRoute />}>
              <Route path="/" element={<TerminalPage />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
  }
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/fixture" element={<FixtureRoute />} />
        {/* The fixture sets its skin from the query; everything else uses the account's. */}
        <Route element={<SkinProvider><InterfaceProvider><AvatarsShownProvider><Outlet /></AvatarsShownProvider></InterfaceProvider></SkinProvider>}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route element={<ProtectedRoute />}>
            <Route path="/" element={<TerminalPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
