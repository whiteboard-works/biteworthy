import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router } from 'expo-router';
import type { DietaryPreset, Strictness } from '@biteworthy/filter-engine';
import { colors, fontSize, radius, space } from '@biteworthy/ui-tokens';
import { getJwt } from '../../lib/auth';
import {
  createDiner,
  deleteDiner,
  DinerError,
  DINER_NAME_MAX_LENGTH,
  fetchDiners,
  updateDiner,
  type Diner,
  type DinerPatch,
} from '../../lib/api/diners';
import {
  fetchDietaryProfiles,
  searchIngredients,
  type IngredientSearchResult,
} from '../../lib/api/onboarding';
import { fetchDisclaimerAccepted, ProfileError } from '../../lib/api/profile';

const LOGIN_BOUNCE = '/login?next=%2Fsettings%2Fdiners' as const;
const STRICTNESSES: Strictness[] = ['relaxed', 'balanced', 'strict'];

/**
 * Settings → People you order for. A spouse, the kids, a friend — each
 * with their own avoid list and strictness, saved on this account only.
 * On a menu, "Who's eating?" filters for whoever is picked.
 *
 * Every edit sends only the change (`add_avoid_*` / `remove_avoid_*`),
 * never the list this screen loaded: the same diner can be open on
 * another device, and a whole-list save from here would erase an
 * allergen added there.
 */
