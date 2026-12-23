# Using @giejay/android-e2e-runner

For coding agents (and people) writing or running end-to-end tests with this package. In a project that uses it, this
file is at `node_modules/@giejay/android-e2e-runner/AGENTS.md`. All commands run in the folder that has `e2e.config.ts`.

Cucumber scenarios drive an Android TV or phone app through Appium (UiAutomator2) and WebdriverIO. A *slot* is one
device with its own Appium server and, optionally, its own Docker Compose stack; slots run scenarios in parallel.

## Before you run anything

Several runs can go on at once, of different projects or of the same one, if each uses version 0.2.0 or later:

- **Emulators.** A run passes over emulators that another run is using, and refuses one that you pin. It can't see other
  users, such as a session testing by hand or a project on an older version of this package. Check before you run
  without `E2E_UDIDS`, and pin yours if in doubt: `E2E_UDIDS=emulator-5580,emulator-5582`.

  ```bash
  adb devices
  pgrep -af "android-e2e|qemu-system"
  ```

  Physical devices are only used when pinned.
- **Starting them.** With too few free emulators and none pinned, or with `--start-emulators`, the run starts what it
  needs (`emulator-5554`, `5556`, …) and stops those at the end. Emulators that were already on stay on.
  `emulators stop N` stops the first N of those serials, whoever started them, unless a run is using one.
- **Ports.** Each slot claims the lowest free number on the machine and uses it for its Appium port (`4723+n`), system
  port (`8200+n`), stack ports (`basePort+n`) and compose project. Without other runs that is the slot's own index; if
  not, the run says so at the start. Never assume a port: read it from the environment.
- **Memory.** Each emulator takes a few GB. Look at what is free before you add more.
- To start emulators of your own, use `-read-only` and a free even port, pin them, and stop only those:
  `emulator -avd <AVD> -port 5580 -read-only -no-snapshot-save -no-window`

Claims are files in `~/.android/e2e-runner`. Those of a killed run stop counting by themselves.

Needed once: Docker running (if the project has a stack), `ANDROID_HOME` set, `npm install`, `npx android-e2e setup:appium`.

## Commands

| Command | What it does |
| --- | --- |
| `android-e2e dry-run` | Checks that every step has a definition. No device, takes seconds. |
| `android-e2e run --static-only` | Typecheck, dry-run, compose file and the project's own checks. No device. |
| `android-e2e run --slots 3` | Static checks, then every scenario. |
| `android-e2e run --skip-static --feature login` | One feature: part of the file path or of the `Feature:` title. |
| `android-e2e run --skip-static --name "wrong password"` | Scenarios with this text in their name. |
| `android-e2e run --build-apk` | Builds the APK first. **Without it, the run tests the APK that is already there.** |
| `android-e2e report` | Failures of the last **full** run, numbered. |
| `android-e2e retry 2` / `retry "name"` / `retry --all` | Runs those failures again. `--from <run-id>` takes another run. |

- `--name` and `--feature` are plain text, case-insensitive, one value each. No patterns, no `a|b`. For scenarios in
  different features, run the command twice.
- A run with `--name` or `--feature` is *partial*: `report` never shows it, and `retry` only with `--from`. Read its results
  as described below.
- Through npm, options go after `--`: `npm run test:android -- --name "wrong password"`.
- `--slots` defaults to 1. `--form-factor phone` picks another entry of `formFactors`.
- Exit code 0 means everything passed, *flaky included*. A scenario gets 3 tries; one that needed more than one is
  reported as `flaky`. Say so when you report results.

Environment: `E2E_UDIDS`, `E2E_SLOTS`, `E2E_FORM_FACTOR`, `E2E_CONFIG`, `E2E_AVD`, `E2E_APK` (another APK),
`E2E_WAIT_TIMEOUT_MS` (20000), `E2E_STEP_TIMEOUT_MS` (90000), `E2E_SCENARIO_TIMEOUT_MS` (25 min, per try),
`E2E_SKIP_STACK=1` (use a stack that is already up; slot `i` then expects `basePort+i`), `E2E_KEEP_STACK=1` (leave the stack *and* the emulators running),
`E2E_VERBOSE=1` (show compose output), `E2E_QUIET=1`.

## When a scenario fails

1. `reports/runs/<run-id>/results/<feature>-<line>-try<n>.json`: failed step, error, screenshot path. Written as each try
   ends, so you can read it while the run goes on.
