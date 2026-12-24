import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { fetchSignupInfo, type PrivacyInfo } from "../hooks/accountApi.js";

/** About how long `keep` copies taken every `interval` minutes reach back. */
export function backupSpan(keep: number, interval: number): string {
  const hours = (keep * interval) / 60;
  if (hours >= 48) return `about ${Math.round(hours / 24)} days`;
  return `about ${Math.round(hours * 10) / 10} hours`;
}

/**
 * s334 (SYS-platform-beta/backup-schedule-console): the daily and weekly tiers, if the sysop turned them on, and the longest
 * any backup is kept. Empty when both are off.
 */
export function backupTiers(daily: number, weekly: number): string {
  if (!daily && !weekly) return "";
  const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
  const weeks = (n: number) => `${n} ${n === 1 ? "week" : "weeks"}`;
  const parts = [daily ? `one a day for ${days(daily)}` : "", weekly ? `one a week for ${weeks(weekly)}` : ""].filter(Boolean);
  return ` It also keeps ${parts.join(" and ")}. So a backup can be up to about ${weekly * 7 > daily ? weeks(weekly) : days(daily)} old.`;
}

/**
 * The privacy notice (SYS-platform-beta/privacy-story): what this server keeps and who handles it, stated from the server's
 * own settings (`signupInfo.privacy`). Plain words, not legal text. Readable before sign-in.
 */
export function PrivacyPage() {
  const [info, setInfo] = useState<PrivacyInfo | null | "missing">(null);
  const [emailRequired, setEmailRequired] = useState(false);
  useEffect(() => {
    let live = true;
    void fetchSignupInfo().then((v) => {
      if (!live) return;
      setInfo(v?.privacy ?? "missing");
      setEmailRequired(v?.emailRequired === true);
    });
    return () => {
      live = false;
    };
  }, []);

  return (
    <div className="auth-page info-page">
      <article className="auth-card info-card">
        <h1>Privacy Notice</h1>
        {info === null && <p role="status">Loading.</p>}
        {info === "missing" && <p>The server did not answer. This notice cannot be shown right now. Try again in a moment.</p>}
        {info && info !== "missing" && <Notice p={info} emailRequired={emailRequired} />}
        <p className="auth-footnote"><Link to="/login">Back to Sign In</Link></p>
      </article>
    </div>
  );
}

