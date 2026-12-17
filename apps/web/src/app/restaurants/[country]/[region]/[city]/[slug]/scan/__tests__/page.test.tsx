import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

/**
 * Who gets the scan screen with no account. A guest account may scan
 * only a place it added, so the page offers one only where that can
 * work: on a restaurant the anonymous read cannot see (a draft).
 */

const mockRedirect = vi.fn((url: string) => {
  throw new Error(`REDIRECT ${url}`);
});
vi.mock('next/navigation', () => ({
  redirect: (url: string) => mockRedirect(url),
  permanentRedirect: (url: string) => mockRedirect(url),
}));

const mockGetServerJwt = vi.fn();
const mockGetGuestJwt = vi.fn();
vi.mock('../../../../../../../../lib/server-auth', () => ({
  getServerJwt: () => mockGetServerJwt(),
  getGuestJwt: () => mockGetGuestJwt(),
}));
vi.mock('../../../../../../../../lib/edge-headers', () => ({ edgeHeaders: async () => ({}) }));

const mockFetchRestaurant = vi.fn();
vi.mock('../../../../../../../../lib/restaurants', () => ({
  fetchRestaurant: (...a: unknown[]) => mockFetchRestaurant(...a),
}));

vi.mock('../_ScanClient', () => ({
  ScanClient: ({ restaurantName }: { restaurantName: string }) => (
    <div data-testid="scan-client">{restaurantName}</div>
  ),
}));
vi.mock('../../../../../../../_GuestGate', () => ({
  GuestGate: ({ next }: { next: string }) => <div data-testid="guest-gate">{next}</div>,
}));

import ScanPage from '../page';

const PATH = { country: 'usa', region: 'colorado', city: 'durango', slug: 'red-iguana' };
const BASE = '/restaurants/usa/colorado/durango/red-iguana';
const page = () => ScanPage({ params: Promise.resolve(PATH), searchParams: Promise.resolve({}) });

beforeEach(() => {
  mockRedirect.mockClear();
  mockGetServerJwt.mockReset().mockResolvedValue(null);
  mockGetGuestJwt.mockReset().mockResolvedValue(null);
  mockFetchRestaurant.mockReset().mockRejectedValue(new Error('404'));
});

describe('ScanPage with no account', () => {
  it('offers a guest account on a restaurant nobody else can see yet', async () => {
    render(await page());
    expect(screen.getByTestId('guest-gate')).toHaveTextContent(`${BASE}/scan`);
  });

  it('shows the scan screen to a guest, named from the slug, without sending its token', async () => {
    mockGetGuestJwt.mockResolvedValue('guest-jwt');

    render(await page());

    expect(screen.getByTestId('scan-client')).toHaveTextContent('Red Iguana');
    expect(mockFetchRestaurant.mock.calls[0]![1]).not.toHaveProperty('jwt');
  });

  it('sends a visitor with no guest account to sign in on a restaurant that is already public', async () => {
    mockFetchRestaurant.mockResolvedValue({ name: 'Red Iguana', web_path: BASE });

    await expect(page()).rejects.toThrow(
      `REDIRECT /login?next=${encodeURIComponent(`${BASE}/scan`)}`,
    );
  });

  // Its own place is public once a scan is accepted; the API refuses anyone else's.
  it('keeps the scan screen for a guest whose restaurant is now public', async () => {
    mockGetGuestJwt.mockResolvedValue('guest-jwt');
    mockFetchRestaurant.mockResolvedValue({ name: 'Red Iguana Cafe', web_path: BASE });

    render(await page());

    expect(screen.getByTestId('scan-client')).toHaveTextContent('Red Iguana Cafe');
  });
});

describe('ScanPage signed in', () => {
  it('shows the scan screen with the restaurant read as that account', async () => {
    mockGetServerJwt.mockResolvedValue('jwt-123');
    mockFetchRestaurant.mockResolvedValue({ name: 'Red Iguana Cafe', web_path: BASE });

    render(await page());

    expect(screen.getByTestId('scan-client')).toHaveTextContent('Red Iguana Cafe');
    expect(mockFetchRestaurant.mock.calls[0]![1]).toMatchObject({ jwt: 'jwt-123' });
  });
});
