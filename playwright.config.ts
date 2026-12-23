import { defineConfig } from "@playwright/test";

const PORT = 4405;

export default defineConfig({
  testDir: "e2e",
  timeout: 20_000,
  fullyParallel: true,
  use: { baseURL: `http://localhost:${PORT}`, viewport: { width: 1280, height: 800 }, locale: "en-US", timezoneId: "America/Toronto" },
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    // Nothing here may reach a real account
    env: { VITE_SUPABASE_URL: "http://localhost:1", VITE_SUPABASE_ANON_KEY: "none" },
  },
});
