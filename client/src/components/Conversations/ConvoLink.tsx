import React, { useCallback, useEffect, useRef, useState } from 'react';
import { HoverCard, HoverCardTrigger } from '@librechat/client';
import type { TOptions } from 'i18next';
import type { TranslationKeys } from '~/hooks/useLocalize';
import { isRtlElement } from '~/hooks/Nav/useDirection';
import TitleCard from './TitleCard';
import { cn } from '~/utils';

interface ConvoLinkProps {
  isActiveConvo: boolean;
  isPopoverActive: boolean;
  isHovered: boolean;
  isSharedBadgeVisible: boolean;
  isUnseen: boolean;
  /** The avatar's ring is decorative, so the label carries the running state. */
  isGenerating?: boolean;
  title: string | null;
  subtitle?: string;
  /** When the chat last changed, shown with the full title of one too long for the row. */
  updatedAt?: string;
  /** Lays the link out as the body of a workspace page row. */
  tile?: boolean;
  onRename: () => void;
  isSmallScreen: boolean;
  localize: (key: TranslationKeys, options?: TOptions) => string;
  /** Shortcuts the row responds to, declared on the element that takes focus so
   *  assistive tech announces them when the user arrives here. */
  keyShortcuts?: string;
  /** Id of text that adds context the title does not carry, such as the chat's project. */
  describedBy?: string;
  children: React.ReactNode;
}

const TITLE_SPEED_PX_PER_SECOND = 30;
const TITLE_START_DELAY_MS = 600;
const TITLE_HOLD_MS = 2000;
const TITLE_REVEAL_MS = 800;
const OVERFLOW_TOLERANCE_PX = 1;
const PREVIEW_DELAY_MS = 500;

/** Legacy engines expose only `addListener` on MediaQueryList. */
const observeMediaQuery = (query: MediaQueryList, onChange: () => void) => {
  if (typeof query.addEventListener === 'function') {
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }

  query.addListener(onChange);
  return () => query.removeListener(onChange);
};

/** How much of the row lies after its link: the menu button and any badges, which a card placed
 *  beside the link must not cover. */
const trailingWidth = (title: HTMLElement | null) => {
  const link = title?.closest('[data-conversation-link]');
  const row = link?.closest('[data-conversation-id]');
  if (!link || !row) {
    return 0;
  }
  const [inner, outer] = [link.getBoundingClientRect(), row.getBoundingClientRect()];
  return Math.max(0, isRtlElement(link) ? inner.left - outer.left : outer.right - inner.right);
};

