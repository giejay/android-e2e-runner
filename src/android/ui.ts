import fs from 'node:fs'
import path from 'node:path'
import { $, $$, browser } from '@wdio/globals'
import { getRuntimeConfig } from '../config/loader.js'
import { log } from '../cucumber/log.js'
import { Key } from './keys.js'

const quote = (value: string) => JSON.stringify(value)

export const byTag = (tag: string) => `android=new UiSelector().resourceId(${quote(tag)})`
export const byText = (text: string) => `android=new UiSelector().text(${quote(text)})`
export const byDescription = (description: string) => `android=new UiSelector().description(${quote(description)})`
export const byDescriptionStartingWith = (prefix: string) => `android=new UiSelector().descriptionStartsWith(${quote(prefix)})`
export const byTagMatching = (pattern: string) => `android=new UiSelector().resourceIdMatches(${quote(pattern)})`
export const byTextMatching = (pattern: string) => `android=new UiSelector().textMatches(${quote(pattern)})`
export const byTextContaining = (text: string) => `android=new UiSelector().textContains(${quote(text)})`
export const byTextStartingWith = (text: string) => `android=new UiSelector().textStartsWith(${quote(text)})`
export const firstMatch = (selector: string) => `${selector}.instance(0)`

export const textWithinTag = (tag: string, text: string) =>
  `android=new UiSelector().resourceId(${quote(tag)}).childSelector(new UiSelector().textStartsWith(${quote(text)}))`

export const tagWithinTag = (outer: string, inner: string) =>
  `android=new UiSelector().resourceId(${quote(outer)}).childSelector(new UiSelector().resourceId(${quote(inner)}))`

export const childOf = (parentUiSelector: string, childUiSelector: string) => {
  const strip = (s: string) => s.replace(/^android=/, '')
  return `android=${strip(parentUiSelector)}.childSelector(${strip(childUiSelector)})`
}

const WAIT_INTERVAL_MS = 500
const DEFAULT_WAIT_MS = 20_000

function defaultWaitMs(): number {
  return getRuntimeConfig()?.timeouts.waitMs ?? Number(process.env.E2E_WAIT_TIMEOUT_MS ?? DEFAULT_WAIT_MS)
}

export async function waitForVisible(selector: string, timeout = defaultWaitMs()) {
  log(`waiting for ${selector}`)
  const started = Date.now()
  const element = $(selector)
  await element.waitForDisplayed({
    timeout,
    interval: WAIT_INTERVAL_MS,
    timeoutMsg: `not visible after ${timeout} ms: ${selector}`,
  })
  log(`  visible after ${Date.now() - started} ms`)
  return element
}

export async function waitForGone(selector: string, timeout = defaultWaitMs()): Promise<void> {
  log(`waiting for ${selector} to go away`)
  await $(selector).waitForExist({
    timeout,
    interval: WAIT_INTERVAL_MS,
    reverse: true,
    timeoutMsg: `still present after ${timeout} ms: ${selector}`,
  })
}

export async function eventually(description: string, condition: () => Promise<boolean>, timeout = defaultWaitMs()): Promise<void> {
  log(`waiting until ${description}`)
  await browser.waitUntil(condition, {
    timeout,
    interval: WAIT_INTERVAL_MS,
    timeoutMsg: `not met after ${timeout} ms: ${description}`,
  })
}

const keyNames = new Map<number, string>(Object.entries(Key).map(([name, code]) => [code, name]))

export async function pressKey(code: number): Promise<void> {
  log(`pressing key ${keyNames.get(code) ?? code}`)
  await browser.pressKeyCode(code)
}

export async function holdKey(code: number): Promise<void> {
  log(`holding key ${keyNames.get(code) ?? code}`)
  await browser.execute('mobile: pressKey', { keycode: code, isLongPress: true })
}

export const FOCUSED = 'android=new UiSelector().focused(true)'
const MAX_FOCUS_KEY_PRESSES = 30
const WHOLE_SCREEN_RATIO = 0.92

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

export interface ScreenSize {
  width: number
  height: number
}

