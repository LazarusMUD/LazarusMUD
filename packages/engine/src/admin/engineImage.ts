// SYS-platform-beta/prebuilt-engine-image: a release's engine runs as "name:tag@sha256:<digest>" (the installer pins the exact
// image it loaded); a dev checkout's runs as "name:tag". The console's recreate must keep whichever image is running.

/** The build id of a running engine image reference: its tag, without any @digest. */
export function imageTag(image: string | undefined): string | undefined {
  const ref = image?.split("@")[0];
  const tag = ref?.split(":").pop();
  return tag && tag !== ref ? tag : undefined;
}

/**
 * The reference to pass on as ENGINE_IMAGE: always the image the engine runs now, pinned or not, so a recreate never
 * resolves a different one (a dev image named before the lazarusmud-engine rename, e.g. nodemmud-engine:<id>, included).
 */
export function pinnedImage(image: string | undefined): string | undefined {
  return image && /^[\w./-]+(:[\w.-]+)?(@sha256:[0-9a-f]{64})?$/.test(image) ? image : undefined;
}
