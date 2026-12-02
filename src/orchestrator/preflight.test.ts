import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { gradleWrapper } from './preflight.js'
import { resolveWdioBin } from './runner.js'

test('the Gradle wrapper is named by a path so cmd finds it reliably', () => {
  assert.equal(gradleWrapper(true), '.\\gradlew.bat')
  assert.equal(gradleWrapper(false), './gradlew')
})

test('resolveWdioBin locates an existing wdio.js entrypoint despite package exports', () => {
  const binPath = resolveWdioBin(process.cwd())
  assert.match(binPath, /wdio\.js$/)
  assert.equal(fs.existsSync(binPath), true)
})
