'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createCity } from '../../../lib/cities';
import { AdminError, friendlyAdminError } from '../../../lib/admin/shared';

const EMPTY_FORM = { name: '', region: '', country: 'US' };

const REGION_PLACEHOLDER: Record<string, string> = {
  US: 'State (Utah or UT)',
  BR: 'State (São Paulo or SP)',
};

export function CityCreateForm() {
  const router = useRouter();
  const [form, setForm] = useState(EMPTY_FORM);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    try {
      await createCity({
        name: form.name.trim(),
        region: form.region.trim(),
        country: form.country,
      });
      // Keep the country: PA, SC and others are states in both countries.
      setForm({ ...EMPTY_FORM, country: form.country });
      router.refresh();
    } catch (err) {
      setError(createCityErrorCopy(err));
    } finally {
      setCreating(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void onCreate(e)}
      data-testid="city-create-form"
      className="mt-bw-4 grid gap-bw-2 rounded-bw-lg border border-zinc-200 bg-zinc-50 p-bw-3 text-bw-sm sm:grid-cols-4"
    >
      <input
        value={form.name}
        onChange={(e) => setForm({ ...form, name: e.target.value })}
        placeholder="City (Salt Lake City)"
        required
        data-testid="city-new-name"
        className="rounded-bw-md border border-zinc-300 px-bw-2 py-bw-1"
      />
      <input
        value={form.region}
        onChange={(e) => setForm({ ...form, region: e.target.value })}
        placeholder={REGION_PLACEHOLDER[form.country]}
        required
        data-testid="city-new-region"
        className="rounded-bw-md border border-zinc-300 px-bw-2 py-bw-1"
      />
      <select
        value={form.country}
        onChange={(e) => setForm({ ...form, country: e.target.value })}
        aria-label="Country"
        data-testid="city-new-country"
        className="rounded-bw-md border border-zinc-300 px-bw-2 py-bw-1"
      >
        <option value="US">United States</option>
        <option value="BR">Brazil</option>
      </select>
      <button
        type="submit"
        disabled={creating}
        data-testid="city-create"
        className="rounded-bw-md bg-bite px-bw-3 py-bw-1 font-semibold text-white disabled:opacity-50"
      >
        {creating ? 'Adding…' : 'Add city'}
      </button>
      {error && (
        <p data-testid="city-create-error" className="text-red-700 sm:col-span-4">
          {error}
        </p>
      )}
    </form>
  );
}

function createCityErrorCopy(err: unknown): string {
  if (err instanceof AdminError && err.code === 'city_exists') {
    const city = err.body?.city as { name?: string; slug?: string } | undefined;
    return `Already covered as ${city?.name ?? 'that city'} (${city?.slug ?? '?'}).`;
  }
  if (err instanceof AdminError && err.status === 422 && err.code) return err.code;
  return friendlyAdminError(err);
}
