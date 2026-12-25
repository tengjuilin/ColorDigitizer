import type { Server } from 'node:http';

export function createProxy(options: {
  key: string;
  /** Origin that gets the calls (default https://openrouter.ai). */
  upstream?: string;
  log?: Pick<Console, 'log' | 'error'>;
}): Server;
