# Installing LazarusMUD: notes for a coding agent

You are helping a person (the sysop) install LazarusMUD. The installer, `deploy/install.mjs`, holds the steps. This file
tells you how to drive it, what to ask the person, and what never to do. The human guide, `deploy/guide/index.html`,
explains why; the links below go to its sections. To read one section as text, run this from the repository root with the
section's name in place of `install-vps`:

```sh
sed -n '/<section[^>]*id="install-vps"/,/<\/section>/p' deploy/guide/index.html | sed 's/<[^>]*>//g'
```

`windows-build-tools` is inside the section `install-prereqs`.

## Never do these

- Never ask for, print, echo, or paste a token, key, or password into the chat or a command line you show. That covers the
  Cloudflare tunnel token, `GITHUB_TOKEN` (and the older `BUG_`/`ALERT_`/`ISSUES_GITHUB_TOKEN`), mail relay passwords, the console token
  (`admin-console.token`) and the backup key. The person types or pastes secrets into the console's Server › Settings pages, never into a file.
- Never commit game data. The person's own game files and everything made from them (`game-data`) stay out of git.
- Never open telnet to the internet, and never publish or forward the console's port (3600 unless the installer was given `--port`). Players reach the game only through the Cloudflare tunnel. See `guide/index.html#console-setup`.
- Never delete a database file (`*.db`), or its `-wal` or `-shm` files. Never edit them by hand.
- Never suggest removing the tools with `install-prereqs.sh` until the person has read `guide/index.html#remove-tools`. It removes Docker,
  Node.js and pnpm from the whole computer, and Docker's removal deletes every container, image, and volume, whoever made
  them. Ask whether anything else on the computer uses them; if so, point them to that section's manual steps instead.
- Never run the installer or Docker with `sudo`. On Linux, Docker must work without it (`docker` group).

## Ask the person first

Only the person can answer these. Ask before you start, then pass the answers as flags.

1. **Which computer.** Their own Mac, Linux, or Windows computer, or a rented server. For a rented server, follow
   `guide/index.html#install-vps` (ssh key, own user, firewall, linger). On Ubuntu or Debian, the person runs
   `sudo deploy/linux/install-prereqs.sh` for Docker, Node.js, pnpm, and the build tools; never run sudo yourself.
   On a Mac or Windows, the person can run `deploy/get-tools.sh` or `deploy\windows\get-tools.ps1` in their own terminal: it shows
   the command for each missing tool and asks before it runs it. Without a terminal it installs nothing and prints the commands.
   The order on a rented server: check the ssh key sign-in, `install-prereqs.sh`, sign out everywhere for half a minute,
   firewall, linger, `pnpm install`, the installer. `install-prereqs.sh`, `pnpm install` and the installer can each take
   minutes: if your commands have a time limit, run them in the background with their output in a file.
   On Windows, `pnpm install` also needs Visual Studio Build Tools (C++) and Python 3, and Node.js must be on the machine
   PATH, not only this terminal's, or the console and watchdog tasks cannot start (`guide/index.html#windows-build-tools`).
2. **Who will play, and the web address.** Others over the internet: the address they will open, in the form
   `https://mud.example.com`; it needs a domain on Cloudflare (`guide/index.html#install-internet`). The game accepts
   exactly one address. If they also want `www.` to work, that is a Cloudflare redirect rule to this address, never a
   second address. Just the person, on
   this computer: `http://localhost:<port>` with a free port, such as 8080 (`guide/index.html#install-local`); no
   Cloudflare, no tunnel, no invite code. This becomes `--address`.
3. **The data folder.** One folder outside the game files that holds everything that must survive
   (`guide/index.html#install-data`). The installer makes its subfolders (`db`, `game-data`, `watchdog`,
   `avatars`); `avatars` stays empty until the sysop turns Avatars on in the console. `db` holds `players.db` and also `content.db`, the world the server builds from `game-data` on its first start; you do nothing for it. The default is `lazarusmud-data` in their home folder. This becomes `--data`.
4. **The world.** Nothing to ask (`guide/index.html#install-world`). A new server starts with Tallowmere, the example world
   that ships with LazarusMUD: original, about 30 rooms for levels 1 to 5, no content from another game, so a public install
   can play it. If the person wants to play game files of their own, an importer add-on reads them in the console once the
   server runs. You never fetch those files.
5. **The console port**, only if 3600 is taken (`guide/index.html#port-check`). This becomes `--port`.
6. **Later, by themselves:** the tunnel token, a mail relay (`guide/index.html#email-setup`) and off-site backups
   (`guide/index.html#offsite-backups`).

## Run the installer

The code is at `https://github.com/LazarusMUD/LazarusMUD`; get it with `git clone`, then check out the newest `v` tag.
From the repository root, after `pnpm install --frozen-lockfile` (`guide/index.html#install-files`).
`pnpm install` prints a long run of C++ compiler warnings; they are normal when it ends with `Done`. A release also comes with two files, `lazarusmud-engine-<version>-<amd64 or arm64>.tar` and
`lazarusmud-client-<version>.tar.gz`, on the repository's releases page: download both into the folder that contains the game folder, not into the game folder itself.
Ignore offers to update npm or pnpm, and npm's advice about allowing install scripts: the game needs the versions it came with.

