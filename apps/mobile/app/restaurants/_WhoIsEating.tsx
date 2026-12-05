import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { colors, fontSize, radius, space } from '@biteworthy/ui-tokens';
import { DINER_ME } from '@biteworthy/filter-engine';
import type { Diner } from '../../lib/api/diners';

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
  return (
    <View style={styles.box} testID="who-is-eating">
      <Text style={styles.title}>Who&rsquo;s eating?</Text>
      <View style={styles.row}>
        {people.map((p) => {
          const selected = selection.includes(p.id);
          // The last one picked stays picked: an empty table would read
          // as "no filter".
          const disabled = loading || (selected && selection.length === 1);
          return (
            <Pressable
              key={p.id}
              testID={`diner-chip-${p.id}`}
              accessibilityRole="button"
              accessibilityLabel={`${p.name}, ${selected ? 'eating' : 'not eating'}`}
              accessibilityState={{ selected, disabled }}
              onPress={() => {
                if (!disabled) onToggle(p.id);
              }}
              style={[styles.chip, selected && styles.chipSelected]}
            >
              <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                {selected ? '✓ ' : ''}
                {p.name}
              </Text>
            </Pressable>
          );
        })}
        <Pressable
          testID="edit-diners-link"
          accessibilityRole="button"
          onPress={() => router.push('/settings/diners')}
        >
          <Text style={styles.link}>
            {diners.length === 0 ? '+ Add family or a friend' : 'Edit'}
          </Text>
        </Pressable>
      </View>
      {selection.length > 1 && !loading ? (
        <Text style={styles.hint} testID="who-is-eating-hint">
          Showing only what everyone picked can eat.
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: space['3'],
    gap: space['2'],
  },
  title: {
    color: colors.textMuted,
    fontSize: fontSize.sm,
    fontWeight: '600',
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space['2'],
  },
  chip: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    paddingHorizontal: space['3'],
    paddingVertical: space['1'],
  },
  chipSelected: {
    borderColor: colors.bite,
    backgroundColor: colors.biteLight,
  },
  chipText: {
    color: colors.textMuted,
    fontSize: fontSize.sm,
    fontWeight: '600',
  },
  chipTextSelected: {
    color: colors.biteDark,
  },
  link: {
    color: colors.bite,
    fontSize: fontSize.sm,
    fontWeight: '600',
  },
  hint: {
    color: colors.textMuted,
    fontSize: fontSize.xs,
  },
});
