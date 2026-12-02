import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gradleWrapper } from './preflight.js'

test('the Gradle wrapper is named by a path so cmd finds it reliably', () => {
  assert.equal(gradleWrapper(true), '.\\gradlew.bat')
  assert.equal(gradleWrapper(false), './gradlew')
})
