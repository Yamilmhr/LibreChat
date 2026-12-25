import type { SettingEntry, SettingsContextValue } from './types';
import { score } from '~/components/Nav/Palette/match';
import { TABS } from './types';

interface Haystack {
  label: string;
  /** The heading the setting sits under, so searching for a section lists what is in it. */
  section?: string;
  keywords?: string[];
}

/** Whether every word of the query is in the setting's name, its section or its keywords. */
export function matchesQuery(query: string, { label, section = '', keywords = [] }: Haystack) {
  return score([label, section, ...keywords].join(' '), query) > 0;
}

export interface SearchResult {
  entry: SettingEntry;
  label: string;
}

export function filterSettings(
  entries: SettingEntry[],
  query: string,
  ctx: SettingsContextValue,
  localize: (key: SettingEntry['labelKey']) => string,
): SearchResult[] {
  const results: SearchResult[] = [];
  for (const entry of entries) {
    if (entry.show && !entry.show(ctx)) {
      continue;
    }
    const label = localize(entry.labelKey);
    const section = TABS.find((tab) => tab.id === entry.tab)?.sections.find(
      ({ id }) => id === entry.section,
    );
    const haystack = {
      label,
      section: section && localize(section.labelKey),
      keywords: entry.keywords,
    };
    if (matchesQuery(query, haystack)) {
      results.push({ entry, label });
    }
  }
  return results;
}
