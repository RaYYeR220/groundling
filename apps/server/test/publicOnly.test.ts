import { describe, expect, it } from 'vitest';
import { assertPublicHttpsUrl, isPrivateAddress } from '../src/fiber/publicOnly.js';

describe('streamer node URL guard', () => {
  it('flags internal addresses', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) expect(isPrivateAddress(ip)).toBe(true);
    for (const ip of ['136.85.58.185', '1.1.1.1', '2606:4700::1111']) expect(isPrivateAddress(ip)).toBe(false);
  });
  it('accepts only public https URLs', () => {
    expect(() => assertPublicHttpsUrl('http://node.example.com')).toThrow(/https/);
    expect(() => assertPublicHttpsUrl('https://127.0.0.1:8227')).toThrow(/publicly/);
    expect(() => assertPublicHttpsUrl('https://169.254.169.254/latest')).toThrow(/publicly/);
    expect(() => assertPublicHttpsUrl('https://user:pw@node.example.com')).toThrow(/credentials/);
    expect(assertPublicHttpsUrl('https://own.136-85-58-185.sslip.io').hostname).toBe('own.136-85-58-185.sslip.io');
  });
});