export function isWholeScreenBox(box: Box, screen: ScreenSize): boolean {
  return box.width >= screen.width * WHOLE_SCREEN_RATIO && box.height >= screen.height * WHOLE_SCREEN_RATIO
}

async function boundsOf(selector: string): Promise<Box> {
  const element = await $(selector, { strict: false })
  return { ...(await element.getLocation()), ...(await element.getSize()) }
}

const centreOf = (box: Box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 })

const coversCentre = (focused: Box, aim: { x: number; y: number }) => {
  const here = centreOf(focused)
  return Math.abs(aim.x - here.x) <= focused.width / 2 && Math.abs(aim.y - here.y) <= focused.height / 2
}

const liesWithin = (inner: Box, outer: Box) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height

export async function isFocusedOn(selector: string): Promise<boolean> {
  if (!(await $(selector, { strict: false }).isExisting()) || !(await $(FOCUSED, { strict: false }).isExisting())) return false
  const screen = await browser.getWindowSize()
  const focused = await boundsOf(FOCUSED)
  return !isWholeScreenBox(focused, screen) && coversCentre(focused, centreOf(await boundsOf(selector)))
}

export interface MoveFocusOptions {
  timeout?: number
  inside?: boolean
  maxPresses?: number
  /** Callback identifying full-screen elements that are genuine focus stops rather than passive screen roots. */
  isRootFocusStop?: (focusedSelector: string) => Promise<boolean>
}

/**
 * Moves D-pad focus to `selector` by stepping toward its centre. Works cleanly on Leanback & Compose for TV widgets
 * across any screen resolution.
 */
export async function moveFocusTo(selector: string, timeoutOrOptions?: number | MoveFocusOptions, insideArg = false): Promise<void> {
  const opts: MoveFocusOptions =
    typeof timeoutOrOptions === 'object' ? timeoutOrOptions : { timeout: timeoutOrOptions, inside: insideArg }
  const inside = opts.inside ?? false
  const maxPresses = opts.maxPresses ?? MAX_FOCUS_KEY_PRESSES
  const isRootFocusStop = opts.isRootFocusStop ?? getRuntimeConfig()?.ui.isRootFocusStop

  await waitForVisible(selector, opts.timeout)
  const screen = await browser.getWindowSize()
  log(`moving the focus to ${selector}`)
  let previousRowGap: number | undefined

  for (let presses = 0; presses < maxPresses; presses++) {
    const aim = centreOf(await boundsOf(selector))
    if (!(await $(FOCUSED, { strict: false }).isExisting())) {
      await pressKey(aim.y < screen.height / 4 ? Key.Up : Key.Down)
      continue
    }
    const box = await boundsOf(FOCUSED)
    const rootIsStop = isRootFocusStop ? await isRootFocusStop(FOCUSED) : false
    if (isWholeScreenBox(box, screen) && !rootIsStop) {
      await pressKey(Key.Center)
      continue
    }
    const here = centreOf(box)
    const targetBox = await boundsOf(selector)
    const coveredByWholeTile = isWholeScreenBox(box, screen) && !isWholeScreenBox(targetBox, screen)
    if (coversCentre(box, aim) && !coveredByWholeTile) return
    if (inside && liesWithin(box, targetBox)) return

    const rowGap = Math.abs(aim.y - here.y)
    const wrongRow = rowGap > box.height / 2
    const stuckInColumn = previousRowGap !== undefined && rowGap >= previousRowGap
    previousRowGap = wrongRow ? rowGap : undefined
    const sidewaysNeeded = Math.abs(aim.x - here.x) > box.width / 2
    const vertical = wrongRow && !(stuckInColumn && sidewaysNeeded)
    await pressKey(vertical ? (aim.y < here.y ? Key.Up : Key.Down) : aim.x < here.x ? Key.Left : Key.Right)
  }
  throw new Error(`could not move the focus to ${selector} within ${maxPresses} key presses`)
}

