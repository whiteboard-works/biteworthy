import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import StoryPage, { metadata } from '../page';

/**
 * The /story page is the user-facing telling of docs/vision.md. The
 * thing worth locking is that the product principle and the call to
 * action actually render — copy can change, but "taste, not an allergy
 * filter" and the path into the app are the spine.
 */

describe('StoryPage', () => {
  it('leads with the value-prop headline', () => {
    render(<StoryPage />);
    expect(screen.getByTestId('story-headline')).toHaveTextContent(/shouldn’t be homework/i);
  });

  it('says plainly that it ranks by taste and is not an allergy filter', () => {
    render(<StoryPage />);
    expect(screen.getByText('It ranks by taste. It is not an allergy filter.')).toBeInTheDocument();
    expect(
      screen.getByText(/For an allergy or a medical diet, ask the restaurant/),
    ).toBeInTheDocument();
  });

  it('drives into the onboarding flow', () => {
    render(<StoryPage />);
    expect(screen.getByTestId('story-cta')).toHaveAttribute('href', '/onboarding');
  });

  it('sets canonical metadata for /story', () => {
    expect(metadata.title).toBe('Our story — BiteWorthy');
    expect(metadata.alternates?.canonical).toBe('/story');
  });
});