2. **Look at the screenshot** in `reports/screenshots/`. There is one per step, named after scenario and step. A later try
   or run overwrites them.
3. `reports/runs/<run-id>/logs/`: `<feature>-<line>-try<n>.log`, `appium-<slot>.log`, and `stack-<slot>.log` (written
   when the run ends).

Then rerun only that scenario with `--skip-static --slots 1 --name`, and the full suite once at the end.

"instrumentation process is not running" or "socket hang up" is the connection to the device, not the app. A retry
normally handles it.

A run that gets killed doesn't clean up. Stop its Appium, its stacks (`docker compose -p <name> down -v`, where the name is
`<projectName>` or `<projectName>-<n>`) and the emulators it started yourself, and only those: another run may be going on.

## Writing steps

A step file imports Cucumber from `@cucumber/cucumber`, `$` and `browser` from `@wdio/globals`, and helpers from this
package. **Use these helpers before writing your own:**

```ts
import { Given, Then, When } from '@cucumber/cucumber'
import { Key } from '@giejay/android-e2e-runner/keys'
import { byTag, byText, dpadSelect, eventually, pressKey, waitForVisible } from '@giejay/android-e2e-runner/ui'
import type { AppWorld } from '../support/world.ts'

Given('the account {string}', function (this: AppWorld, name: string) {
  this.account = name // `this` needs a function, not an arrow function
})

When('I open {string}', async (title: string) => {
  await dpadSelect(byText(title))
})

When('I press Back', () => pressKey(Key.Back))

Then('I see the screen {string}', async (tag: string) => {
  await waitForVisible(byTag(tag))
})
```

### Selectors: `/ui`

| Helper | Finds |
| --- | --- |
| `byTag(tag)`, `byTagMatching(regex)` | Resource id. In Compose: `Modifier.testTag`, with `testTagsAsResourceId = true` on a parent. |
| `byText`, `byTextStartingWith`, `byTextContaining`, `byTextMatching(regex)` | Text on screen |
| `byDescription`, `byDescriptionStartingWith` | Content description, for icons |
| `textWithinTag(tag, prefix)`, `tagWithinTag(outer, inner)`, `childOf(parent, child)` | Something inside something else |
| `firstMatch(selector)` | The first of several. For the helpers above; for XPath write `(…)[1]`. |
| `FOCUSED` | What has focus |

A selector must match **one** element, or the waits and actions fail with `strict mode violation`. A screen under the
current one can still be in the tree with the same texts. Narrow the selector to the right part of the screen;
`firstMatch` may pick the hidden one.

### Waiting: `/ui`

| Helper | Does |
| --- | --- |
| `waitForVisible(selector, ms?)` | Waits, returns the element |
| `waitForGone(selector, ms?)` | Waits until it is not there. Passes at once if it never appeared. |
| `eventually(description, condition, ms?)` | Waits for any async condition, such as what a backend received |
| `waitForKeyboard(ms?)` | Waits for the on-screen keyboard |

Don't use a fixed `browser.pause` where one of these fits. A step may take 90 seconds in total.

### Acting: `/ui`

| Helper | Does |
| --- | --- |
| `selectElement(selector)` | Select on any form factor: D-pad and Center on TV, a tap on touch |
| `dpadSelect(selector)` (alias `click`) | Moves the focus there and presses Center |
| `moveFocusTo(selector, options?)` | Moves the focus there, at most 30 presses |
| `longPress(selector)` | Moves the focus there and holds Center |
| `isFocusedOn(selector)` | Whether the focus is on it now; wrap it in `eventually` |
| `pressKey(Key.X)`, `holdKey(Key.X)` | One key, short or long |
| `pressBackUntil(selector, ...coveringTags)` | Back, at most 6 times, until that screen is there |
| `tap(selector)`, `tapLowestMatching(selector)`, `scrollUntilVisible(selector, options?)` | Touch only |
| `screenshot(scenario, step)` | An extra one; every step already gets one |

Keys (`/keys`): `Home Back Up Down Left Right Center Tab Enter Menu MediaPlayPause MediaRewind MediaFastForward Escape`.

About moving the focus:

- It goes up or down to the right row first, then sideways. If passing an item already selects it (a category column),
  that changes the screen on the way. Write a project helper that leaves the column first.
- It only finds what is on screen. Lazy lists don't build rows further down: press Down until the row exists.
- If the focused element fills the screen, such as a video player, it presses **Center** to get past it. Use `pressKey`
  there, or set `ui.isRootFocusStop` in the config.