/** Moves D-pad focus to `selector` and presses Center. */
export async function dpadSelect(selector: string, timeoutOrOptions?: number | MoveFocusOptions): Promise<void> {
  await moveFocusTo(selector, timeoutOrOptions)
  await pressKey(Key.Center)
}

/** Alias kept for compatibility with existing TV step definitions. */
export const click = dpadSelect

export async function longPress(selector: string, timeoutOrOptions?: number | MoveFocusOptions): Promise<void> {
  await moveFocusTo(selector, timeoutOrOptions)
  await holdKey(Key.Center)
}

const MAX_BACK_PRESSES = 6
const BACK_PRESS_GAP_MS = 1000

export async function pressBackUntil(screenSelector: string, ...coveringTags: string[]): Promise<void> {
  const arrived = async () => {
    const covered = (await Promise.all(coveringTags.map((tag) => $(byTag(tag)).isExisting()))).some(Boolean)
    return !covered && (await $(screenSelector).isDisplayed())
  }
  for (let presses = 0; presses < MAX_BACK_PRESSES; presses++) {
    if (await arrived()) return
    await pressKey(Key.Back)
    await browser.pause(BACK_PRESS_GAP_MS)
  }
  if (!(await arrived())) throw new Error(`still not on ${screenSelector} after ${MAX_BACK_PRESSES} Back presses`)
}

/** Touch tap for mobile scenarios. */
export async function tap(selector: string, timeout = defaultWaitMs()): Promise<void> {
  const el = await waitForVisible(selector, timeout)
  await el.click()
}

export interface ScrollUntilOptions {
  direction?: 'down' | 'up' | 'left' | 'right'
  maxSwipes?: number
  percent?: number
  timeout?: number
}

/** Swipes inside the middle of the viewport until `selector` becomes visible, then returns the element. */
export async function scrollUntilVisible(selector: string, options: ScrollUntilOptions = {}) {
  const direction = options.direction ?? 'down'
  const maxSwipes = options.maxSwipes ?? 5
  const percent = options.percent ?? 0.8
  const { width, height } = await browser.getWindowSize()
  for (let swipes = 0; swipes < maxSwipes && !(await $(selector).isDisplayed()); swipes++) {
    await browser.execute('mobile: scrollGesture', {
      left: Math.round(width / 4),
      top: Math.round(height / 4),
      width: Math.round(width / 2),
      height: Math.round(height / 2),
      direction,
      percent,
    })
  }
  return waitForVisible(selector, options.timeout)
}

/** Taps the visually lowest matching element (useful for bottom navigation tabs colliding with screen headers). */
export async function tapLowestMatching(selector: string, timeout = defaultWaitMs()): Promise<void> {
  await waitForVisible(firstMatch(selector), timeout)
  let lowest: { element: WebdriverIO.Element; y: number } | null = null
  for (const element of await $$(selector)) {
    const { y } = await element.getLocation()
    if (lowest === null || y > lowest.y) lowest = { element, y }
  }
  if (!lowest) throw new Error(`No element matched ${selector}`)
  await lowest.element.click()
}

export async function waitForKeyboard(timeout = defaultWaitMs()): Promise<void> {
  await eventually('the on-screen keyboard is shown', () => browser.isKeyboardShown(), timeout)
}

/** Form-factor-aware selection: uses D-pad focus + Center when `inputMode === 'dpad'`, touch tap otherwise. */
export async function selectElement(selector: string, timeout?: number): Promise<void> {
  if (getRuntimeConfig()?.formFactor.inputMode === 'touch') {
    await tap(selector, timeout)
  } else {
    await dpadSelect(selector, timeout)
  }
}

export async function screenshot(scenario: string, step: string, dir?: string): Promise<string> {
  const targetDir = dir ?? getRuntimeConfig()?.screenshotDir ?? path.resolve(process.cwd(), 'reports/screenshots')
  fs.mkdirSync(targetDir, { recursive: true })
  const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const file = path.join(targetDir, `${slug(scenario)}__${slug(step)}.png`)
  await browser.saveScreenshot(file)
  log(`  screenshot ${path.basename(file)}`)
  return file
}
