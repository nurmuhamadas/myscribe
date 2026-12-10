type MediaQueryListener = (event: MediaQueryListEvent) => void;

export interface MatchMediaController {
  setMatches: (matches: boolean) => void;
}

export function installMatchMedia(initialDark = false): MatchMediaController {
  let matches = initialDark;
  const listeners = new Set<MediaQueryListener>();

  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) =>
      ({
        get matches() {
          return query === "(prefers-color-scheme: dark)" ? matches : false;
        },
        media: query,
        onchange: null,
        addEventListener: (
          _type: string,
          listener: EventListenerOrEventListenerObject,
        ) => {
          if (typeof listener === "function") {
            listeners.add(listener as MediaQueryListener);
          }
        },
        removeEventListener: (
          _type: string,
          listener: EventListenerOrEventListenerObject,
        ) => {
          if (typeof listener === "function") {
            listeners.delete(listener as MediaQueryListener);
          }
        },
        dispatchEvent: () => true,
      }) as unknown as MediaQueryList,
  });

  return {
    setMatches(next: boolean) {
      matches = next;
      const event = {
        matches: next,
        media: "(prefers-color-scheme: dark)",
      } as MediaQueryListEvent;
      for (const listener of listeners) {
        listener(event);
      }
    },
  };
}