const ConvoLink: React.FC<ConvoLinkProps> = ({
  isActiveConvo,
  isPopoverActive,
  isHovered,
  isSharedBadgeVisible,
  isUnseen,
  isGenerating = false,
  title,
  subtitle,
  updatedAt,
  tile = false,
  onRename,
  isSmallScreen,
  localize,
  keyShortcuts,
  describedBy,
  children,
}) => {
  const [preview, setPreview] = useState(false);
  const [clearance, setClearance] = useState(0);
  /** Dropped rather than only hidden: a card kept behind the menu would come back when it closes. */
  if (preview && isPopoverActive) {
    setPreview(false);
  }
  const [isOverflowing, setIsOverflowing] = useState(false);
  const titleRef = useRef<HTMLSpanElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const fadeRef = useRef<HTMLSpanElement>(null);
  const displayTitle = title?.trim() || localize('com_ui_untitled');

  const hasTitleOverflow = useCallback(() => {
    const viewport = titleRef.current;
    const text = textRef.current;
    if (!viewport || !text) {
      return false;
    }
    return (
      text.getBoundingClientRect().width - viewport.getBoundingClientRect().width >
      OVERFLOW_TOLERANCE_PX
    );
  }, []);

  useEffect(() => {
    const viewport = titleRef.current;
    const text = textRef.current;
    if (!viewport || !text) {
      return;
    }

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let textAnimation: Animation | undefined;
    let fadeAnimation: Animation | undefined;

    const start = () => {
      textAnimation?.cancel();
      fadeAnimation?.cancel();
      textAnimation = undefined;
      fadeAnimation = undefined;
      const overflow = text.getBoundingClientRect().width - viewport.getBoundingClientRect().width;
      const overflows = overflow > OVERFLOW_TOLERANCE_PX;
      setIsOverflowing(overflows);
      if (
        !isHovered ||
        subtitle ||
        isSmallScreen ||
        reducedMotion.matches ||
        !overflows ||
        typeof text.animate !== 'function'
      ) {
        return;
      }

      const direction = getComputedStyle(viewport).direction === 'rtl' ? 1 : -1;
      const travelDuration = (overflow / TITLE_SPEED_PX_PER_SECOND) * 1000;
      const duration = travelDuration + TITLE_HOLD_MS;
      const end = `translateX(${direction * overflow}px)`;
      const timing: KeyframeAnimationOptions = {
        duration,
        delay: TITLE_START_DELAY_MS,
        iterations: Infinity,
        easing: 'linear',
      };

      textAnimation = text.animate(
        [
          { transform: 'translateX(0)' },
          { transform: end, offset: travelDuration / duration },
          { transform: end },
        ],
        timing,
      );

      /** Retreat the trailing edge fade on the compositor in lockstep with the
       *  text travel so the last characters read clearly without any rAF loop,
       *  DOM attribute writes, or CSS mask-size repaints. */
      const fade = fadeRef.current;
      if (fade && typeof fade.animate === 'function') {
        const travelEnd = travelDuration / duration;
        const revealStart = Math.max(0, (travelDuration - TITLE_REVEAL_MS) / duration);
        const fadeKeyframes: Keyframe[] =
          revealStart > 0.001
            ? [
                { opacity: 1, offset: 0 },
                { opacity: 1, offset: revealStart },
                { opacity: 0, offset: travelEnd },
                { opacity: 0, offset: 0.999 },
                { opacity: 1, offset: 1 },
              ]
            : [
                { opacity: 1, offset: 0 },
                { opacity: 0, offset: travelEnd },
                { opacity: 0, offset: 0.999 },
                { opacity: 1, offset: 1 },
              ];
        fadeAnimation = fade.animate(fadeKeyframes, timing);
      }
    };

    const observer = new ResizeObserver(start);
    observer.observe(viewport);
    observer.observe(text);
    const unobserveMediaQuery = observeMediaQuery(reducedMotion, start);
    start();

    return () => {
      observer.disconnect();
      unobserveMediaQuery();
      textAnimation?.cancel();
      fadeAnimation?.cancel();
    };
  }, [isHovered, isSmallScreen, displayTitle, subtitle]);

  const isSelected = isActiveConvo || isPopoverActive;
  let fadeSurfaceClass = isSelected
    ? 'from-surface-nav-selected'
    : 'from-surface-sidebar group-hover:from-surface-nav-hover';
  if (tile) {
    fadeSurfaceClass = isSelected
      ? 'from-surface-hover'
      : 'from-surface-primary-alt group-hover:from-surface-hover';
  }

  return (
    <HoverCard
      open={preview}
      openDelay={PREVIEW_DELAY_MS}
      closeDelay={100}
      onOpenChange={(open) => {
        setPreview(open && !isPopoverActive && hasTitleOverflow());
        /** Kept while the card fades out, or it would slide over the button being pressed. */
        if (open) {
          setClearance(trailingWidth(titleRef.current));
        }
      }}
    >
      <HoverCardTrigger
        asChild
        onFocus={(event) => {
          /** A press focuses the row too, and has already opened the chat. */
          if (!event.currentTarget.matches(':focus-visible')) {
            event.preventDefault();
          }
        }}
        onPointerDown={() => setPreview(false)}
      >
        <button
          type="button"
          data-conversation-link=""
          className={cn(
            'focus-visible:ring-text-primary flex w-full min-w-0 grow cursor-pointer self-stretch overflow-hidden text-start outline-hidden focus-visible:ring-2 focus-visible:ring-inset',
            'items-center rounded-lg',
            tile ? 'gap-3 px-3' : 'gap-2 px-2',
            !tile && (isActiveConvo || isPopoverActive) ? 'bg-surface-nav-selected' : '',
          )}
          aria-current={isActiveConvo ? 'page' : undefined}
          aria-keyshortcuts={keyShortcuts}
          aria-describedby={describedBy}
          aria-label={
            (isSharedBadgeVisible
              ? localize('com_ui_conversation_label_shared', {
                  title: displayTitle,
                })
              : localize('com_ui_conversation_label', {
                  title: displayTitle,
                })) +
            (isGenerating ? `, ${localize('com_ui_generating')}` : '') +
            (isUnseen && !isGenerating ? `, ${localize('com_ui_unread')}` : '')
          }
        >
          {children}
          <span className="min-w-0 flex-1">
            <span
              ref={titleRef}
              className={cn(
                isUnseen && !isGenerating && 'font-semibold',
                tile && 'text-sm',
                'relative block min-w-0 flex-1 overflow-hidden [text-align:start] whitespace-nowrap',
              )}
              onDoubleClick={(e) => {
                if (isSmallScreen) {
                  return;
                }
                e.preventDefault();
                e.stopPropagation();
                onRename();
              }}
            >
              <span ref={textRef} className="inline-block">
                {displayTitle}
              </span>
              <span
                ref={fadeRef}
                aria-hidden="true"
                className={cn(
                  'pointer-events-none absolute inset-y-0 inset-e-0 w-6 bg-gradient-to-l to-transparent rtl:bg-gradient-to-r',
                  fadeSurfaceClass,
                  !isOverflowing && 'hidden',
                )}
              />
            </span>
            {subtitle && (
              <span className="text-text-secondary mt-1 block truncate text-xs font-normal">
                {subtitle}
              </span>
            )}
          </span>
        </button>
      </HoverCardTrigger>
      <TitleCard title={displayTitle} updatedAt={updatedAt} clearance={clearance} />
    </HoverCard>
  );
};

export default ConvoLink;
