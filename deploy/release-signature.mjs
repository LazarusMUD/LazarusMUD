// SYS-platform-beta/release-signed-tags (audit s503): every release tag is signed with the LazarusMUD release key (an SSH
// key; git's own signing, `gpg.format=ssh`), and the public half ships in the release as deploy/release-signers (git's
// allowed-signers format). A tag signs its commit, so the lock (deploy/engine-image.json) and the file checksums in it are
// covered: a copied image or page file has to match a lock the release key signed.
//
// Which signers file a new release is checked against (releaseTrust):
//  - the running release's own (HEAD): the key this game already trusts. A new release may list a new key (rotation),
//    because the old key signed it; one signed only by a key the running release does not list is refused.
//  - a running release from before signing has none, so the new tag's own file is used (first signed release; it only
//    proves the tag and its file agree). The installer prints the key's fingerprint for the sysop to compare with the one
//    the guide publishes.
//  - neither has one: an older, unsigned release line; nothing to check.
// Needs git 2.34+ and OpenSSH's ssh-keygen (both ship with every supported host; Git for Windows bundles ssh-keygen).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const SIGNERS = "deploy/release-signers";

/** Allowed-signers text: does it name at least one key? (comment and blank lines aside) */
export const hasSigners = (text) => String(text ?? "").split("\n").some((l) => l.trim() && !l.trim().startsWith("#"));

/**
 * Verify one tag's signature against allowed-signers text. `git(args)` runs git in the repo and returns
 * { status, stdout, stderr }. Returns { ok, principal, fingerprint } or { ok: false, reason }.
 */
export function verifyTag(git, tag, signersText) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lzm-signers-"));
  try {
    const file = path.join(dir, "allowed_signers");
    fs.writeFileSync(file, signersText);
    // The type check first: an SSH signature only (a GPG one would hand the decision to whatever keyring this computer has).
    const obj = git(["cat-file", "tag", tag]);
    if (obj.status !== 0) return { ok: false, reason: `${tag} is not an annotated tag.` };
    if (!obj.stdout.includes("-----BEGIN SSH SIGNATURE-----")) return { ok: false, reason: `${tag} is not signed.` };
    // The signature covers the tag object, whose own "tag" header names the release. A signed old release re-pushed under a
    // newer name (refs/tags/v9.9.9 pointing at v1.0.0's tag object) would verify, so the header must equal the name asked
    // for: the version an update compares is then the one the key signed.
    const named = /^tag (\S+)$/m.exec(obj.stdout.split("\n\n")[0] ?? "")?.[1];
    if (named !== tag) return { ok: false, reason: `${tag} is a signed tag for a different release (${named ?? "no name"}).` };
    const r = git(["-c", `gpg.ssh.allowedSignersFile=${file}`, "verify-tag", tag]);
    const out = `${r.stdout}\n${r.stderr}`;
    const m = /Good "git" signature for (\S+) with (\S+) key (SHA256:[A-Za-z0-9+/=]+)/.exec(out);
    if (r.status !== 0 || !m) return { ok: false, reason: `${tag}'s signature is not from a key this game trusts.` };
    return { ok: true, principal: m[1], fingerprint: m[3] };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * May release `tag` be installed here? `anchorRef` is the running release (HEAD). Returns
 * { ok: true, signed: false } (an older unsigned line), { ok: true, signed: true, fingerprint, firstSigned }, or
 * { ok: false, message } in plain words for the console and the installer.
 */
export function releaseTrust(git, tag, anchorRef = "HEAD") {
  const show = (ref) => {
    const r = git(["show", `${ref}:${SIGNERS}`]);
    return r.status === 0 && hasSigners(r.stdout) ? r.stdout : null;
  };
  const anchor = anchorRef ? show(anchorRef) : null;
  const own = show(tag);
  if (!anchor && !own) return { ok: true, signed: false };
  const v = verifyTag(git, tag, anchor ?? own);
  if (!v.ok) {
    return { ok: false, message: `${v.reason} Do not install it: it may not come from LazarusMUD. Get the release again from where you got this game.` };
  }
  return { ok: true, signed: true, principal: v.principal, fingerprint: v.fingerprint, firstSigned: !anchor };
}

/**
 * The installer's check of the release it is run from (`workingText`: the folder's deploy/release-signers, "" if none).
 * Only when HEAD's signers file names a key: HEAD must be on a tag,
 * and that tag must carry a good signature from a listed key. Returns { ok: true, signed: false } (nothing to check),
 * { ok: true, signed: true, tag, fingerprint }, or { ok: false, message }.
 */
export function installerTrust(git, workingText = "") {
  const here = git(["show", `HEAD:${SIGNERS}`]);
  if (here.status !== 0 || !hasSigners(here.stdout)) {
    // The folder's own file names a key that git cannot show at HEAD (no git, not a git folder, or the file was edited):
    // the signature cannot be checked, so nothing is installed.
    if (hasSigners(workingText)) return { ok: false, message: "This game folder should be a signed release, but git cannot check it. Install git, and get the game with git clone as the guide says, then run the installer again." };
    return { ok: true, signed: false };
  }
  const tag = git(["describe", "--tags", "--exact-match", "HEAD"]).stdout.trim();
  if (!tag) return { ok: false, message: "This game folder is not on a release, so its signature cannot be checked. Check out the release you want (git checkout vX.Y.Z), then run the installer again." };
  const tr = releaseTrust(git, tag, "HEAD");
  return tr.ok ? { ...tr, tag } : tr;
}