export default function DinersSettingsScreen() {
  const [jwt, setJwt] = useState<string | null>(null);
  const [diners, setDiners] = useState<Diner[] | null>(null);
  const [max, setMax] = useState(10);
  // Legal E1 — offered only once the allergen disclaimer is accepted.
  const [disclaimerAccepted, setDisclaimerAccepted] = useState<boolean | null>(null);
  const [presets, setPresets] = useState<DietaryPreset[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newLink, setNewLink] = useState('');

  useEffect(() => {
    let cancelled = false;
    const bounce = (e: unknown) =>
      (e instanceof DinerError || e instanceof ProfileError) && e.status === 401;
    getJwt()
      .then(async (token) => {
        if (cancelled) return;
        if (!token) {
          router.replace(LOGIN_BOUNCE);
          return;
        }
        setJwt(token);
        const [list, accepted] = await Promise.all([
          fetchDiners(token),
          fetchDisclaimerAccepted(token),
        ]);
        if (cancelled) return;
        setDiners(list.diners);
        setMax(list.max);
        setDisclaimerAccepted(accepted);
      })
      .catch((e) => {
        if (cancelled) return;
        // A stored-but-stale token is the signed-out case, not a dead end.
        if (bounce(e)) router.replace(LOGIN_BOUNCE);
        else setError((e as Error).message);
      });
    // Diets are optional sugar — a failed load just hides the row.
    fetchDietaryProfiles()
      .then((p) => !cancelled && setPresets(p))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Run one write, then fold its result into the list.
  const run = async (work: (token: string) => Promise<(current: Diner[]) => Diner[]>) => {
    if (!jwt) return;
    try {
      setBusy(true);
      setError(null);
      const apply = await work(jwt);
      setDiners((current) => apply(current ?? []));
    } catch (e) {
      if (e instanceof DinerError && e.status === 401) router.replace(LOGIN_BOUNCE);
      else setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const add = () => {
    const name = newName.trim();
    if (!name) return;
    void run(async (token) => {
      const link = newLink.trim();
      const created = link
        ? await createDiner(name, token, { shareLink: link })
        : await createDiner(name, token);
      setNewName('');
      setNewLink('');
      setOpenId(created.id);
      return (current) => [...current, created];
    });
  };

  const save = (id: string, patch: DinerPatch) =>
    run(async (token) => {
      const updated = await updateDiner(id, patch, token);
      return (current) => current.map((d) => (d.id === id ? updated : d));
    });

  const remove = (diner: Diner) => {
    Alert.alert(`Remove ${diner.name}?`, 'This deletes what you saved about what they avoid.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () =>
          void run(async (token) => {
            await deleteDiner(diner.id, token);
            return (current) => current.filter((d) => d.id !== diner.id);
          }),
      },
    ]);
  };

  const loading = diners === null || disclaimerAccepted === null;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.headline}>People you order for</Text>
      <Text style={styles.body}>
        Add your family or a friend, each with what they avoid. On any menu, tap who&rsquo;s eating
        to see only what they can have. Saved to your account only: they are never shared, and
        nobody can search for them.
      </Text>

      {error ? (
        <Text style={styles.error} testID="diners-error">
          {error}
        </Text>
      ) : null}

      {loading && !error ? <ActivityIndicator testID="diners-loading" color={colors.bite} /> : null}

      {!loading && !disclaimerAccepted ? (
        <Pressable
          testID="diners-needs-disclaimer"
          accessibilityRole="button"
          onPress={() => router.push('/onboarding')}
        >
          <Text style={styles.body}>
            <Text style={styles.link}>Finish setting up your own profile</Text> first. It includes
            the allergen disclaimer, which applies to everyone you order for.
          </Text>
        </Pressable>
      ) : null}

      {!loading && disclaimerAccepted ? (
        <>
          {(diners ?? []).map((diner) => (
            <DinerCard
              key={diner.id}
              diner={diner}
              presets={presets}
              open={openId === diner.id}
              disabled={busy}
              error={openId === diner.id ? error : null}
              onToggle={() => setOpenId(openId === diner.id ? null : diner.id)}
              onSave={(patch) => void save(diner.id, patch)}
              onRemove={() => remove(diner)}
            />
          ))}
          {diners?.length === 0 ? <Text style={styles.muted}>Nobody yet.</Text> : null}

          {(diners?.length ?? 0) >= max ? (
            <Text style={styles.muted} testID="diners-at-cap">
              You&rsquo;ve saved {max}, which is the most an account can hold.
            </Text>
          ) : (
            <View>
              <View style={styles.addRow}>
                <TextInput
                  testID="new-diner-name"
                  accessibilityLabel="New diner name"
                  value={newName}
                  onChangeText={setNewName}
                  maxLength={DINER_NAME_MAX_LENGTH}
                  placeholder="Name (e.g. Max)"
                  style={[styles.input, styles.grow]}
                />
                <Pressable
                  testID="add-diner"
                  accessibilityRole="button"
                  accessibilityLabel="Add diner"
                  accessibilityState={{ disabled: busy || newName.trim().length === 0 }}
                  disabled={busy || newName.trim().length === 0}
                  onPress={add}
                  style={[styles.primary, (busy || newName.trim().length === 0) && styles.dim]}
                >
                  <Text style={styles.primaryText}>Add</Text>
                </Pressable>
              </View>
              <TextInput
                testID="new-diner-link"
                accessibilityLabel="Their BiteWorthy link (optional)"
                value={newLink}
                onChangeText={setNewLink}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="Their BiteWorthy link (optional)"
                style={[styles.input, styles.linkInput]}
              />
              <Text style={styles.fine}>
                If they sent you a filter link from BiteWorthy, paste it to bring in what they avoid
                instead of typing it. You can change it afterwards; their own account is not linked
                or told.
              </Text>
            </View>
          )}
          <Text style={styles.fine}>
            A filter, not a guarantee. Always confirm with the restaurant before ordering for
            someone with a serious allergy.
          </Text>
        </>
      ) : null}
    </ScrollView>
  );
}