`<address>` below is `https://mud.example.com` for a game on the internet, or `http://localhost:8080` for just this computer.

1. Look first. `node deploy/install.mjs --dry-run --yes --data <dir> --address <address>` prints
   every command and file write and changes nothing. Show the person the plan. For a release, compare the key fingerprint
   it prints (`SHA256:...`) with the one in `guide/index.html#install-files`. If they differ, stop and tell the person.
2. Run it. `node deploy/install.mjs --yes --data <dir> --address <address>` (add `--port <n>` if
   needed). `--yes` accepts every default and asks nothing, so it skips the tunnel token and, on Linux, the linger step.
   Without `--yes` the installer prints its plan and asks "Go ahead?" first.
3. The tunnel. The installer does not ask for the token. Ask the person to sign in to the console (`guide/index.html#console-sign-in`),
   open Server › Settings, paste the token into Tunnel token on the Domain & Tunnel card (Server › Settings › Domain & Tunnel), press Save, then press the restart button on the restart bar at the bottom of the page. The console keeps
   the token in `deploy/.env`, which git ignores. Never read that file aloud or print it. When the person has saved a
   token, running the installer again starts the tunnel at step 11.

The steps, as the installer prints them (`Step N of 12: ...`):

1. Check the tools you need
2. Choose your data folder
3. Game data
4. Let the game server write to its folders
5. Game server settings (engine.env)
6. Set up the web page players see
7. Start the game server
8. Settings for the watchdog and the admin console (watchdog.env)
9. Install the watchdog and the admin console
10. Remember the folder names for later commands
11. Cloudflare tunnel (optional)
12. Finished

## Changing worlds later

The console changes worlds (the Worlds card). To put Tallowmere back in place of game data an older installer imported,
rerun the installer with `--example-world`; see `guide/index.html#change-world`. The old game data is moved, not deleted, to `old-game-data/`. If a `db/players.db`
exists, a switch starts every character fresh (accounts stay; a backup is made first), so ask the person before you run it. Under `--yes`
it also needs `--reset-players`; never add that flag without their yes. Never delete anything in `db/world-switch/`.

## Check each step

- Step 1 warns, and never stops, when Docker has under 2 GB of memory.
- Every step prints what it did, or `already done` when it found the work in place. The installer is safe to run again;
  it picks up where it left off.
- A step that fails prints the reason and a guide link, then the installer stops with exit code 1. Read the last lines,
  fix that one thing, and run the same command again. `guide/index.html#troubleshooting` lists each step's check and fix.
- `docker compose` needs the installer's folder names: in each new terminal or ssh command, first run
  `. <dir>/lazarusmud-env.sh`, where `<dir>` is the data folder. Then, after step 7,
  `docker compose logs engine` (in `deploy/`) shows `engine_started` and `backup_done`.
- Step 9 stops with "Your background jobs cannot use Docker yet" when the person's systemd user manager started before
  they joined the `docker` group. They close every session (including a web-panel console) or run
  `sudo systemctl restart user@$(id -u)`, then run the installer again. It stops with "systemd has no user session" under
  `su` or `sudo`: sign in over ssh as that user instead.
- Check the address: `curl <address>/healthz` gives `{"ok":true`. For a game on the internet, run it from another computer;
  for just this computer, run it on the computer the game is on.
- Just this computer, on a rented server: the person plays through an ssh tunnel (`guide/index.html#install-local`).
- Through `ssh server '<command>'`, use the full path `~/.local/bin/lazarusmud-admin`; the short name is only found in a
  terminal the person signs in to.
- `lazarusmud-admin url` prints a secret sign-in link: the person runs it, not you. To check the console yourself, use
  `lazarusmud-admin status`, which prints `up:` and the console's address.
- On Linux, check that the jobs keep running after sign-out: `loginctl show-user $USER -p Linger` prints `Linger=yes`, and
  `systemctl --user is-active lazarusmud-admin-console lazarusmud-watchdog.timer` prints `active` twice.
- After step 12, the installer lists what is left to do by hand: the tunnel, signing in to the console
  (`guide/index.html#console-sign-in`), off-site backups, invite codes (`guide/index.html#invites`) and email. On Linux,
  unless linger is already on, it also lists `sudo loginctl enable-linger $USER`; the person runs that line themselves
  (run without `--yes`, the installer offers to run it and sudo asks them for their password).

## Where the why lives

The human guide covers each choice: what you need (`guide/index.html#install-prereqs`), the settings files
(`guide/index.html#settings`) and the watchdog (`guide/index.html#watchdog`). Point the person there rather than
explaining from memory. If this file and the installer disagree, the installer is right; tell the person.
