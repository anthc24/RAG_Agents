import "@testing-library/jest-dom/vitest";

// jsdom no trae matchMedia (lo usa framer-motion para reduced-motion).
if (!window.matchMedia)
  window.matchMedia = ((q: string) => ({ matches: false, media: q, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as never;
