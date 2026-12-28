/**
 * The console host's client address (addon-api 1.17.0 `AddonRequest.client.address`; the same rule as admin/builderAuth.ts
 * clientAddress): Cloudflare's CF-Connecting-IP when the request came by the phone console's https name, else the socket's.
 * For rate limits and labels only, never trust (s692 review). Host tooling under admin/, the one place besides the game's
 * clientIp that reads a peer address (packages/edge edge.test.ts "reads a client address only in clientIp").
 */
export function consoleClientAddress(https: boolean, cfConnectingIp: string | string[] | undefined, socket: { remoteAddress?: string | undefined }): string | undefined {
  return https && typeof cfConnectingIp === "string" ? cfConnectingIp : socket.remoteAddress;
}
