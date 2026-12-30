// The e2e hub and mock API (US-H1.6): ports, the first org admin and the secret key of the hub Playwright starts.
export const HUB_PORT = Number(process.env.E2E_HUB_PORT ?? 8787);
export const MOCK_PORT = Number(process.env.E2E_MOCK_PORT ?? 8788);
/** US-H1.8/AC4: E2E_HUB_URL, a hub already running (the compose stack in CI); else the one playwright.config.ts starts. */
export const HUB_ORIGIN = process.env.E2E_HUB_URL?.replace(/\/+$/, "") || `http://127.0.0.1:${HUB_PORT}`;
export const MOCK_ORIGIN = `http://127.0.0.1:${MOCK_PORT}`;
export const ADMIN = { email: "admin@hub.test", password: "admin-password-e2e" };
export const SECRET_KEY = Buffer.alloc(32, 9).toString("base64");
/** The env notebook's secret: the runs send it, the screens never show it. */
export const API_KEY = "sk-e2e-secret";
