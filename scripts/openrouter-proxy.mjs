// Local OpenRouter proxy for the heatmap agent, so an API key kept in .env
// never has to be typed into the page or stored in the browser.
//
//   node scripts/openrouter-proxy.mjs        (listens on 127.0.0.1:8787)
//
// Then set the agent's API base URL to http://localhost:8787/api/v1 and leave
// the key empty. The proxy only forwards OpenRouter API paths, only accepts
// pages served from localhost, and adds `Authorization: Bearer
// $OPENROUTER_API_KEY` on the way out. It never logs or returns the key.
// The rules are in proxy-server.mjs.

import { readFileSync } from 'node:fs';
import { createProxy } from './proxy-server.mjs';

const PORT = Number(process.env.PROXY_PORT) || 8787;

function readKey() {
  if (process.env.OPENROUTER_API_KEY) return process.env.OPENROUTER_API_KEY.trim();
  try {
    const env = readFileSync(new URL('../.env', import.meta.url), 'utf8');
    const m = /^\s*OPENROUTER_API_KEY\s*=\s*["']?([^"'\r\n]+)["']?\s*$/m.exec(env);
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

const KEY = readKey();
if (!KEY) {
  console.error('No OPENROUTER_API_KEY in the environment or in .env.');
  process.exit(1);
}

createProxy({ key: KEY }).listen(PORT, '127.0.0.1', () =>
  console.log(
    `OpenRouter proxy on http://localhost:${PORT}/api/v1 (key from ${process.env.OPENROUTER_API_KEY ? 'environment' : '.env'})`,
  ),
);
