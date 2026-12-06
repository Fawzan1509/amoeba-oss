/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

declare global {
  interface Window {
    amoebaDesktop?: {
      isDesktop: boolean;
      platform: string;
      version: string;
    };
  }
}

export {};
