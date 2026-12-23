# @giejay/android-e2e-runner

Config-driven parallel Android TV & mobile E2E test orchestrator built on Appium (UiAutomator2), WebdriverIO, Cucumber, and optional per-slot Docker Compose stacks.

[`AGENTS.md`](AGENTS.md) has the full guide: sharing emulators, every helper, hooks, and what to do when a scenario fails. It ships with the package, so point your project's own `AGENTS.md` or `CLAUDE.md` to it:

> Before running or writing end-to-end tests, read `e2e/node_modules/@giejay/android-e2e-runner/AGENTS.md`.

## CLI Commands

```bash
npx android-e2e setup:appium
npx android-e2e dry-run
npx android-e2e run [--slots 3] [--start-emulators] [--build-apk] [--feature <name>] [--name <scenario>]
npx android-e2e run --form-factor phone --slots 2
npx android-e2e report [--form-factor phone]
npx android-e2e retry 1 | "Scenario name" | --all [--from <run-id>]
npx android-e2e emulators start|stop 3
```

## Project Config (`e2e.config.ts`)

```ts
import { defineConfig, findNewestApk } from '@giejay/android-e2e-runner/config'

export default defineConfig({
  featuresDir: './features',
  steps: ['./steps/**/*.ts', './support/world.ts', './support/hooks.ts'],
  formFactors: {
    tv: {
      avd: 'Television_4K',
      inputMode: 'dpad',
      appPackage: 'com.example.tv',
      appActivity: 'com.example.tv.MainActivity',
      apk: () => findNewestApk('../app/build/outputs/apk/debug', /\.apk$/),
    },
  },
})
```
