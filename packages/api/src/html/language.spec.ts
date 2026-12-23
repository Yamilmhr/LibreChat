import { injectLanguageBootstrap } from './language';

const SHELL =
  '<!DOCTYPE html><html><head><title>LibreChat</title></head>' +
  '<body><div id="root"></div><script type="module" src="/assets/index.js"></script></body></html>';

function evaluateBootstrap(html: string): Record<string, unknown> | undefined {
  const scripts = Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi))
    .map((match) => match[1])
    .filter(Boolean);
  return new Function('window', `${scripts.join('\n')}\nreturn window.__LIBRECHAT_CONFIG__;`)(
    {},
  ) as Record<string, unknown> | undefined;
}

describe('injectLanguageBootstrap', () => {
  it('leaves the shell untouched without a configured language', () => {
    expect(injectLanguageBootstrap(SHELL)).toBe(SHELL);
    expect(injectLanguageBootstrap(SHELL, null)).toBe(SHELL);
    expect(injectLanguageBootstrap(SHELL, { defaultLanguage: undefined })).toBe(SHELL);
    expect(injectLanguageBootstrap(SHELL, { defaultLanguage: '  ' })).toBe(SHELL);
  });

  it('emits the configured language ahead of the app scripts', () => {
    const html = injectLanguageBootstrap(SHELL, { defaultLanguage: 'en' });
    expect(evaluateBootstrap(html)).toEqual({ defaultLanguage: 'en' });
    expect(html.indexOf('defaultLanguage')).toBeLessThan(html.indexOf('/assets/index.js'));
  });

  it('injects once when the shell passes through twice', () => {
    const once = injectLanguageBootstrap(SHELL, { defaultLanguage: 'fa' });
    expect(injectLanguageBootstrap(once, { defaultLanguage: 'fa' })).toBe(once);
  });
});
