/** The browser's own language, or English where there is no browser. */
export function getNavigatorLanguage(): string {
  if (typeof navigator === 'undefined') {
    return 'en';
  }

  return navigator.language || navigator.languages?.[0] || 'en';
}

/** The deployment's `interface.defaultLanguage` from the HTML shell, else the browser's
 *  language: what a browser that has not chosen a language starts in. */
export function getDefaultLanguage(): string {
  const configured =
    typeof window === 'undefined' ? undefined : window.__LIBRECHAT_CONFIG__?.defaultLanguage;
  return configured || getNavigatorLanguage();
}
