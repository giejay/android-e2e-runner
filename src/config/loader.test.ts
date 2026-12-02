import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { isWholeScreenBox } from '../android/ui.js'
import { findConfigFile, resolveConfig } from './loader.js'
import { defineConfig, findNewestApk } from './types.js'

test('findConfigFile discovers e2e.config.ts and respects explicit paths', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-cfg-'))
  assert.throws(() => findConfigFile(dir), /No e2e\.config/)
  const cfgPath = path.join(dir, 'e2e.config.ts')
  fs.writeFileSync(cfgPath, 'export default {}')
  assert.equal(findConfigFile(dir), cfgPath)
  assert.throws(() => findConfigFile(dir, 'missing.ts'), /not found/)
})

test('resolveConfig resolves relative paths, env overrides, and form factors', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-res-'))
  const raw = defineConfig({
    featuresDir: './bdd/features',
    steps: ['./bdd/steps/**/*.ts'],
    defaultFormFactor: 'tv',
    formFactors: {
      tv: {
        avd: 'TV_1080P',
        inputMode: 'dpad',
        appPackage: 'com.demo.tv',
        appActivity: 'com.demo.MainActivity',
        apk: './apks/demo-tv.apk',
      },
      phone: {
        avd: 'Phone',
        inputMode: 'touch',
        appPackage: 'com.demo.tv',
        appActivity: 'com.demo.MainActivity',
        apk: './apks/demo-phone.apk',
        tagFilter: { include: ['@phone'] },
      },
    },
    stack: {
      composeFile: './docker-compose.yml',
      projectName: 'demo',
      ports: {
        api: { envVar: 'E2E_API_PORT', urlEnvVar: 'E2E_API_URL', basePort: 8080, deviceReversePort: 8080 },
      },
    },
  })

  const cfg = resolveConfig(raw, {
    configPath: path.join(dir, 'e2e.config.ts'),
    formFactor: 'phone',
    env: { E2E_API_PORT: '8099', E2E_AVD: 'CustomPhone', E2E_SKIP_STACK: '1' },
  })

  assert.equal(cfg.featuresDir, path.join(dir, 'bdd', 'features'))
  assert.equal(cfg.featuresDirRelative, 'bdd/features')
  assert.equal(cfg.formFactorName, 'phone')
  assert.equal(cfg.avd, 'CustomPhone')
  assert.equal(cfg.formFactor.resolveApkPath(), path.join(dir, 'apks', 'demo-phone.apk'))
  assert.equal(cfg.ports.api, 8099)
  assert.equal(cfg.urls.api, 'http://localhost:8099')
  assert.equal(cfg.skipStack, true)
})

test('findNewestApk selects the most recently modified matching file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-apk-'))
  const older = path.join(dir, 'app-v1.apk')
  const newer = path.join(dir, 'app-v2.apk')
  fs.writeFileSync(older, '1')
  fs.writeFileSync(newer, '2')
  fs.utimesSync(older, new Date(1000), new Date(1000))
  fs.utimesSync(newer, new Date(5000), new Date(5000))
  assert.equal(findNewestApk(dir, /^app-v.+\.apk$/), newer)
  assert.equal(findNewestApk(path.join(dir, 'missing'), /\.apk$/, 'fallback.apk'), path.join(dir, 'missing', 'fallback.apk'))
})

test('isWholeScreenBox works proportionally for both 1080p and 4K viewports', () => {
  assert.equal(isWholeScreenBox({ x: 0, y: 0, width: 1920, height: 1080 }, { width: 1920, height: 1080 }), true)
  assert.equal(isWholeScreenBox({ x: 0, y: 0, width: 3840, height: 2160 }, { width: 3840, height: 2160 }), true)
  assert.equal(isWholeScreenBox({ x: 100, y: 100, width: 600, height: 400 }, { width: 1920, height: 1080 }), false)
  assert.equal(isWholeScreenBox({ x: 100, y: 100, width: 600, height: 400 }, { width: 3840, height: 2160 }), false)
})
