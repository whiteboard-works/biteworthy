import { SeverityNumber } from '@opentelemetry/api';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { POSTHOG_HOST } from '../posthog-config';
import { serverLog } from '../server-log';

// Stands in for the OTLP exporter so the keyed path runs through the real
// LoggerProvider and batch processor without a network call.
const exporter = vi.hoisted(() => ({
  configs: [] as unknown[],
  records: [] as Array<Record<string, unknown>>,
}));

vi.mock('@opentelemetry/exporter-logs-otlp-http', () => ({
  OTLPLogExporter: class {
    constructor(config: unknown) {
      exporter.configs.push(config);
    }
    export(records: Array<Record<string, unknown>>, done: (result: { code: number }) => void) {
      exporter.records.push(...records);
      done({ code: 0 });
    }
    forceFlush() {
      return Promise.resolve();
    }
    shutdown() {
      return Promise.resolve();
    }
  },
}));

/**
 * Without a key (dev, CI, previews) a server log line still reaches the
 * console — Vercel's function log is the only sink then — and nothing is
 * built or sent. The OTLP path is exercised against production only.
 */
describe('serverLog without a PostHog key', () => {
  afterEach(() => vi.restoreAllMocks());

  it('mirrors each level to the console and does not throw', () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', '');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(() => serverLog.warn('upstream slow', { 'url.path': '/api/me' })).not.toThrow();
    expect(() =>
      serverLog.error('upstream failed', { 'http.response.status_code': 502 }),
    ).not.toThrow();

    expect(warn).toHaveBeenCalledWith('upstream slow', { 'url.path': '/api/me' });
    expect(error).toHaveBeenCalledWith('upstream failed', { 'http.response.status_code': 502 });
  });

  it('scrubs the line before the console sees it, the same as the OTLP record', () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', '');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    serverLog.error('rails said: someone@example.com at /items?profile=celiac', {
      'url.full': 'https://api.bite-worthy.com/r/x?p=eyJhIjoxfQ',
    });

    expect(error).toHaveBeenCalledWith('rails said: <email> at /items?profile=<q>', {
      'url.full': 'https://api.bite-worthy.com/r/x?p=<q>',
    });
  });
});

describe('serverLog with a PostHog key', () => {
  afterEach(() => vi.restoreAllMocks());

  it('builds the OTLP pipeline and exports the scrubbed record when it flushes', async () => {
    vi.resetModules();
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_test');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { serverLog: keyed } = await import('../server-log');

    keyed.error('rails said: someone@example.com', { 'http.response.status_code': 502 });

    await vi.waitFor(() => expect(exporter.records).toHaveLength(1));
    expect(exporter.configs).toEqual([
      {
        url: `${POSTHOG_HOST}/i/v1/logs`,
        headers: { Authorization: 'Bearer phc_test', 'Content-Type': 'application/json' },
      },
    ]);
    const record = exporter.records[0] as {
      severityNumber: number;
      severityText: string;
      body: string;
      attributes: Record<string, unknown>;
      resource: { attributes: Record<string, unknown> };
    };
    expect(record.severityNumber).toBe(SeverityNumber.ERROR);
    expect(record.severityText).toBe('ERROR');
    expect(record.body).toBe('rails said: <email>');
    expect(record.attributes).toEqual({ 'http.response.status_code': 502 });
    expect(record.resource.attributes['service.name']).toBe('biteworthy-web');
  });
});
