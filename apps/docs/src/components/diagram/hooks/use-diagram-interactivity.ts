import { useEffect, type RefObject } from 'react';
import { setupInteractivity } from '../interactivity/engine';

interface UseDiagramInteractivityOptions {
  lang: string;
  svg: string;
}

export function useDiagramInteractivity(
  containerRef: RefObject<HTMLElement | null>,
  { lang, svg }: UseDiagramInteractivityOptions,
) {
  useEffect(() => {
    if (lang !== 'mermaid' || !svg || !containerRef.current) return;

    // Delay setup to ensure parent frameworks (e.g. ReactFlow) have
    // finished their initialization re-renders, so the container DOM
    // element is stable and won't be replaced.
    let cleanup: (() => void) | undefined;
    const rafId = requestAnimationFrame(() => {
      if (!containerRef.current) return;
      cleanup = setupInteractivity(containerRef.current).cleanup;
    });

    return () => {
      cancelAnimationFrame(rafId);
      cleanup?.();
    };
  }, [svg, lang, containerRef]);
}
