import Cookies from 'js-cookie';
import { getDefaultLanguage } from './default';
import { detectInitialLanguage } from './i18n';

const setNavigatorLanguage = (language: string) =>
  jest.spyOn(window.navigator, 'language', 'get').mockReturnValue(language);

describe('default language', () => {
  afterEach(() => {
    delete window.__LIBRECHAT_CONFIG__;
    localStorage.clear();
    Cookies.remove('lang');
    jest.restoreAllMocks();
  });

  it('follows the browser when the deployment names no language', () => {
    setNavigatorLanguage('fa-IR');
    expect(getDefaultLanguage()).toBe('fa-IR');
    expect(detectInitialLanguage()).toBe('fa');
  });

  it("prefers the deployment's language over the browser's", () => {
    setNavigatorLanguage('fa-IR');
    window.__LIBRECHAT_CONFIG__ = { defaultLanguage: 'en' };
    expect(getDefaultLanguage()).toBe('en');
    expect(detectInitialLanguage()).toBe('en');
  });

  it("keeps a user's saved choice over the deployment's language", () => {
    window.__LIBRECHAT_CONFIG__ = { defaultLanguage: 'en' };
    localStorage.setItem('lang', JSON.stringify('fa-IR'));
    expect(detectInitialLanguage()).toBe('fa');

    localStorage.clear();
    Cookies.set('lang', 'fa-IR');
    expect(detectInitialLanguage()).toBe('fa');
  });
});
