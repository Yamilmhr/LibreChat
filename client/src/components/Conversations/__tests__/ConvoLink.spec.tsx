import React from 'react';
import { act, render, screen, fireEvent } from '@testing-library/react';
import ConvoLink from '../ConvoLink';

const mockLocalize = (key: string, options?: Record<string, unknown>) => {
  if (key === 'com_ui_untitled') {
    return 'Untitled';
  }
  if (key === 'com_ui_conversation_label') {
    return `${options?.title} conversation`;
  }
  if (key === 'com_ui_conversation_label_shared') {
    return `${options?.title} shared conversation`;
  }
  return key;
};

const baseProps = {
  isActiveConvo: false,
  isPopoverActive: false,
  isHovered: false,
  isSharedBadgeVisible: false,
  isUnseen: false,
  isGenerating: false,
  title: 'Example title',
  onRename: jest.fn(),
  isSmallScreen: false,
  localize: mockLocalize as unknown as React.ComponentProps<typeof ConvoLink>['localize'],
};

const mockMatchMedia = (reduced: boolean) => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: jest.fn().mockImplementation((query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? reduced : false,
      media: query,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      addListener: jest.fn(),
      removeListener: jest.fn(),
    })),
  });
};

function stubTitleWidths(viewportWidth: number, textWidth: number) {
  return jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const isText = this.classList.contains('inline-block');
    const isViewport = this.classList.contains('whitespace-nowrap');
    let width = 0;
    if (isText) {
      width = textWidth;
    } else if (isViewport) {
      width = viewportWidth;
    }
    return {
      width,
      height: 20,
      top: 0,
      left: 0,
      right: width,
      bottom: 20,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect;
  });
}

describe('ConvoLink', () => {
  beforeEach(() => {
    mockMatchMedia(false);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    ['null', null],
    ['empty string', ''],
    ['spaces only', '   '],
    ['tabs and newlines', '\t \n '],
  ])('falls back to Untitled for %s in text and aria-label', (_label, title) => {
    render(
      <ConvoLink {...baseProps} title={title}>
        <span data-testid="icon" />
      </ConvoLink>,
    );

    const button = screen.getByRole('button', { name: 'Untitled conversation' });
    expect(button).toHaveTextContent('Untitled');
  });

  it('animates overflowing hovered titles via synced WAAPI transform and fade opacity with zero rAF loop or dataset mutations', () => {
    const rectSpy = stubTitleWidths(120, 260);
    const rafSpy = jest.spyOn(window, 'requestAnimationFrame');
    const cancelText = jest.fn();
    const cancelFade = jest.fn();
    const animateCalls: Array<{
      el: HTMLElement;
      keyframes: Keyframe[];
      options: KeyframeAnimationOptions;
    }> = [];

    const originalAnimate = HTMLElement.prototype.animate;
    HTMLElement.prototype.animate = jest.fn(function (
      this: HTMLElement,
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions,
    ) {
      const isText = this.classList.contains('inline-block');
      animateCalls.push({
        el: this,
        keyframes: (keyframes as Keyframe[]) ?? [],
        options: (options as KeyframeAnimationOptions) ?? {},
      });
      return { cancel: isText ? cancelText : cancelFade } as unknown as Animation;
    }) as typeof HTMLElement.prototype.animate;

    try {
      const { rerender, unmount } = render(
        <ConvoLink {...baseProps} isHovered={true} title="A very long overflowing title">
          <span />
        </ConvoLink>,
      );

      expect(animateCalls).toHaveLength(2);
      expect(animateCalls[0].el.classList.contains('inline-block')).toBe(true);
      expect(animateCalls[0].keyframes[1]).toEqual(
        expect.objectContaining({ transform: 'translateX(-140px)' }),
      );
      expect(animateCalls[1].el.getAttribute('aria-hidden')).toBe('true');
      expect(animateCalls[1].keyframes[0]).toEqual({ opacity: 1, offset: 0 });
      expect(animateCalls[1].keyframes.some((frame) => frame.opacity === 0)).toBe(true);
      expect(animateCalls[1].options).toEqual(animateCalls[0].options);

      // No rAF polling loop and no data-title-revealed DOM attribute writes.
      expect(rafSpy).not.toHaveBeenCalled();
      const viewport = animateCalls[0].el.parentElement as HTMLElement;
      expect(viewport.dataset.titleRevealed).toBeUndefined();

      rerender(
        <ConvoLink {...baseProps} isHovered={false} title="A very long overflowing title">
          <span />
        </ConvoLink>,
      );
      expect(cancelText).toHaveBeenCalled();
      expect(cancelFade).toHaveBeenCalled();

      unmount();
    } finally {
      HTMLElement.prototype.animate = originalAnimate;
      rectSpy.mockRestore();
    }
  });

  describe('title card', () => {
    const title = 'A long title the row cuts short';
    const setup = (props = {}) =>
      render(
        <ConvoLink {...baseProps} title={title} updatedAt="2026-03-04T10:20:00.000Z" {...props}>
          <span />
        </ConvoLink>,
      );
    const hover = () => {
      fireEvent.pointerEnter(screen.getByRole('button'), { pointerType: 'mouse' });
      act(() => jest.advanceTimersByTime(600));
    };
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('shows the full title and when the chat last changed', () => {
      stubTitleWidths(120, 260);
      setup();
      hover();
      expect(screen.getAllByText(title)).toHaveLength(2);
      expect(document.querySelector('time')).toHaveAttribute(
        'datetime',
        '2026-03-04T10:20:00.000Z',
      );
    });

    it('stays away from a title that fits', () => {
      stubTitleWidths(200, 120);
      setup();
      hover();
      expect(screen.getAllByText(title)).toHaveLength(1);
    });

    it('gives way to the menu of the row, and does not come back when it closes', () => {
      stubTitleWidths(120, 260);
      const row = (isPopoverActive: boolean) => (
        <ConvoLink {...baseProps} title={title} isPopoverActive={isPopoverActive}>
          <span />
        </ConvoLink>
      );
      const { rerender } = render(row(false));
      hover();
      expect(screen.getAllByText(title)).toHaveLength(2);
      rerender(row(true));
      expect(screen.getAllByText(title)).toHaveLength(1);
      rerender(row(false));
      act(() => jest.advanceTimersByTime(600));
      expect(screen.getAllByText(title)).toHaveLength(1);
    });
  });

  it('skips marquee animation under prefers-reduced-motion', () => {
    mockMatchMedia(true);
    const rectSpy = stubTitleWidths(120, 260);
    const animateMock = jest.fn();
    const originalAnimate = HTMLElement.prototype.animate;
    HTMLElement.prototype.animate = animateMock as unknown as typeof HTMLElement.prototype.animate;

    try {
      render(
        <ConvoLink {...baseProps} isHovered={true} title="Long title under reduced motion">
          <span />
        </ConvoLink>,
      );

      expect(animateMock).not.toHaveBeenCalled();
    } finally {
      HTMLElement.prototype.animate = originalAnimate;
      rectSpy.mockRestore();
    }
  });

  it('triggers rename on desktop double-click without bubbling', () => {
    const onRename = jest.fn();
    render(
      <ConvoLink {...baseProps} onRename={onRename} title="Double click me">
        <span />
      </ConvoLink>,
    );
    const titleText = screen.getByText('Double click me');
    fireEvent.doubleClick(titleText.parentElement as HTMLElement);
    expect(onRename).toHaveBeenCalledTimes(1);
  });
});