### Device: `/device` and `/adb`

| Helper | Does |
| --- | --- |
| `clearAndLaunchApp({ extras? })` | Clears the app's data and starts it, with intent extras |
| `advanceDeviceClock(hours)`, `syncDeviceClock()`, `deviceHourLabel()` | The device's clock |
| `ensureAppInstalled()` | Installs the APK if it changed; a run already does this |
| `adb(udid, ...args)` | Any adb command. Pass `process.env.E2E_UDID`; without it adb fails when several devices are connected. |

## Hooks and the order of things

Call `registerAndroidHooks` once, in a support file:

```ts
import { registerAndroidHooks } from '@giejay/android-e2e-runner/hooks'

registerAndroidHooks<AppWorld>({
  async beforeScenario({ world, config }) { /* reset the backend */ },
})
```

Per scenario: `beforeScenario`, sync the clock, clear the app's data and **start the app**, the steps, close the app,
`afterScenario`. So the app is already running when the first `Given` starts.

**If `Given` steps prepare what the app loads at startup**, pass `clearAppData: false`, set `'appium:autoLaunch': false`
in `capabilities`, and let a step such as "I open the app" send the data and call `clearAndLaunchApp()`.

Other options, all on by default: `syncClock`, `terminateApp`, `screenshotEveryStep`.

Every scenario runs in its own process. Nothing in memory carries over to the next, and any slot can get any scenario:
let each one set up everything it needs.

## Cucumber

- `Given`, `When` and `Then` share one list of definitions: the same text defined twice is ambiguous and fails.
- Parameters: `{string}` (in quotes), `{int}`, `{float}`, `{word}`. `episode(s)` makes the "s" optional, `is/are`
  accepts both. A literal `(`, `{` or `/` needs a backslash.
- Undefined steps fail. Run `dry-run` after changing a feature or step.
- `@wip` and `@skip` leave a scenario out (`excludeTags`). `tagFilter` picks scenarios per form factor.
- For state shared between steps, use a class with `setWorldConstructor`, listed in the config's `steps`.

## Config: `e2e.config.ts`

Every option is described in `dist/config/types.d.ts`. With a backend:

```ts
import { defineConfig } from '@giejay/android-e2e-runner/config'
import { gradleWrapper } from '@giejay/android-e2e-runner/orchestrator'

export default defineConfig({
  steps: ['./steps/**/*.steps.ts', './support/world.ts', './support/hooks.ts'],
  formFactors: {
    tv: {
      avd: 'Television_4K',
      inputMode: 'dpad', // 'touch' for a phone
      appPackage: 'com.example.tv.e2e',
      appActivity: 'com.example.tv.MainActivity',
      apk: '../app/build/outputs/apk/e2e/app-e2e.apk', // or () => findNewestApk(dir, /\.apk$/)
      build: { command: gradleWrapper, args: ['assembleE2e'], cwd: '..' },
    },
  },
  stack: {
    composeFile: './docker-compose.e2e.yml',
    projectName: 'example-e2e',
    ports: {
      backend: { envVar: 'E2E_BACKEND_PORT', urlEnvVar: 'E2E_BACKEND_URL', basePort: 24600, deviceReversePort: 24600 },
    },
    healthcheckUrl: (ports) => `http://localhost:${ports.backend}/health`,
  },
  staticChecks: [{ label: 'Unit tests: mock', command: 'npm', args: ['run', '--silent', 'test:mock'] }],
})
```

- A slot gets host port `basePort + n` (see *Ports* above). Publish `${E2E_BACKEND_PORT}` in the compose file, read `E2E_BACKEND_URL` in the
  steps, and never write the host port down. Give each project its own range, and
  keep a project's base ports at least 100 apart.
- The app always uses `http://localhost:<deviceReversePort>`; `adb reverse` leads to the slot's own stack. It is set once
  per run and lost when adb reconnects, so set it again in `beforeScenario`.
- A stack starts with `docker compose up --wait`, so give services a healthcheck, and ends with `down -v`: volumes are
  deleted.
- Give the app under test its own application id. Scenarios clear its data, and the APK may replace the installed app.
- The APK is only installed when its hash differs from the last one *the runner* installed. After installing another
  build by hand, uninstall the app first.

## Working on this package itself

`npm test` (unit tests, no device), `npm run typecheck`, `npm run build`. Projects install a git tag, so a change reaches
them only with a new tag. When you change a command, helper, default or port, update this file too.
