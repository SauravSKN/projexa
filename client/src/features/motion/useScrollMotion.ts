import { useEffect, useState, type RefObject } from 'react';
import { prefersReducedMotion } from '../../components/ui';

export function useScrollMotion(containerRef: RefObject<HTMLElement | null>, resetKey: string) {
  const [isScrolled, setIsScrolled] = useState(false);

  // Scroll parallax + primary button gradient shift (transform & CSS var only via rAF)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const root = document.documentElement;
    const reduced = prefersReducedMotion();
    let rafId = 0;

    const apply = () => {
      rafId = 0;
      const top = el.scrollTop;
      setIsScrolled(top > 12);
      if (reduced) {
        root.style.setProperty('--scroll-progress', '0');
        root.style.setProperty('--scroll-parallax-1', '0px');
        root.style.setProperty('--scroll-parallax-2', '0px');
        return;
      }
      const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
      const progress = Math.min(1, Math.max(0, top / maxScroll));
      root.style.setProperty('--scroll-progress', progress.toFixed(4));
      root.style.setProperty('--scroll-parallax-1', `${(-progress * 44).toFixed(1)}px`);
      root.style.setProperty('--scroll-parallax-2', `${(progress * 38).toFixed(1)}px`);
    };

    const onScroll = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(apply);
      }
    };

    apply();
    el.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
      root.style.setProperty('--scroll-progress', '0');
      root.style.setProperty('--scroll-parallax-1', '0px');
      root.style.setProperty('--scroll-parallax-2', '0px');
    };
  }, [containerRef, resetKey]);

  // One-time IntersectionObserver reveal (watches dynamically loaded async content via MutationObserver)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const observed = new WeakSet<HTMLElement>();
    const revealAll = () => {
      for (const t of Array.from(el.querySelectorAll<HTMLElement>('.reveal-section'))) {
        t.classList.add('is-visible');
      }
    };

    if (prefersReducedMotion() || typeof IntersectionObserver === 'undefined') {
      revealAll();
      if (typeof MutationObserver === 'undefined') return;
      const mo = new MutationObserver(revealAll);
      mo.observe(el, { childList: true, subtree: true });
      return () => mo.disconnect();
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        }
      },
      { root: el, threshold: 0.01, rootMargin: '0px 0px 40px 0px' },
    );

    const registerNewTargets = () => {
      const containerBottom = el.getBoundingClientRect().bottom + 40;
      const targets = el.querySelectorAll<HTMLElement>('.reveal-section:not(.is-visible)');
      for (const target of Array.from(targets)) {
        if (target.getBoundingClientRect().top <= containerBottom) {
          target.classList.add('is-visible');
          observer.unobserve(target);
        } else if (!observed.has(target)) {
          observed.add(target);
          observer.observe(target);
        }
      }
    };

    registerNewTargets();

    const mutationObserver =
      typeof MutationObserver !== 'undefined' ? new MutationObserver(registerNewTargets) : null;
    mutationObserver?.observe(el, { childList: true, subtree: true });

    // Safety check on scroll in case height changes after data hydration
    const onScrollReveal = () => registerNewTargets();
    el.addEventListener('scroll', onScrollReveal, { passive: true });

    return () => {
      observer.disconnect();
      mutationObserver?.disconnect();
      el.removeEventListener('scroll', onScrollReveal);
    };
  }, [containerRef, resetKey]);

  return { isScrolled };
}
