import type { SettingEntry, SettingsContextValue } from '../types';
import { filterSettings, matchesQuery } from '../search';

describe('matchesQuery', () => {
  const haystack = { label: 'Theme', keywords: ['dark', 'light', 'appearance'] };

  it('matches the label case-insensitively', () => {
    expect(matchesQuery('the', haystack)).toBe(true);
    expect(matchesQuery('THEME', haystack)).toBe(true);
  });

  it('matches a keyword synonym', () => {
    expect(matchesQuery('dark', haystack)).toBe(true);
  });

  it('returns false when nothing matches', () => {
    expect(matchesQuery('zzz', haystack)).toBe(false);
  });

  it('matches everything on empty query', () => {
    expect(matchesQuery('', haystack)).toBe(true);
    expect(matchesQuery('   ', haystack)).toBe(true);
  });

  it('ignores accents and surrounding spaces', () => {
    expect(matchesQuery(' théme ', haystack)).toBe(true);
  });

  it('finds words in any order, across the name and the keywords', () => {
    expect(matchesQuery('dark theme', haystack)).toBe(true);
    expect(matchesQuery('dark zzz', haystack)).toBe(false);
  });

  it.each([
    ['Arabic yeh and kaf', 'يك كليد'],
    ['Persian digits', '۲۰'],
    ['Arabic digits', '٢٠'],
    ['no joiner', 'میشود'],
    ['the joiner', 'می\u200cشود'],
  ])('matches Persian text typed with %s', (_, query) => {
    expect(matchesQuery(query, { label: 'یک کلید', keywords: ['می\u200cشود', '20'] })).toBe(true);
  });
});

describe('filterSettings', () => {
  const entry = (id: string, section: SettingEntry['section'], show = true) =>
    ({
      id,
      tab: 'account',
      section,
      labelKey: id,
      show: () => show,
      Component: () => null,
    }) as unknown as SettingEntry;
  const names: Record<string, string> = {
    com_ui_settings_section_billing: 'صورتحساب',
    com_ui_settings_section_profile: 'Profile',
  };

  it('lists what a section holds when its heading is searched, minus what is hidden', () => {
    const found = filterSettings(
      [entry('topUp', 'billing'), entry('review', 'billing', false), entry('name', 'profile')],
      'صورتحساب',
      {} as SettingsContextValue,
      (key) => names[key] ?? key,
    );
    expect(found.map((result) => result.entry.id)).toEqual(['topUp']);
  });
});
