import { existsSync } from 'node:fs'
import { defineConfig, devices } from '@playwright/test'

const port = Number(process.env.MIRTHMORA_E2E_PORT ?? 4173)
const root = process.env.MIRTHMORA_RELATIVES === '1' ? '/games/mirthmora/' : '/'
const baseURL = `http://127.0.0.1:${port}${root}`
const systemChromium = '/usr/bin/chromium'
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
  ?? (existsSync(systemChromium) ? systemChromium : undefined)
const testWebGL = process.env.MIRTHMORA_TEST_WEBGL === '1'

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.e2e.ts',
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  workers: testWebGL ? 1 : 2,
  timeout: 45_000,
  expect: { timeout: 12_000 },
  use: {
    ...devices['Pixel 7'],
    deviceScaleFactor: 1,
    baseURL,
    reducedMotion: 'reduce',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    launchOptions: { executablePath, args: testWebGL ? ['--enable-unsafe-swiftshader'] : ['--disable-webgl'] },
  },
  webServer: {
    command: `npm run build && npm run preview -- --host 127.0.0.1 --port ${port} --strictPort`,
    url: baseURL,
    timeout: 120_000,
  },
})
