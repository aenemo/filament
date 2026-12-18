// @ts-check
// An authority of a test's own and the server certificates it signs (core/x509.js `certificate`): for a client a test
// makes trust a server through an authority, as a TLS library asks of a chain — Electron's BoringSSL takes no server's
// own certificate as the anchor, where Node's OpenSSL does.
import { generateKeyPairSync } from "node:crypto";
import { certificate } from "../../src/core/x509.js";

const keys = () => generateKeyPairSync("ec", { namedCurve: "P-256" });

/**
 * A new authority: `ca`, its certificate, which a client trusts; `issue`, a server's key (PEM) and certificate it signs
 * for the names and addresses given.
 * @param {string} [name]
 */
export function testAuthority(name = "Filament's tests") {
  const own = keys();
  const ca = certificate({ ...own, name, authority: true }).pem;
  /** @param {{ name: string, dns?: string[], ips?: string[], now?: number }} o */
  const issue = (o) => {
    const k = keys();
    return { key: String(k.privateKey.export({ type: "pkcs8", format: "pem" })), cert: certificate({ ...k, ...o, issuer: { privateKey: own.privateKey, name } }).pem };
  };
  return { ca, issue };
}
