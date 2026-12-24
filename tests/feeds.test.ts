import { describe, expect, it } from 'vitest';
import { decodeFeed } from '../src/services/feeds';

describe('decodeFeed', () => {
  it('rejects the XML error body MTA serves with HTTP 200 for bad feed paths', () => {
    const xml = new TextEncoder().encode('<?xml version="1.0"?><Error><Code>AccessDenied</Code></Error>');
    expect(() => decodeFeed(xml)).toThrow(/XML.*AccessDenied/);
  });

  it('rejects garbage bytes', () => {
    expect(() => decodeFeed(new Uint8Array([0xff, 0xff, 0xff, 0x07]))).toThrow();
  });
});
