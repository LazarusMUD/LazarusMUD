// SYS-platform-beta/client-bundle-lazy-chunks: the game page's code is its own chunk (Router.tsx), but its style sheets stay in the
// first load, in this order, so the cascade is the one the eager build had: tokens and skins first, then the base sheets, vellum.css before
// settingsWindow.css and chat.css. A sheet added under the game page must be listed here too, in its import order, or it loads
// only with the game chunk and lands after every sheet below (gameStyles.test.ts checks the list against the page's imports).
import "../skins/index.js"; // tokens and the three skins first: the game page reached them before its own sheets
import "../skins/vellum/lobby.css"; // the Lazarus lobby (LobbyScreen), every rule under [data-skin="vellum"]
import "../skins/vellum/dialogs.css"; // the book's dialogs and stat editor, every rule under [data-skin="vellum"]
import "@xterm/xterm/css/xterm.css";
import "../interface/verbRing.css";
import "../interface/heldScrollback.css";
import "../interface/findBar.css";
import "../chat/lineCounter.css";
import "../interface/helpTarget.css";
import "../interface/actionBars.css";
import "../interface/buffStrip.css";
import "../interface/itemCard.css";
import "../interface/partyVerbs.css";
import "../interface/bankScreen.css";
import "../interface/packNumbers.css";
import "../interface/packScreen.css";
import "../interface/vellum/art/art.css";
import "../interface/barSets.css";
import "../interface/statSheet.css";
import "../interface/spellBook.css";
import "../interface/screen.css";
import "../layout/phone.css";
import "../layout/layout.css";
import "../interface/doorsStrip.css";
import "../skins/vellum/vellum.css";
import "../interface/settingsWindow.css";
import "../chat/chat.css";
