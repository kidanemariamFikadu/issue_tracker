import dns from 'node:dns/promises';
import net from 'node:net';
import { unprocessable } from '../lib/errors.js';

/**
 * FR-12.10 - where the server may send an outbound request.
 *
 * A webhook URL is typed in by an admin, and the server will POST to it from
 * inside the network. Without a check a URL can aim the server at things only
 * it can reach: the cloud metadata service (169.254.169.254), the database host,
 * an internal admin panel. So a target must be https, must not carry a login,
 * and every address it resolves to must be public. Localhost is allowed only
 * outside production, for developing a receiver on a laptop.
 *
 * The check runs when the URL is saved and again before each delivery, because
 * DNS can change after registration. A redirect is never followed: a public
 * host that answers 302 to an internal one would walk straight past this.
 * One window remains: a name that resolves to a different address between this
 * check and the connection (DNS rebinding). Running the scheduler on a host with
 * no route to internal services closes it.
 */

const blocked = new net.BlockList();
for (const [range, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(range, prefix, 'ipv4');
}
for (const [range, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['2001:db8::', 32],
] as const) {
  blocked.addSubnet(range, prefix, 'ipv6');
}

/**
 * An IPv6 address as its 16 bytes, or null when it is not one. Works on the bytes
 * because the same address has many spellings: `64:ff9b::10.0.0.1` and
 * `64:ff9b::a00:1` are one address, and a string match sees only one of them.
 */
export function ipv6Bytes(address: string): number[] | null {
  let text = address.toLowerCase().split('%')[0]!; // drop a zone id
  if (net.isIP(text) !== 6) return null;
  const dotted = text.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const octets = dotted[2]!.split('.').map(Number);
    const hex = (a: number, b: number) => ((a << 8) | b).toString(16);
    text = `${dotted[1]}${hex(octets[0]!, octets[1]!)}:${hex(octets[2]!, octets[3]!)}`;
  }
  const [head = '', tail] = text.split('::') as [string, string?];
  const groupsOf = (part: string) => (part === '' ? [] : part.split(':'));
  const left = groupsOf(head);
  const right = tail === undefined ? [] : groupsOf(tail);
  const missing = 8 - left.length - right.length;
  if (tail === undefined ? missing !== 0 : missing < 0) return null;
  const groups = [...left, ...Array<string>(tail === undefined ? 0 : missing).fill('0'), ...right];
  const bytes: number[] = [];
  for (const group of groups) {
    const value = Number.parseInt(group, 16);
    if (Number.isNaN(value)) return null;
    bytes.push(value >> 8, value & 0xff);
  }
  return bytes.length === 16 ? bytes : null;
}

const v4 = (bytes: number[]) => bytes.join('.');

/** True for an address the server must not call: private, loopback, link-local, reserved. */
export function isBlockedAddress(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, '');
  const family = net.isIP(ip);
  if (family === 4) return blocked.check(ip, 'ipv4');
  if (family !== 6) return true; // not an address at all: refuse rather than guess

  const b = ipv6Bytes(ip);
  if (!b) return true;
  if (blocked.check(ip, 'ipv6')) return true;

  const prefixIs = (n: number, ...values: number[]) => values.every((v, i) => i >= n || b[i] === v);
  const zeroTo = (end: number) => b.slice(0, end).every((x) => x === 0);

  // ::ffff:a.b.c.d (IPv4-mapped) and ::a.b.c.d (deprecated IPv4-compatible): the IPv4 address in an IPv6 coat.
  if (zeroTo(10) && b[10] === 0xff && b[11] === 0xff) return blocked.check(v4(b.slice(12)), 'ipv4');
  if (zeroTo(12)) return blocked.check(v4(b.slice(12)), 'ipv4');
  // 64:ff9b::/96 - NAT64 maps an IPv4 address into the last 32 bits; 64:ff9b:1::/48 is local-use NAT64.
  if (prefixIs(12, 0x00, 0x64, 0xff, 0x9b, 0, 0, 0, 0, 0, 0, 0, 0)) return blocked.check(v4(b.slice(12)), 'ipv4');
  if (prefixIs(6, 0x00, 0x64, 0xff, 0x9b, 0x00, 0x01)) return true;
  // 2002::/16 - 6to4 carries the IPv4 address in bits 16 to 47.
  if (prefixIs(2, 0x20, 0x02)) return blocked.check(v4(b.slice(2, 6)), 'ipv4');
  // 2001::/32 - Teredo carries the server's IPv4 and the client's, the latter with every bit flipped.
  if (prefixIs(4, 0x20, 0x01, 0x00, 0x00)) {
    const server = b.slice(4, 8);
    const client = b.slice(12, 16).map((x) => x ^ 0xff);
    return blocked.check(v4(server), 'ipv4') || blocked.check(v4(client), 'ipv4');
  }
  return false;
}

const LOCAL_NAMES = /(^|\.)(localhost|local|internal|localdomain|home\.arpa)$/i;

export type OutboundOptions = {
  /** Development only: let a receiver on this machine be registered. */
  allowLocal?: boolean;
  /** Replaceable in tests. */
  resolve?: (hostname: string) => Promise<string[]>;
};

/** The parts of the check that need no network: scheme, credentials, literal addresses and names. */
export function checkWebhookUrlShape(value: string, options: OutboundOptions = {}): URL {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw unprocessable('Enter a valid webhook URL.');
  }

  const host = url.hostname.replace(/^\[|\]$/g, '');
  const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '::1';

  if (options.allowLocal && isLocalHost) {
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw unprocessable('A webhook URL must start with https://.');
    }
    return url;
  }

  if (url.protocol !== 'https:') {
    throw unprocessable('A webhook URL must start with https://.');
  }
  if (url.username || url.password) {
    throw unprocessable('A webhook URL cannot contain a user name or password.');
  }
  if (net.isIP(host)) {
    if (isBlockedAddress(host)) {
      throw unprocessable('A webhook URL must point at a public address, not a private or internal one.');
    }
  } else if (LOCAL_NAMES.test(host) || !host.includes('.')) {
    throw unprocessable('A webhook URL must use a public host name, not an internal one.');
  }
  return url;
}

async function defaultResolve(hostname: string): Promise<string[]> {
  const found = await dns.lookup(hostname, { all: true });
  return found.map((entry) => entry.address);
}

/**
 * The full check: the shape, then every address the name resolves to. Throws a
 * 422 the admin can read. Used when a URL is saved and before each delivery.
 */
export async function assertSafeWebhookUrl(value: string, options: OutboundOptions = {}): Promise<URL> {
  const url = checkWebhookUrlShape(value, options);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return url; // a literal was already judged above

  if (options.allowLocal && host === 'localhost') return url;

  let addresses: string[];
  try {
    addresses = await (options.resolve ?? defaultResolve)(host);
  } catch {
    throw unprocessable(`The host name "${host}" could not be found.`);
  }
  if (addresses.length === 0) throw unprocessable(`The host name "${host}" could not be found.`);
  if (addresses.some(isBlockedAddress)) {
    throw unprocessable('A webhook URL must point at a public address, not a private or internal one.');
  }
  return url;
}
