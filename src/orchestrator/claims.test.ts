import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { pathToFileURL } from 'node:url'
import { claim, claimDevice, claimLane, isDeviceInUse, isPortFree } from './claims.js'

function tempDir(t: TestContext): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claims-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid
const allFree = async () => true

test('a claim is held until it is released, and leaves nothing behind', (t) => {
  const dir = tempDir(t)
  const release = claim('x', dir)
  assert.ok(release)
  assert.equal(claim('x', dir), null)
  release()
  assert.deepEqual(fs.readdirSync(dir), [])
  assert.ok(claim('x', dir))
})

test('the claim of a run that was killed does not count and is cleaned up', (t) => {
  const dir = tempDir(t)
  fs.writeFileSync(path.join(dir, `x.${deadPid()}`), '')
  assert.ok(claim('x', dir))
  assert.deepEqual(fs.readdirSync(dir), [`x.${process.pid}`])
})

test('the claim of another live run holds, unless it is from before the last boot', (t) => {
  const dir = tempDir(t)
  const file = path.join(dir, `x.${process.ppid}`)
  fs.writeFileSync(file, '')
  assert.equal(claim('x', dir), null)
  assert.deepEqual(fs.readdirSync(dir), [`x.${process.ppid}`])
  const beforeBoot = Date.now() / 1000 - os.uptime() - 60
  fs.utimesSync(file, beforeBoot, beforeBoot)
  assert.ok(claim('x', dir))
})

test('a leftover with this very pid does not count', (t) => {
  const dir = tempDir(t)
  fs.writeFileSync(path.join(dir, `x.${process.pid}`), '')
  assert.ok(claim('x', dir))
})

test('names that start alike are different claims', (t) => {
  const dir = tempDir(t)
  assert.ok(claim('lane-1', dir))
  assert.ok(claim('lane-10', dir))
})

test('devices of a run are in use, also network serials', (t) => {
  const dir = tempDir(t)
  assert.equal(isDeviceInUse('192.168.1.5:5555', dir), false)
  const release = claimDevice('192.168.1.5:5555', dir)!
  assert.equal(isDeviceInUse('192.168.1.5:5555', dir), true)
  release()
  assert.equal(isDeviceInUse('192.168.1.5:5555', dir), false)
})

test('lanes count up from 0 and are used again after release', async (t) => {
  const dir = tempDir(t)
  const first = await claimLane(dir, allFree)
  const second = await claimLane(dir, allFree)
  assert.deepEqual([first.number, second.number], [0, 1])
  first.release()
  assert.equal((await claimLane(dir, allFree)).number, 0)
})

test('a lane is passed over when its Appium or system port is taken without a claim', async (t) => {
  const dir = tempDir(t)
  const lane = await claimLane(dir, async (port) => port !== 4723 && port !== 8201)
  assert.equal(lane.number, 2)
  assert.deepEqual(fs.readdirSync(dir), [`lane-2.${process.pid}`])
})

test('isPortFree sees a listening server', async () => {
  const server = net.createServer()
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as net.AddressInfo
  assert.equal(await isPortFree(port), false)
  await new Promise((done) => server.close(done))
  assert.equal(await isPortFree(port), true)
})

test('processes that start at the same moment get different lanes, also over a dead claim', async (t) => {
  const dir = tempDir(t)
  fs.writeFileSync(path.join(dir, `lane-0.${deadPid()}`), '')
  const url = pathToFileURL(path.join(import.meta.dirname, 'claims.ts')).href
  const at = Date.now() + 1500
  const script = `const { claimLane } = await import(${JSON.stringify(url)})
    while (Date.now() < ${at}) {}
    console.log((await claimLane(${JSON.stringify(dir)}, async () => true)).number)
    await new Promise((done) => process.stdin.once('data', done)); process.exit(0)`
  const children = Array.from({ length: 6 }, () => spawn(process.execPath, ['--import=tsx', '--input-type=module', '-e', script]))
  const lanes = await Promise.all(children.map((child) => new Promise<number>((done) => child.stdout.once('data', (d) => done(Number(d))))))
  for (const child of children) child.stdin.write('done')
  assert.equal(new Set(lanes).size, 6, `lanes ${lanes}`)
})
