import path from 'node:path'
import { loadConfig } from './config/loader.js'
import { buildWdioTagExpression } from './orchestrator/plan.js'

const e2e = await loadConfig()

process.env.APPIUM_HOME ??= e2e.appiumHome

const toForwardSlashes = (p: string) => p.replace(/\\/g, '/')

export const config: WebdriverIO.Config = {
  runner: 'local',
  specs: [toForwardSlashes(path.join(e2e.featuresDir, '**/*.feature'))],
  maxInstances: 1,
  logLevel: 'warn',
  outputDir: e2e.reportsDir,

  hostname: '127.0.0.1',
  port: e2e.appiumPort,

  capabilities: [
    {
      platformName: 'Android',
      'appium:automationName': 'UiAutomator2',
      'appium:app': e2e.formFactor.resolveApkPath(),
      'appium:appPackage': e2e.formFactor.appPackage,
      'appium:appActivity': e2e.formFactor.appActivity,
      'appium:noReset': true,
      'appium:autoGrantPermissions': true,
      'appium:newCommandTimeout': 300,
      'appium:systemPort': e2e.systemPort,
      ...(e2e.udid ? { 'appium:udid': e2e.udid } : {}),
      ...e2e.capabilities,
    },
  ],

  framework: 'cucumber',
  reporters: ['spec'],
  cucumberOpts: {
    import: e2e.steps.map((entry) => toForwardSlashes(path.resolve(e2e.rootDir, entry))),
    timeout: e2e.timeouts.stepMs,
    tags: buildWdioTagExpression(e2e.excludeTags, e2e.formFactor.tagFilter),
  },
}
