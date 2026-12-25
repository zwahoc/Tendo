import type { TendoApi } from '../shared/contracts';

declare global {
  interface Window {
    tendo: TendoApi;
  }
}

export {};
