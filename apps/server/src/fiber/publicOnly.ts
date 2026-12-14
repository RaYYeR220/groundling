// Outbound guard for streamer-supplied node URLs: https only, public addresses only,
// checked again at connect time so a DNS answer cannot swap in an internal address later.
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { isIP } from 'node:net';
import { Agent } from 'undici';

function v4Private(ip: string) {
  const [a, b] = ip.split('.').map(Number) as [number, number];
  return (
    a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224
  );
}

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) return v4Private(ip);
  const v = ip.toLowerCase();
  if (v === '::' || v === '::1') return true;
  if (v.startsWith('::ffff:')) return v4Private(v.slice(7));
  return v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v.startsWith('ff');
}

export function assertPublicHttpsUrl(raw: string): URL {
  const u = new URL(raw);
  if (u.protocol !== 'https:') throw new Error('The node URL must use https');
  if (u.username || u.password) throw new Error('Put credentials in the token field, not the URL');
  if (isIP(u.hostname) && isPrivateAddress(u.hostname)) throw new Error('The node URL must be publicly reachable');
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
