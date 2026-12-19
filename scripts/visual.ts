import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { runningInVisualContainer, PLAYWRIGHT_IMAGE, VISUAL_WS_ENDPOINT_ENV } from './lib/visual-browser.ts'

const SERVER_PORT = 3000
const SERVER_START_TIMEOUT_MS = 180_000
const PROBE_TIMEOUT_MS = 5_000
const RUN_LABEL = `emul.visual.run=${randomUUID()}`

const root = path.resolve(import.meta.dirname, '..')

class VisualPassError extends Error {}

function fail(message: string): never {
  throw new VisualPassError(message)
}

function installedPlaywrightVersion(): string {
  const manifest: unknown = JSON.parse(readFileSync(path.join(root, 'node_modules/playwright/package.json'), 'utf8'))
  if (typeof manifest !== 'object' || manifest === null || !('version' in manifest) || typeof manifest.version !== 'string') {
    fail('Cannot read the version of the installed `playwright` package.')
  }
  return manifest.version
}

function checkImageMatchesPlaywright() {
  const imageVersion = /:v(\d+\.\d+\.\d+)-/.exec(PLAYWRIGHT_IMAGE)?.[1]
  const installed = installedPlaywrightVersion()
  if (imageVersion !== installed) {
    fail(`The Playwright image is ${imageVersion ?? 'unknown'} but the installed \`playwright\` is ${installed}. Match the image in scripts/lib/visual-browser.ts and .github/workflows/ci-build.yml to the installed version, then run \`pnpm test:visual:update\`.`)
  }
}

function checkDocker() {
  if (spawnSync('docker', ['info'], { stdio: 'ignore' }).status !== 0) fail('The visual pass needs a running Docker engine.')
}

let currentChild: ChildProcess | undefined

function run(command: string, args: string[]) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    currentChild = child
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()))
    child.on('error', reject)
    child.on('close', (code) => {
      currentChild = undefined
      resolve({ code, stdout, stderr })
    })
  })
}

function removeContainers() {
  const ids = spawnSync('docker', ['ps', '--all', '--quiet', '--filter', `label=${RUN_LABEL}`], { encoding: 'utf8' }).stdout?.split('\n').filter(Boolean)
  if (ids?.length) spawnSync('docker', ['rm', '--force', ...ids], { stdio: 'ignore' })
}

async function startBrowserServer(): Promise<string> {
  const version = installedPlaywrightVersion()
  const started = await run('docker', [
    'run', '--detach', '--init', '--ipc=host',
    '--user', 'pwuser', '--workdir', '/home/pwuser',
    '--label', RUN_LABEL,
    '--publish', `127.0.0.1::${SERVER_PORT}`,
    PLAYWRIGHT_IMAGE,
    '/bin/sh', '-c', `npx -y playwright@${version} run-server --port ${SERVER_PORT} --host 0.0.0.0`,
  ])
  const containerId = started.stdout.trim()
  if (started.code !== 0 || !containerId) fail(`Cannot start the Playwright container:\n${started.stderr}`)

  const port = await run('docker', ['port', containerId, String(SERVER_PORT)])
  const hostPort = /:(\d+)\s*$/m.exec(port.stdout)?.[1]
  if (!hostPort) fail('Cannot read the published port of the Playwright container.')
  const wsEndpoint = `ws://127.0.0.1:${hostPort}/`

  const deadline = Date.now() + SERVER_START_TIMEOUT_MS
  while (Date.now() < deadline) {
    const status = await run('docker', ['inspect', '--format', '{{.State.Status}}', containerId])
    if (status.stdout.trim() !== 'running') {
      const logs = await run('docker', ['logs', containerId])
      fail(`The Playwright container stopped before its server started:\n${logs.stdout}${logs.stderr}`)
    }
    if (await browserServerAnswers(wsEndpoint)) return wsEndpoint
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  fail(`The Playwright server did not answer in ${SERVER_START_TIMEOUT_MS / 1000} s.`)
}

async function browserServerAnswers(wsEndpoint: string) {
  try {
    const browser = await chromium.connect(wsEndpoint, { timeout: PROBE_TIMEOUT_MS })
    await browser.close()
    return true
  } catch {
    return false
  }
}

function runVitest(wsEndpoint: string | undefined, args: string[]) {
  return new Promise<number>((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'node_modules/vitest/vitest.mjs'), 'run', '--config', 'vitest.visual.config.ts', ...args], {
      cwd: root,
      stdio: 'inherit',
      env: wsEndpoint ? { ...process.env, [VISUAL_WS_ENDPOINT_ENV]: wsEndpoint } : process.env,
    })
    currentChild = child
    child.on('error', reject)
    child.on('close', (code) => {
      currentChild = undefined
      resolve(code ?? 1)
    })
  })
}

function stop(signal: NodeJS.Signals, exitCode: number) {
  const child = currentChild
  const exit = () => {
    removeContainers()
    process.exit(exitCode)
  }
  if (!child || child.exitCode !== null || child.signalCode !== null) return exit()
  child.once('close', exit)
  child.kill(signal)
  setTimeout(() => child.kill('SIGKILL'), 5_000).unref()
}

process.on('SIGINT', () => stop('SIGINT', 130))
process.on('SIGTERM', () => stop('SIGTERM', 143))

const args = process.argv.slice(2)
if (args[0] === '--') args.shift()

try {
  checkImageMatchesPlaywright()
  if (runningInVisualContainer()) {
    process.exitCode = await runVitest(undefined, args)
  } else {
    checkDocker()
    process.exitCode = await runVitest(await startBrowserServer(), args)
  }
} catch (error) {
  if (!(error instanceof VisualPassError)) throw error
  console.error(error.message)
  process.exitCode = 1
} finally {
  removeContainers()
}
