'use client';

import { DINER_ME } from '@biteworthy/filter-engine';
import type { Diner } from '../../../../../../lib/diners';

/**
 * "Who's eating" — pick the people this menu is for. Tap one to switch
 * to them, several to see only what everyone can eat.
 *
 * It only chooses whose avoid lists the API combines; what is hidden,
 * and why, still comes back from the server on each item.
 */
export function WhoIsEating({
  diners,
  selection,
  loading,
  onToggle,
}: {
  diners: Diner[];
  /** Diner ids, with `me` for the signed-in user. Never empty. */
  selection: readonly string[];
  loading: boolean;
  onToggle: (id: string) => void;
}) {
  // "You", as the API names the reader on each reason.
  const people = [{ id: DINER_ME, name: 'You' }, ...diners];
  const together = selection.length > 1;
  return (
    <section
      aria-label="Who's eating"
      data-testid="who-is-eating"
      className="mt-bw-4 rounded-bw-lg border border-zinc-200 bg-white p-bw-3"
    >
      <div className="flex flex-wrap items-center gap-bw-2">
        <h2 className="text-bw-sm font-semibold text-zinc-700">Who&rsquo;s eating?</h2>
        {people.map((p) => {
          const selected = selection.includes(p.id);
          // The last one picked stays picked: an empty table would read
          // as "no filter".
          const only = selected && selection.length === 1;
          return (
            <button
              key={p.id}
              type="button"
              aria-pressed={selected}
              disabled={loading || only}
              data-testid={`diner-chip-${p.id}`}
              onClick={() => onToggle(p.id)}
              className={[
                'rounded-bw-pill border px-bw-3 py-bw-1 text-bw-sm font-semibold transition',
                selected
                  ? 'border-bite bg-bite-light text-bite-dark'
                  : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:border-zinc-300',
                loading ? 'opacity-60' : '',
              ].join(' ')}
            >
              {selected ? '✓ ' : ''}
              {p.name}
            </button>
          );
        })}
        <a
          href="/profile/settings#diners"
          className="text-bw-sm font-semibold text-bite hover:text-bite-dark"
        >
          {diners.length === 0 ? '+ Add family or a friend' : 'Edit'}
        </a>
      </div>
      {together && !loading && (
        <p className="mt-bw-2 text-bw-xs text-zinc-500" data-testid="who-is-eating-hint">
          Showing only what everyone picked can eat.
        </p>
      )}
    </section>
  );
}
