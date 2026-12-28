# Contributing

Thank you for helping. Please read this first, so we do not waste your time.

## What is welcome

- Bug fixes. Please include steps to reproduce the bug.
- Short, clear fixes to the guides.

## What to do instead of a pull request

- For a new feature or an idea, open an issue first. Please do not send the code.
- For a change to how the game behaves, open an issue first. This engine follows the original game exactly.
  A fix to game behaviour needs a check against the original game before it can be merged. The maintainer does that check.

## No promises

This is a small project. There is no promise to review a pull request, or to answer an issue, within any time.
Some requests will be declined. If the project gets busy, the maintainer may limit who can open issues and pull requests.

## Your contribution and the license

Your contribution is licensed under the same terms as the project: PolyForm Noncommercial 1.0.0 for code
(`LICENSE`) and CC BY-NC 4.0 for documentation and art (`LICENSE-DOCS.md`).

## Sign off your commits (DCO)

Every commit needs a `Signed-off-by` line. Add it with `git commit -s`.

    Signed-off-by: Your Name <you@example.com>

The line means you agree to the Developer Certificate of Origin 1.1: <https://developercertificate.org/>.
In short, you wrote the change, or you have the right to send it under the project's license.

## Game content

Never send game data, game text copied from the original game, or files from the original game's install.
This project ships none of it.

## How accepted changes are handled

This repository holds releases. Each release replaces every file here, so a pull request is not merged with GitHub's
merge button. An accepted one goes like this:

1. The maintainer reads the change and says in the pull request that it is accepted.
2. The maintainer copies the change by hand into the project's development repository, with a test, and runs the checks
   there. The result may differ a little from what you sent.
3. The change ships in the next release. The release notes thank you by your GitHub name. Say so in the pull request if
   you would rather not be named.
4. The maintainer names the release in the pull request and closes it. Closed this way means your change is in.

A pull request that is not accepted is closed with the reason.
