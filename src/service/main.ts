import { BdClient } from './bd-client.ts';
import { createSpawnBdRunner } from './bd-runner.ts';
import { createServiceServer } from './server.ts';

const portRaw = process.env.OPENCHAMBER_SERVICE_PORT;
const token = process.env.OPENCHAMBER_SERVICE_TOKEN ?? '';

const port = portRaw ? Number(portRaw) : NaN;
if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  console.error('OPENCHAMBER_SERVICE_PORT must be a valid TCP port number.');
  process.exit(1);
}
if (!token) {
  console.error('OPENCHAMBER_SERVICE_TOKEN is required.');
  process.exit(1);
}

const client = new BdClient({ runner: createSpawnBdRunner() });
const server = createServiceServer({ client, token });

const shutdown = (): void => {
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3_000).unref();
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

server.listen(port, '127.0.0.1', () => {
  // Ready signal is polled via GET /health with Bearer token
});
