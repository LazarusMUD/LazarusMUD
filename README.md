# LazarusMUD

A modern, web-native, clean-room game engine for a classic MUD (multi-user dungeon), in
**TypeScript on Node.js**: a game server, a web client and an admin console on a modern stack.

## Install

Start with the install guide. It is a web page inside this repository, and GitHub shows only its source, so download
the game and open your copy in a web browser:

```sh
git clone https://github.com/LazarusMUD/LazarusMUD.git lazarusmud
```

Then open `lazarusmud/deploy/guide/index.html`. It covers your own Mac, Linux or Windows computer and a rented server,
from a computer with nothing on it to players signing in.

Using a coding assistant (such as Claude Code) to install? Point it at [`deploy/AGENTS.md`](deploy/AGENTS.md).

## Game data

This repository holds **the engine, its tooling and its own game world**. It ships **no original game
content**: no game data, no captured output, no binaries.

An optional add-on can read the MajorMUD files you legally own (MajorMUD is copyrighted and trademarked by Elwynor
Technologies). LazarusMUD is an independent project.

## Stack

- **Engine** (`packages/engine`): TypeScript/Node, `ws` + `better-sqlite3`, a 1-second tick game loop.
- **Web client** (`packages/web-client`): React + Vite + xterm.js.
- **Admin console** (`packages/admin-console`): the sysop's settings and tools.
- A pnpm workspace monorepo.

## License

The code is under the PolyForm Noncommercial License 1.0.0 (see `LICENSE`).
The documentation, guides and art are under CC BY-NC 4.0 (see `LICENSE-DOCS.md`).
Voluntary donations that cover a server's running costs are allowed (see `DONATIONS.md`).
Charging for access, selling the software and running it for profit are not.
This is a source-available license, not an open-source license.
To contribute, read `CONTRIBUTING.md`.