export function Notice({ p, emailRequired }: { p: PrivacyInfo; emailRequired: boolean }) {
  const years = p.idleEraseYears;
  return (
    <>
      {/* SYS-platform-beta/privacy-wording-wider-circle: the sysop's test-server note comes first; it can only promise less kept. */}
      {p.testNote && (
        <>
          <h2>Test Server</h2>
          <p>{p.testNote}</p>
        </>
      )}
      <h2>Who Runs This Server</h2>
      <p>
        {p.operator ? <>{p.operator}.</> : null}{" "}
        {p.contact ? <>Contact: {p.contact}.</> : null}
        {!p.operator && !p.contact && "The sysop has not filled this in yet. Ask the person who invited you."}
      </p>

      <h2>What We Keep</h2>
      <ul>
        <li>Your account name.</li>
        <li>Your password, stored only as a one-way hash.</li>
        {p.emailPack && (
          <li>
            {emailRequired ? "Your email address." : "Your email address, if you give one."} The server uses it to mail you a 6-digit
            code that confirms the address, to reset your password, and to send mail about your account. It sends server notices only if you ask for them.
          </li>
        )}
        {p.emailPack && (
          <li>
            An unfinished sign-up. When you sign up with an email address, the server keeps your account name, address, password hash
            and IP address until you enter the code. If you don&apos;t, it deletes them after 1 hour. A new address you have not
            confirmed yet waits the same way. A backup made in that hour can hold a copy.
          </li>
        )}
        <li>Your characters and their game state, your bank, and the settings you save.</li>
        <li>The players you ignore, and a mute the sysop puts on your chat, with its reason and end.</li>
        <li>
          Sign-in history. This is the IP address and device name of each sign-in, kept for 7 days. A device name is the browser and system, such as Safari on iOS. The server never keeps the full browser details. The sysop sees only the end of each address, such as *.*.100.103. The server also keeps IP bans while they stand.
        </li>
        <li>
          Requests to the sysop and bug reports. A bug report includes a snapshot of the game around you. The snapshot includes what
          other players said that you could see. The server removes the other players&apos; words and names from it after 30 days.
        </li>
        {/* SYS-platform-beta/privacy-notice-stores (s537): engine + edge logs carry IPs (net/server.ts, edge/src/edge.ts log events);
            Caddy and cloudflared keep none (checked on the beta host); every service's log is capped in deploy/compose.yaml.
            SYS-platform-beta/log-ip-retention-window (s711, owner pick A): stdout/stderr mask `ip` (protocol/src/log.ts
            maskedForStdout); only LOG_DIR/engine.log keeps it whole, aged out under 14 days (enableFileLog). Less kept: no version bump. */}
        <li>
          Server logs. The game server and the connection server in front of it each keep a log. They hold IP addresses from
          sign-ups, sign-ins, refused or limited connections, and dropped links. Only one file on the game server keeps whole
          addresses, and for 14 days at most. Every other log keeps only the end of each address. Each log rotates by size, to about 50 MB. The web server and the tunnel keep small logs with no visitor
          addresses.
        </li>
        <li>Session tokens last 12 hours. The server stores only hashes of them, each with its device name.</li>
        {/* SYS-platform-beta/account-stay-signed-in: engine platform/deviceLogin.ts (KEEP_IDLE_MS, KEEP_CAP_MS, the two cookies) */}
        <li>
          Keep me signed in on this device. If you tick it, your browser keeps a sign-in cookie for this game only. It lasts 30
          days after you last play, and never more than 90 days. A second cookie only says that the first one exists. The server
          stores only a hash of the sign-in cookie, with its device name. Sign out removes both.
        </li>
        {/* SYS-platform-beta/client-privacy-play-counts-line (owner pick 4a, s796): the builders' daily play counts
            (engine platform/playCounts.ts, console Play counts). A count-only statistic: PRIVACY_NOTICE_VERSION stays (policy s658,
            owner s799: nobody is asked to accept again). */}
        {(p.telemetry || p.playCounts) && (
          <li>
            {p.telemetry ? <>
              Anonymous play statistics. The server counts how the game is played, for example which commands people use, minutes
              online by class and level, deaths, how many people share a room and which rooms they share, how long sessions last,
              and why Travel and loops stop. It stores only the counts, by the hour. It never stores names, addresses, or what you
              typed.
            </> : "Anonymous play statistics."}
            {p.playCounts && <>
              {" "}For the world&apos;s builders {p.telemetry ? "it also counts" : "the server counts"}, by the day, rooms entered, monsters killed, deaths, items picked up
              and quest steps reached, never who did them.
            </>}
            {" "}{p.testNote ? "It keeps these totals until the test ends (see Test Server above)." : "It keeps these totals for good."}{p.telemetry ? " When only one or two people play in an hour, that hour's totals can still describe them." : ""}
          </li>
        )}
      </ul>

      <h2>Who Else Handles It</h2>
      <ul>
        <li>
          Cloudflare carries your connection through a tunnel.{p.turnstile ? " Cloudflare Turnstile also runs the Security check on the sign-in screen." : ""}
        </li>
        {p.emailPack && <li>The mail service the sysop set up. It carries the emails above.</li>}
        {/* client-privacy-discord-relay-line (owner s829, no version bump): addon-discord bridge.ts toDiscord sends only
            the gossip text and the sender's first name (chat.ts givenName), and only while the sysop has it on. */}
        <li>
          Discord, if the sysop turns on posting gossip there. Each line you gossip then appears in the server&apos;s Discord channel
          with your character&apos;s first name. Nothing else about you is sent.
        </li>
        {p.bugForwarding && (
          <li>
            GitHub holds the bug reports and requests the server forwards to the sysop&apos;s private repository. The server leaves out your contact details.
            A forwarded bug report carries what you typed, your own lines, the game&apos;s lines and what Auto-combat, Travel, and Automation
            were doing. Other players&apos; chat stays on the server, and
            their names show as [player].
          </li>
        )}
      </ul>
      <p>No ads, no outside analytics, nothing sold.</p>

      <h2>Backups</h2>
      <p>
        {p.backupKeep > 0
          ? `The server makes a backup every ${p.backupIntervalMin} minutes. It keeps the newest ${p.backupKeep}, which cover ${backupSpan(p.backupKeep, p.backupIntervalMin)}.${backupTiers(p.backupDaily, p.backupWeekly)}`
          : "There are no automatic backups."}
        {p.backupKeep > 0 && p.offhost === "encrypted" && " Copies kept off the server are encrypted."}
        {p.backupKeep > 0 && p.offhost === "plain" && " Copies kept off the server are not encrypted."}
        {" "}A deleted account leaves the backups when they rotate out.
      </p>

      <h2>Your Choices</h2>
      <ul>
        <li>Download your data. Open <b><i>Account</i></b>, then press <b><i>Download My Data</i></b>. You get one file with everything the server
          keeps about your account. A text editor can open it.</li>
        <li>
          Delete your account. There is a 7-day grace period. After that, the server erases your account, characters, settings,
          requests, and bug reports. It also closes the reports it sent to GitHub and replaces their title and text. Backups and
          server logs keep their copy until they rotate out.
        </li>
        {years > 0 && (
          <li>
            The server deletes accounts with a confirmed email address when nobody signs in to them for {years} year{years === 1 ? "" : "s"}.
            It emails that address 30 days, 7 days, and 1 day before. Any sign-in keeps the account.
          </li>
        )}
      </ul>
      <p>For anything else, contact the sysop.</p>

      <p className="form-hint">Notice version {p.version}</p>
    </>
  );
}
