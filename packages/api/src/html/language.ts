import { injectBootstrapConfig } from './bootstrap';

const LANGUAGE_BOOTSTRAP_SENTINEL = 'data-librechat-language-config="true"';

export interface ConfiguredLanguageSource {
  defaultLanguage?: string | null;
}

/**
 * Emits the deployment's `interface.defaultLanguage` with the HTML shell.
 *
 * The client picks its language before `/api/config` answers, so a browser that has not
 * chosen one would otherwise paint in its own language first and then switch. Nothing is
 * emitted when the setting is absent, which keeps the browser's language in charge; a user's
 * saved choice outranks this on the client either way.
 */
export const injectLanguageBootstrap = (
  html: string,
  source?: ConfiguredLanguageSource | null,
): string => {
  const language = source?.defaultLanguage?.trim();
  if (!language) {
    return html;
  }

  return injectBootstrapConfig(html, {
    sentinel: LANGUAGE_BOOTSTRAP_SENTINEL,
    values: { defaultLanguage: language },
  });
};
