import { serve } from '@hono/node-server';
import {
  AmaeApiClient,
  loadConfig,
  openDatabase,
  TrackerRepository,
} from '@majsoul-tracker/collector';
import { createApp } from './app.js';

const config = loadConfig();
const db = openDatabase(config.dbPath);
const repo = new TrackerRepository(db);
const client = new AmaeApiClient({
  baseUrl: config.amaeApiBaseUrl,
  playerId: config.playerId,
  apiKey: config.amaeApiKey,
  requestIntervalMs: config.requestIntervalMs,
});

const app = createApp({ config, repo, client });

const server = serve(
  {
    fetch: app.fetch,
    port: config.serverPort,
    hostname: config.serverHost,
  },
  (info) => {
    console.log(
      `[majsoul-tracker/server] Listening on http://${config.serverHost}:${info.port} (DB: ${config.dbPath})`,
    );
  },
);

function shutdown(): void {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
