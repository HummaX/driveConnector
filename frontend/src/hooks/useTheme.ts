import { useState, useEffect, useCallback, MouseEvent } from 'react';

export type Theme = 'dark' | 'light';

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = localStorage.getItem('dc_theme');
    if (saved === 'dark' || saved === 'light') return saved;
    return 'dark';
  });

  const commitDom = useCallback((val: Theme) => {
    const root = document.documentElement;
    root.setAttribute('data-theme', val);
    root.classList.toggle('dark', val === 'dark');
    root.classList.toggle('light', val === 'light');
    localStorage.setItem('dc_theme', val);
    const meta = document.getElementById('meta-theme-color');
    if (meta) {
      meta.setAttribute('content', val === 'light' ? '#f5f5f7' : '#09090b');
    }
  }, []);

  useEffect(() => {
    commitDom(theme);
  }, [theme, commitDom]);

  const toggleTheme = useCallback(
    (evt?: MouseEvent<HTMLElement>) => {
      const next: Theme = theme === 'dark' ? 'light' : 'dark';
      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      const docAny = document as Document & {
        startViewTransition?: (cb: () => void) => { ready: Promise<void> };
      };

      if (!reducedMotion && typeof docAny.startViewTransition === 'function') {
        const rect = evt?.currentTarget?.getBoundingClientRect();
        const originX = rect ? rect.left + rect.width / 2 : window.innerWidth * 0.85;
        const originY = rect ? rect.top + rect.height / 2 : 24;
        const endRadius = Math.hypot(
          Math.max(originX, window.innerWidth - originX),
          Math.max(originY, window.innerHeight - originY)
        );
        try {
          const vt = docAny.startViewTransition(() => {
            commitDom(next);
            setTheme(next);
          });
          vt.ready
            .then(() => {
              document.documentElement.animate(
                {
                  clipPath: [
                    `circle(0px at ${originX}px ${originY}px)`,
                    `circle(${endRadius}px at ${originX}px ${originY}px)`,
                  ],
                },
                {
                  duration: 850,
                  easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                  pseudoElement: '::view-transition-new(root)',
                }
              );
            })
            .catch(() => {});
          return;
        } catch {
          // fallback below
        }
      }

      setTheme(next);
    },
    [theme, commitDom]
  );

  return { theme, toggleTheme };
}