function DinerCard({
  diner,
  presets,
  open,
  disabled,
  error,
  onToggle,
  onSave,
  onRemove,
}: {
  diner: Diner;
  presets: DietaryPreset[];
  open: boolean;
  disabled: boolean;
  /** Why the last save on this card was refused; shown here, where it was made. */
  error: string | null;
  onToggle: () => void;
  onSave: (patch: DinerPatch) => void;
  onRemove: () => void;
}) {
  const avoidCount = diner.avoid_ingredient_ids.length + diner.avoid_tag_ids.length;
  const [name, setName] = useState(diner.name);
  useEffect(() => setName(diner.name), [diner.name]);
  const renamed = name.trim().length > 0 && name.trim() !== diner.name;
  const avoids = [
    ...diner.avoid_ingredients.map((i) => ({
      ...i,
      remove: () => onSave({ remove_avoid_ingredient_ids: [i.id] }),
    })),
    ...diner.avoid_tags.map((t) => ({
      ...t,
      remove: () => onSave({ remove_avoid_tag_ids: [t.id] }),
    })),
  ];

  return (
    <View style={styles.card} testID={`diner-${diner.id}`}>
      <View style={styles.cardHeader}>
        <View style={styles.grow}>
          <Text style={styles.cardName}>{diner.name}</Text>
          <Text style={styles.muted}>
            {avoidCount === 0 ? 'Avoids nothing yet' : `Avoids ${avoidCount}`} · {diner.strictness}
          </Text>
        </View>
        <Pressable
          testID={`edit-diner-${diner.id}`}
          accessibilityRole="button"
          accessibilityLabel={`${open ? 'Done editing' : 'Edit'} ${diner.name}`}
          accessibilityState={{ expanded: open }}
          onPress={onToggle}
        >
          <Text style={styles.link}>{open ? 'Done' : 'Edit'}</Text>
        </Pressable>
      </View>

      {open ? (
        <View style={styles.cardBody}>
          {error ? (
            <Text style={styles.error} testID={`diner-${diner.id}-error`}>
              {error}
            </Text>
          ) : null}
          <View style={styles.addRow}>
            <TextInput
              testID={`diner-${diner.id}-name`}
              accessibilityLabel="Name"
              value={name}
              onChangeText={setName}
              maxLength={DINER_NAME_MAX_LENGTH}
              style={[styles.input, styles.grow]}
            />
            <Pressable
              testID={`diner-${diner.id}-rename`}
              accessibilityRole="button"
              accessibilityState={{ disabled: disabled || !renamed }}
              disabled={disabled || !renamed}
              onPress={() => onSave({ name: name.trim() })}
            >
              <Text style={[styles.link, (disabled || !renamed) && styles.dim]}>Rename</Text>
            </Pressable>
          </View>

          <Text style={styles.label}>Strictness</Text>
          <View style={styles.chips}>
            {STRICTNESSES.map((s) => {
              const selected = diner.strictness === s;
              return (
                <Pressable
                  key={s}
                  testID={`diner-${diner.id}-strictness-${s}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected, disabled }}
                  disabled={disabled}
                  onPress={() => {
                    if (!selected) onSave({ strictness: s });
                  }}
                  style={[styles.pill, selected && styles.pillSelected]}
                >
                  <Text style={[styles.pillText, selected && styles.pillTextSelected]}>
                    {s.charAt(0).toUpperCase() + s.slice(1)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.fine}>
            Strict also hides dishes whose ingredients nobody has confirmed. Pick it for a serious
            allergy.
          </Text>

          <Text style={styles.label}>Avoids</Text>
          {avoids.length === 0 ? <Text style={styles.muted}>Nothing yet.</Text> : null}
          <View style={styles.chips}>
            {avoids.map((row) => (
              <Pressable
                key={row.id}
                testID={`diner-${diner.id}-remove-${row.slug}`}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${row.name}`}
                accessibilityState={{ disabled }}
                disabled={disabled}
                onPress={row.remove}
                style={styles.pill}
              >
                <Text style={styles.pillText}>{row.name} ✕</Text>
              </Pressable>
            ))}
          </View>

          <IngredientSearch
            dinerName={diner.name}
            added={diner.avoid_ingredient_ids}
            disabled={disabled}
            onAdd={(id) => onSave({ add_avoid_ingredient_ids: [id] })}
          />

          {presets.length > 0 ? (
            <>
              <Text style={styles.label}>Or add a whole diet</Text>
              <View style={styles.chips}>
                {presets.map((p) => (
                  <Pressable
                    key={p.slug}
                    testID={`diner-${diner.id}-preset-${p.slug}`}
                    accessibilityRole="button"
                    accessibilityLabel={`Add ${p.name} to ${diner.name}`}
                    accessibilityState={{ disabled }}
                    disabled={disabled}
                    // Adds to what is there; a diet never removes a rule.
                    onPress={() =>
                      onSave({
                        add_avoid_ingredient_ids: p.avoid_ingredient_ids,
                        add_avoid_tag_ids: p.avoid_tag_ids,
                      })
                    }
                    style={styles.pill}
                  >
                    <Text style={styles.pillText}>+ {p.name}</Text>
                  </Pressable>
                ))}
              </View>
            </>
          ) : null}

          <Pressable
            testID={`remove-diner-${diner.id}`}
            accessibilityRole="button"
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={onRemove}
          >
            <Text style={styles.danger}>Remove {diner.name}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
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
      <TextInput
        testID="diner-ingredient-search"
        accessibilityLabel={`Search ingredients for ${dinerName} to avoid`}
        value={query}
        onChangeText={setQuery}
        placeholder="Search an ingredient (e.g. peanut)"
        autoCapitalize="none"
        style={styles.input}
      />
      {results.map((r) => {
        const has = added.includes(r.id);
        return (
          <Pressable
            key={r.id}
            testID={`diner-add-ingredient-${r.slug}`}
            accessibilityRole="button"
            accessibilityLabel={has ? `${r.name}, added` : `Add ${r.name}`}
            accessibilityState={{ disabled: disabled || has }}
            disabled={disabled || has}
            onPress={() => onAdd(r.id)}
            style={styles.result}
          >
            <Text style={styles.resultName}>{r.name}</Text>
            <Text style={has ? styles.added : styles.link}>{has ? '✓ added' : '+ add'}</Text>
          </Pressable>
        );
      })}
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  content: {
    paddingTop: 80,
    paddingBottom: space['12'],
    paddingHorizontal: space['6'],
    gap: space['3'],
  },
  headline: { fontSize: fontSize['2xl'], fontWeight: '700', color: colors.text },
  body: { fontSize: fontSize.base, color: colors.textMuted },
  muted: { fontSize: fontSize.sm, color: colors.textMuted },
  fine: { fontSize: fontSize.xs, color: colors.textMuted },
  label: { marginTop: space['3'], fontSize: fontSize.sm, fontWeight: '600', color: colors.text },
  error: { fontSize: fontSize.sm, color: colors.danger },
  link: { fontSize: fontSize.sm, fontWeight: '600', color: colors.bite },
  danger: { marginTop: space['3'], fontSize: fontSize.sm, fontWeight: '600', color: colors.danger },
  added: { fontSize: fontSize.sm, fontWeight: '600', color: colors.ok },
  dim: { opacity: 0.5 },
  grow: { flex: 1 },
  card: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: space['3'],
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: space['3'] },
  cardName: { fontSize: fontSize.base, fontWeight: '700', color: colors.text },
  cardBody: {
    marginTop: space['3'],
    paddingTop: space['3'],
    borderTopWidth: 1,
    borderTopColor: colors.border,
    gap: space['2'],
  },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: space['2'] },
  linkInput: { marginTop: space['2'], marginBottom: space['1'] },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    padding: space['3'],
    fontSize: fontSize.base,
    color: colors.text,
  },
  primary: {
    backgroundColor: colors.bite,
    paddingVertical: space['3'],
    paddingHorizontal: space['4'],
    borderRadius: 12,
    alignItems: 'center',
  },
  primaryText: { color: colors.bg, fontWeight: '700', fontSize: fontSize.base },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space['2'] },
  pill: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    backgroundColor: colors.bgAlt,
    paddingHorizontal: space['3'],
    paddingVertical: space['1'],
  },
  pillSelected: { borderColor: colors.bite, backgroundColor: colors.biteLight },
  pillText: { color: colors.textMuted, fontSize: fontSize.sm, fontWeight: '600' },
  pillTextSelected: { color: colors.biteDark },
  result: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: space['2'],
  },
  resultName: { fontSize: fontSize.base, color: colors.text },
});
