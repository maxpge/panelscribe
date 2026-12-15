// The address that the dialog "Open the link" shows (docs/M3-DESIGN.md rule S3).

import { describe, expect, it } from 'vitest';
import { linkAddress } from '../src/format';

describe('linkAddress', () => {
  it('gives the full address as the URL parser gives it', () => {
    expect(linkAddress('https://example.org/a b')).toBe('https://example.org/a%20b');
    expect(linkAddress(' mailto:a@example.org ')).toBe('mailto:a@example.org');
  });

  it('gives a host with Unicode characters in its xn-- form', () => {
    expect(linkAddress('https://натуре.com/')).toBe('https://xn--80akwnjg.com/');
  });

  it('gives null for a scheme that Panelscribe does not open, and for a long address', () => {
    expect(linkAddress('javascript:alert(1)')).toBeNull();
    expect(linkAddress('data:text/html,x')).toBeNull();
    expect(linkAddress('file:///etc/passwd')).toBeNull();
    expect(linkAddress('not a URL')).toBeNull();
    expect(linkAddress(`https://example.org/${'a'.repeat(2048)}`)).toBeNull();
  });
});
