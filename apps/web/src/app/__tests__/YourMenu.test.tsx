import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';

const mockFetchMyReviews = vi.fn();
vi.mock('../../lib/profile', () => ({
  fetchMyReviews: (...a: unknown[]) => mockFetchMyReviews(...a),
}));

import { YourMenu } from '../_YourMenu';

const review = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  rating: 4,
  item: {
    id: 'item-1',
    name: 'Green Chile Stew',
    status: 'published',
    restaurant: {
      id: 'x',
      slug: 'ninis',
      name: 'Ninis',
      web_path: '/restaurants/usa/co/durango/ninis',
    },
  },
  ...over,
});

function stubSession(signedIn: boolean) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ signedIn }) }));
}

beforeEach(() => {
  mockFetchMyReviews.mockReset();
  stubSession(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('YourMenu', () => {
  it('lists the dishes the person rated, linking each to its page', async () => {
    mockFetchMyReviews.mockResolvedValue({ reviews: [review()], total: 9 });
    render(<YourMenu />);

    const link = await screen.findByRole('link', { name: /Green Chile Stew/ });
    expect(link).toHaveAttribute('href', '/restaurants/usa/co/durango/ninis/items/item-1');
    expect(screen.getByLabelText('You rated it 4 of 5')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All 9 →' })).toBeInTheDocument();
  });

  it('does not link a dish that is no longer published', async () => {
    const gone = review();
    gone.item.status = 'removed';
    mockFetchMyReviews.mockResolvedValue({ reviews: [gone], total: 1 });
    render(<YourMenu />);

    expect(await screen.findByText('Green Chile Stew')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('says how to start when signed in with nothing rated', async () => {
    mockFetchMyReviews.mockResolvedValue({ reviews: [], total: 0 });
    render(<YourMenu />);
    expect(await screen.findByTestId('your-menu-empty')).toHaveTextContent('Rate a dish');
  });

  it('renders nothing for a signed-out visitor, and never asks for their reviews', async () => {
    stubSession(false);
    const { container } = render(<YourMenu />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await Promise.resolve();
    expect(mockFetchMyReviews).not.toHaveBeenCalled();
    expect(container).toBeEmptyDOMElement();
  });

  it('clears the list the moment the header signs the person out', async () => {
    mockFetchMyReviews.mockResolvedValue({ reviews: [review()], total: 1 });
    const { container } = render(<YourMenu />);
    await screen.findByText('Green Chile Stew');

    act(() => {
      window.dispatchEvent(new Event('bw:signed-out'));
    });

    expect(container).toBeEmptyDOMElement();
  });

  it('survives a rating outside 1 to 5', async () => {
    mockFetchMyReviews.mockResolvedValue({ reviews: [review({ rating: 9 })], total: 1 });
    render(<YourMenu />);
    expect(await screen.findByLabelText('You rated it 5 of 5')).toBeInTheDocument();
  });
});
