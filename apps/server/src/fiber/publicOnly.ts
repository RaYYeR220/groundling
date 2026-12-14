// Outbound guard for streamer-supplied node URLs: https only, public addresses only,
// checked again at connect time so a DNS answer cannot swap in an internal address later.
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { isIP } from 'node:net';
import { Agent } from 'undici';
import ipaddr from 'ipaddr.js';

/** Only globally routable unicast addresses pass; mapped/compatible IPv4 is unwrapped first. */
export function isPrivateAddress(ip: string): boolean {
  if (!ipaddr.isValid(ip)) return true;
  let a = ipaddr.parse(ip);
  if (a.kind() === 'ipv6') {
    const v6 = a as ipaddr.IPv6;
    if (v6.isIPv4MappedAddress()) a = v6.toIPv4Address();
  }
  return a.range() !== 'unicast';
}

export function assertPublicHttpsUrl(raw: string): URL {
  const u = new URL(raw);
  if (u.protocol !== 'https:') throw new Error('The node URL must use https');
  if (u.username || u.password) throw new Error('Put credentials in the token field, not the URL');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) throw new Error('Use a hostname for your node, not a raw IP address');
  if (!host.includes('.') || host.endsWith('.local') || host.endsWith('.internal') || host === 'localhost') throw new Error('The node URL must be publicly reachable');
  return u;
}

export const publicOnlyAgent = new Agent({
  connect: {
    lookup(hostname, options, cb) {
      dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
        if (err) return cb(err, '', 0);
        const list = (addresses as unknown as LookupAddress[]).filter((a) => !isPrivateAddress(a.address));
        if (!list.length) return cb(new Error('node resolves to a non-public address'), '', 0);
        const first = list[0]!;
        if ((options as { all?: boolean }).all) return (cb as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
        cb(null, first.address, first.family);
      });
    },
  },
});
