import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
let app;
let loadError;

try {
  app = require("../backend/server");
} catch (err) {
  loadError = err;
  console.error("[Vercel API] Failed to load backend:", err);
}

export default async function handler(req, res) {
  if (loadError) {
    return res.status(500).json({ error: loadError.message || "Backend initialization failed" });
  }
  await app.ensureReady();
  return app(req, res);
}
