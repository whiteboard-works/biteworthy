import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mockRefresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}));

import { GuestGate } from '../_GuestGate';

function stubGuest(status: number, body: Record<string, unknown> = {}) {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ ok: status < 300, status, json: async () => body }),
  );
}

beforeEach(() => mockRefresh.mockReset() as unknown as void);
afterEach(() => vi.unstubAllGlobals());

describe('GuestGate', () => {
  // The tap is the agreement, so both affirmations go with it and the
  // sentence saying so is on the screen.
  it('makes a guest account with both affirmations and reloads the screen', async () => {
    stubGuest(201, { guest: true });
    render(<GuestGate next="/restaurants/new" />);
    expect(screen.getByText(/13 or older and agree to the/)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('guest-continue'));

    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    const [url, init] = vi.mocked(fetch).mock.calls[0]!;
    expect(url).toBe('/api/auth/guest');
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({
      age_confirmation: true,
      terms_acceptance: true,
    });
  });

  it('says the day is full and points at a free account when capped', async () => {
    stubGuest(429, { code: 'guest_limit_reached' });
    render(<GuestGate next="/restaurants/new" />);

    fireEvent.click(screen.getByTestId('guest-continue'));

    expect(await screen.findByRole('alert')).toHaveTextContent('full for today');
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(screen.getByTestId('guest-continue')).toBeEnabled();
  });

  it('offers sign-in that returns to the same screen', () => {
    render(<GuestGate next="/restaurants/usa/co/durango/x/scan" />);
    expect(screen.getByTestId('guest-login')).toHaveAttribute(
      'href',
      '/login?next=%2Frestaurants%2Fusa%2Fco%2Fdurango%2Fx%2Fscan',
    );
  });
});
