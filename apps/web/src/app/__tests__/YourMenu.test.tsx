import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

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

beforeEach(() => {
  mockFetchMyReviews.mockReset();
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

  it('renders nothing for a signed-out visitor', async () => {
    mockFetchMyReviews.mockRejectedValue(new Error('fetchMyReviews: 401'));
    const { container } = render(<YourMenu />);
    await waitFor(() => expect(mockFetchMyReviews).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
