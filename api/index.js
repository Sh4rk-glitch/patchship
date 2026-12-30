import { createAppServer } from '../src/server/server.js';

// Singleton HTTP server reused across warm Vercel serverless invocations.
// Note: never reads/writes .env on Vercel; store defaults to /tmp/patchship-data.
const server = createAppServer();

export default function handler(req, res) {
  server.emit('request', req, res);
}
