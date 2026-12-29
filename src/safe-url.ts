/** Which addresses the app may open. Everything private, local or unusual is refused. */

export class Blocked extends Error {
  override name = "Blocked";
}

const LOCAL_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home", ".home.arpa", ".test", ".invalid", ".onion"];

/** Turns what a person typed into a URL that is allowed to be opened, or throws Blocked. */
export function parseTarget(input: string): URL {
  const text = input.trim();
  if (!text || text.length > 2000) throw new Blocked("Enter one page link.");
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : "https://" + text);
  } catch {
    throw new Blocked("That is not a web address.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Blocked("Only http and https links are allowed.");
  if (url.username || url.password) throw new Blocked("Links with a user name or password are not allowed.");
  if (url.port) throw new Blocked("Only the normal web ports are allowed.");
  const host = url.hostname.replace(/\.+$/, "");
  // The URL parser already rewrites forms such as 2130706433 or 0x7f.1 into dotted numbers.
  if (host.startsWith("[") || /^\d+\.\d+\.\d+\.\d+$/.test(host)) throw new Blocked("Use a domain name, not an IP address.");
  if (!host.includes(".") || host === "localhost" || LOCAL_SUFFIXES.some((s) => host.endsWith(s))) {
    throw new Blocked("Local and private addresses are blocked.");
  }
  url.hostname = host;
  url.hash = "";
  return url;
}

function publicV4(ip: string): boolean {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = p as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) return false;
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}

/** True only for addresses on the public internet. */
export function isPublicIp(ip: string): boolean {
  if (!ip.includes(":")) return publicV4(ip);
  const [first = "", second = ""] = ip.toLowerCase().split(":");
  const head = parseInt(first || "0", 16);
  const next = parseInt(second || "0", 16);
  // Only global unicast (2000::/3), without the ranges that can wrap a private IPv4 address.
  if (!(head >= 0x2000 && head <= 0x3fff)) return false;
  if (head === 0x2002) return false;
  if (head === 0x2001 && (next === 0 || next === 0xdb8)) return false;
  return true;
}
