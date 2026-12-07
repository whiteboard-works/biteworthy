'use client';

import { useEffect, useState } from 'react';
import type { DietaryPreset, Strictness } from '@biteworthy/filter-engine';
import {
  createDiner,
  deleteDiner,
  fetchDiners,
  updateDiner,
  DINER_NAME_MAX_LENGTH,
  type Diner,
  type DinerPatch,
} from '../../../lib/diners';
import { searchIngredients, type IngredientSearchResult } from '../../../lib/onboarding';

/**
 * "People you order for" — a spouse, the kids, a friend. Each has their
 * own avoid list and strictness, saved on this account only; on a menu,
 * "Who's eating?" filters for whoever is picked.
 *
 * Every edit sends only the change (`add_avoid_*` / `remove_avoid_*`),
 * never the list this page loaded. The same diner can be open in another
 * tab or on another device, and a whole-list save from here would erase
 * an allergen added there.
 */

const STRICTNESSES: Strictness[] = ['relaxed', 'balanced', 'strict'];

export function DinersSection({
  presets,
  disclaimerAccepted,
}: {
  presets: DietaryPreset[];
  /**
   * Legal E1 — a diner's avoid list is a safety filter like the account
   * holder's, so it is offered only once they have accepted the allergen
   * disclaimer (onboarding records it).
   */
  disclaimerAccepted: boolean;
}) {
  const [diners, setDiners] = useState<Diner[] | null>(null);
  const [max, setMax] = useState(10);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newLink, setNewLink] = useState('');

  useEffect(() => {
    fetchDiners()
      .then((res) => {
        setDiners(res.diners);
        setMax(res.max);
      })
      .catch((e) => setError((e as Error).message));
  }, []);

  // Run one write, then fold its result into the list.
  const run = async (work: () => Promise<(current: Diner[]) => Diner[]>) => {
    try {
      setBusy(true);
      setError(null);
      const apply = await work();
      setDiners((current) => apply(current ?? []));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const add = () => {
    const name = newName.trim();
    if (!name) return;
    void run(async () => {
      const link = newLink.trim();
      const created = await createDiner(link ? { name, share_link: link } : { name });
      setNewName('');
      setNewLink('');
      setOpenId(created.id);
      return (current) => [...current, created];
    });
  };

  const save = (id: string, patch: DinerPatch) =>
    run(async () => {
      const updated = await updateDiner(id, patch);
      return (current) => current.map((d) => (d.id === id ? updated : d));
    });

  const remove = (diner: Diner) => {
    if (!window.confirm(`Remove ${diner.name} and their avoid list?`)) return;
    void run(async () => {
      await deleteDiner(diner.id);
      return (current) => current.filter((d) => d.id !== diner.id);
    });
  };

  const atCap = (diners?.length ?? 0) >= max;

  return (
    <section id="diners" className="mt-bw-8 border-t border-zinc-100 pt-bw-8" data-testid="diners">
      <h2 className="text-bw-lg font-bold text-zinc-900">People you order for</h2>
      <p className="mt-bw-1 text-bw-sm text-zinc-500">
        Add your family or a friend, each with what they avoid. On any menu, tap who&rsquo;s eating
        to see only what they can have. Saved to your account only: they are never shared, and
        nobody can search for them.
      </p>

      {error && (
        <p
          className="mt-bw-3 rounded-bw-md bg-bite-light px-bw-3 py-bw-2 text-bw-sm text-bite-dark"
          data-testid="diners-error"
        >
          {error}
        </p>
      )}

      {!disclaimerAccepted ? (
        <p className="mt-bw-3 text-bw-sm text-zinc-700" data-testid="diners-needs-disclaimer">
          <a href="/onboarding" className="font-semibold text-bite hover:text-bite-dark">
            Finish setting up your own profile
          </a>{' '}
          first. It includes the allergen disclaimer, which applies to everyone you order for.
        </p>
      ) : (
        <>
          <ul className="mt-bw-4 flex flex-col gap-bw-3">
            {(diners ?? []).map((diner) => (
              <DinerCard
                key={diner.id}
                diner={diner}
                presets={presets}
                open={openId === diner.id}
                disabled={busy}
                onToggle={() => setOpenId(openId === diner.id ? null : diner.id)}
                onSave={(patch) => save(diner.id, patch)}
                onRemove={() => remove(diner)}
              />
            ))}
          </ul>
          {diners?.length === 0 && <p className="mt-bw-3 text-bw-sm text-zinc-400">Nobody yet.</p>}

          {atCap ? (
            <p className="mt-bw-4 text-bw-sm text-zinc-500" data-testid="diners-at-cap">
              You&rsquo;ve saved {max}, which is the most an account can hold.
            </p>
          ) : (
            <form
              className="mt-bw-4"
              onSubmit={(e) => {
                e.preventDefault();
                add();
              }}
            >
              <div className="flex gap-bw-2">
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  maxLength={DINER_NAME_MAX_LENGTH}
                  placeholder="Name (e.g. Max)"
                  aria-label="New diner name"
                  className="min-w-0 flex-1 rounded-bw-md border border-zinc-300 px-bw-3 py-bw-2 text-bw-base"
                />
                <button
                  type="submit"
                  disabled={busy || newName.trim().length === 0}
                  data-testid="add-diner"
                  className="rounded-bw-md bg-bite px-bw-4 py-bw-2 text-bw-sm font-semibold text-white disabled:opacity-50"
                >
                  Add
                </button>
              </div>
              <input
                value={newLink}
                onChange={(e) => setNewLink(e.target.value)}
                placeholder="Their BiteWorthy link (optional)"
                aria-label="Their BiteWorthy link (optional)"
                data-testid="new-diner-link"
                className="mt-bw-2 w-full rounded-bw-md border border-zinc-300 px-bw-3 py-bw-2 text-bw-base"
              />
              <p className="mt-bw-1 text-bw-xs text-zinc-500">
                If they sent you a filter link from BiteWorthy, paste it to bring in what they avoid
                instead of typing it. You can change it afterwards; their own account is not linked
                or told.
              </p>
            </form>
          )}
          <p className="mt-bw-3 text-bw-xs text-zinc-400">
            A filter, not a guarantee. Always confirm with the restaurant before ordering for
            someone with a serious allergy.
          </p>
        </>
      )}
    </section>
  );
}

function DinerCard({
  diner,
  presets,
  open,
  disabled,
  onToggle,
  onSave,
  onRemove,
}: {
  diner: Diner;
  presets: DietaryPreset[];
  open: boolean;
  disabled: boolean;
  onToggle: () => void;
  onSave: (patch: DinerPatch) => void;
  onRemove: () => void;
}) {
  const avoidCount = diner.avoid_ingredient_ids.length + diner.avoid_tag_ids.length;
  return (
    <li
      className="rounded-bw-lg border border-zinc-200 bg-white p-bw-3"
      data-testid={`diner-${diner.id}`}
    >
      <div className="flex items-center justify-between gap-bw-3">
        <div className="min-w-0">
          <p className="truncate font-bold text-zinc-900">{diner.name}</p>
          <p className="text-bw-sm text-zinc-500">
            {avoidCount === 0 ? 'Avoids nothing yet' : `Avoids ${avoidCount}`} · {diner.strictness}
          </p>
        </div>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          data-testid={`edit-diner-${diner.id}`}
          className="text-bw-sm font-semibold text-bite hover:text-bite-dark"
        >
          {open ? 'Done' : 'Edit'}
        </button>
      </div>

      {open && (
        <div className="mt-bw-3 border-t border-zinc-100 pt-bw-3">
          <NameField name={diner.name} disabled={disabled} onSave={(name) => onSave({ name })} />

          <h3 className="mt-bw-4 text-bw-sm font-semibold text-zinc-800">Strictness</h3>
          <div className="mt-bw-2 flex flex-wrap gap-bw-2">
            {STRICTNESSES.map((s) => (
              <button
                key={s}
                type="button"
                disabled={disabled}
                aria-pressed={diner.strictness === s}
                data-testid={`diner-${diner.id}-strictness-${s}`}
                onClick={() => diner.strictness !== s && onSave({ strictness: s })}
                className={[
                  'rounded-bw-pill border px-bw-3 py-bw-1 text-bw-sm font-semibold disabled:opacity-50',
                  diner.strictness === s
                    ? 'border-bite bg-bite-light text-bite-dark'
                    : 'border-zinc-200 bg-zinc-50 text-zinc-600',
                ].join(' ')}
              >
                {s.charAt(0).toUpperCase() + s.slice(1)}
              </button>
            ))}
          </div>
          <p className="mt-bw-1 text-bw-xs text-zinc-500">
            Strict also hides dishes whose ingredients nobody has confirmed. Pick it for a serious
            allergy.
          </p>

          <h3 className="mt-bw-4 text-bw-sm font-semibold text-zinc-800">Avoids</h3>
          <Chips
            diner={diner}
            disabled={disabled}
            onRemoveIngredient={(id) => onSave({ remove_avoid_ingredient_ids: [id] })}
            onRemoveTag={(id) => onSave({ remove_avoid_tag_ids: [id] })}
          />
          <IngredientSearch
            dinerName={diner.name}
            added={diner.avoid_ingredient_ids}
            disabled={disabled}
            onAdd={(id) => onSave({ add_avoid_ingredient_ids: [id] })}
          />

          {presets.length > 0 && (
            <label className="mt-bw-3 block text-bw-sm text-zinc-700">
              Or add a whole diet:{' '}
              <select
                value=""
                disabled={disabled}
                data-testid={`diner-${diner.id}-preset`}
                onChange={(e) => {
                  const preset = presets.find((p) => p.slug === e.target.value);
                  if (!preset) return;
                  // Adds to what is there; a preset never removes a rule.
                  onSave({
                    add_avoid_ingredient_ids: preset.avoid_ingredient_ids,
                    add_avoid_tag_ids: preset.avoid_tag_ids,
                  });
                }}
                className="rounded-bw-md border border-zinc-300 px-bw-2 py-bw-1 text-bw-sm"
              >
                <option value="">Choose…</option>
                {presets.map((p) => (
                  <option key={p.slug} value={p.slug}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          <button
            type="button"
            onClick={onRemove}
            disabled={disabled}
            data-testid={`remove-diner-${diner.id}`}
            className="mt-bw-4 text-bw-sm font-semibold text-hide hover:underline disabled:opacity-50"
          >
            Remove {diner.name}
          </button>
        </div>
      )}
    </li>
  );
}

function NameField({
  name,
  disabled,
  onSave,
}: {
  name: string;
  disabled: boolean;
  onSave: (name: string) => void;
}) {
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [name]);
  const changed = draft.trim().length > 0 && draft.trim() !== name;
  return (
    <form
      className="flex gap-bw-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (changed) onSave(draft.trim());
      }}
    >
      <input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        maxLength={DINER_NAME_MAX_LENGTH}
        aria-label="Name"
        className="min-w-0 flex-1 rounded-bw-md border border-zinc-300 px-bw-3 py-bw-1 text-bw-base"
      />
      <button
        type="submit"
        disabled={disabled || !changed}
        className="text-bw-sm font-semibold text-bite disabled:opacity-40"
      >
        Rename
      </button>
    </form>
  );
}

function Chips({
  diner,
  disabled,
  onRemoveIngredient,
  onRemoveTag,
}: {
  diner: Diner;
  disabled: boolean;
  onRemoveIngredient: (id: string) => void;
  onRemoveTag: (id: string) => void;
}) {
  const rows = [
    ...diner.avoid_ingredients.map((i) => ({ ...i, remove: () => onRemoveIngredient(i.id) })),
    ...diner.avoid_tags.map((t) => ({ ...t, remove: () => onRemoveTag(t.id) })),
  ];
  if (rows.length === 0) return <p className="mt-bw-2 text-bw-sm text-zinc-400">Nothing yet.</p>;
  return (
    <div className="mt-bw-2 flex flex-wrap gap-bw-2">
      {rows.map((row) => (
        <span
          key={row.id}
          className="inline-flex items-center gap-bw-2 rounded-bw-pill border border-zinc-200 bg-white py-bw-1 pl-bw-3 pr-bw-2 text-bw-sm text-zinc-800"
        >
          {row.name}
          <button
            type="button"
            onClick={row.remove}
            disabled={disabled}
            aria-label={`Remove ${row.name}`}
            data-testid={`diner-${diner.id}-remove-${row.slug}`}
            className="text-zinc-400 hover:text-bite disabled:opacity-40"
          >
            ✕
          </button>
        </span>
      ))}
    </div>
  );
}

function IngredientSearch({
  dinerName,
  added,
  disabled,
  onAdd,
}: {
  dinerName: string;
  added: string[];
  disabled: boolean;
  onAdd: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<IngredientSearchResult[]>([]);

  useEffect(() => {
    if (query.trim().length === 0) {
      setResults([]);
      return;
    }
    // A slower answer to an earlier query must not replace this one's:
    // "+ add" would then add an ingredient nobody searched for.
    let stale = false;
    const handle = setTimeout(() => {
      searchIngredients(query)
        .then((found) => !stale && setResults(found))
        .catch(() => !stale && setResults([]));
    }, 250);
    return () => {
      stale = true;
      clearTimeout(handle);
    };
  }, [query]);

  return (
    <>
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search an ingredient (e.g. 'peanut')"
        aria-label={`Search ingredients for ${dinerName} to avoid`}
        className="mt-bw-3 w-full rounded-bw-md border border-zinc-300 px-bw-3 py-bw-2 text-bw-base"
      />
      {results.length > 0 && (
        <ul className="mt-bw-2 divide-y divide-zinc-100">
          {results.map((r) => {
            const has = added.includes(r.id);
            return (
              <li key={r.id}>
                <button
                  type="button"
                  disabled={disabled || has}
                  onClick={() => onAdd(r.id)}
                  data-testid={`diner-add-ingredient-${r.slug}`}
                  className="flex w-full items-center justify-between py-bw-2 text-left disabled:opacity-50"
                >
                  <span className="text-bw-base text-zinc-900">{r.name}</span>
                  <span className={['font-semibold', has ? 'text-ok' : 'text-bite'].join(' ')}>
                    {has ? '✓ added' : '+ add'}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
