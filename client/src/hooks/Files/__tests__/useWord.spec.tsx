import { RecoilRoot } from 'recoil';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { ShareContext } from '~/Providers';
import useWord from '../useWord';

const mockToWord = jest.fn();
const mockDownload = jest.fn();
const mockShowToast = jest.fn();
const mockConfig = jest.fn();

jest.mock('~/utils/word/document', () => ({
  toWord: (...args: unknown[]) => mockToWord(...args),
}));
jest.mock('@librechat/chat', () => ({
  ...jest.requireActual('@librechat/chat'),
  triggerDownload: (...args: unknown[]) => mockDownload(...args),
}));
jest.mock('@librechat/client', () => ({
  ...jest.requireActual('@librechat/client'),
  useToastContext: () => ({ showToast: mockShowToast }),
}));
jest.mock('~/data-provider', () => ({
  ...jest.requireActual('~/data-provider'),
  useGetStartupConfig: (options?: { enabled?: boolean }) => mockConfig(options),
}));
jest.mock('~/hooks/useLocalize', () => ({
  __esModule: true,
  default: () => (key: string) => key,
}));

const sections = [{ texts: [{ text: 'سلام' }] }];

function setup(wordExport: unknown, isSharedConvo = false) {
  mockConfig.mockReturnValue({ data: { interface: { wordExport } } });
  return renderHook(() => useWord(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <RecoilRoot>
        <ShareContext.Provider value={{ isSharedConvo }}>{children}</ShareContext.Provider>
      </RecoilRoot>
    ),
  });
}

describe('useWord', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockToWord.mockResolvedValue(new Blob(['docx']));
    URL.createObjectURL = jest.fn(() => 'blob:word');
  });

  it.each([
    [undefined, false],
    [false, false],
    [true, true],
    [{ rtlFont: 'IRANSans' }, true],
  ])('follows the deployment setting %j', (setting, enabled) => {
    expect(setup(setting).result.current.enabled).toBe(enabled);
  });

  it('is off on a public share link and does not ask for the configuration there', () => {
    const { result } = setup(true, true);
    expect(result.current.enabled).toBe(false);
    expect(mockConfig).toHaveBeenCalledWith({ enabled: false });
  });

  it('downloads the document with the configured fonts', async () => {
    const { result } = setup({ rtlFont: 'IRANSans' });
    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.save('پیش\u200Cبینی: a/b', { sections });
    });
    expect(saved).toBe(true);
    expect(mockToWord.mock.calls[0][0]).toMatchObject({
      sections,
      fonts: { rtlFont: 'IRANSans' },
    });
    expect(mockDownload).toHaveBeenCalledWith('blob:word', 'پیش بینی_ a_b.docx');
    expect(result.current.isSaving).toBe(false);
  });

  it('reports a failure and can be tried again', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockToWord.mockRejectedValueOnce(new Error('broken'));
    const { result } = setup(true);
    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.save('a', { sections });
    });
    expect(saved).toBe(false);
    expect(mockDownload).not.toHaveBeenCalled();
    expect(mockShowToast).toHaveBeenCalledWith({ status: 'error', message: 'com_ui_word_error' });
    expect(result.current.isSaving).toBe(false);
    await act(async () => {
      saved = await result.current.save('a', { sections });
    });
    expect(saved).toBe(true);
    log.mockRestore();
  });
});
