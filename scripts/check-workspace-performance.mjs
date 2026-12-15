// Optional desktop check. Build first, then run:
// node scripts/check-workspace-performance.mjs
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const ready = 'BEIYEMD_WORKSPACE_EDITABLE'
const names = ['Alpha', 'Beta', 'One', 'Two', 'Three']
const trials = 3
const round = value => Math.round(value * 10) / 10
const sampleText = name => [
  '# ' + name,
  ...Array.from({ length: 28 }, (_, i) => [
    '## ' + (i + 1) + ' 工作记录',
    '北页工作区中的普通文档。Review the **project notes** and check the next item.',
    '- 记录进展\n- 核对下一步'
  ].join('\n\n'))
].join('\n\n') + '\n'

if (process.versions.electron) {
  const { app, BrowserWindow } = await import('electron')
  const deadline = setTimeout(() => {
    console.error('Workspace performance check timed out')
    app.exit(1)
  }, 120_000)
  try {
    await app.whenReady()
    while (!BrowserWindow.getAllWindows().length) await wait(5)
    const window = BrowserWindow.getAllWindows()[0]
    const contents = window.webContents
    if (contents.isLoading()) await new Promise(resolve => contents.once('did-finish-load', resolve))
    const run = (action, ...args) => contents.executeJavaScript(
      `(${action.toString()})(...${JSON.stringify(args)})`
    )
    await run(async () => {
      for (;;) {
        const editor = document.querySelector('.ProseMirror')
        if (editor?.isContentEditable && editor.clientHeight && editor.querySelector('h1')?.textContent === 'Alpha') {
          editor.focus({ preventScroll: true })
          if (document.activeElement === editor) return
        }
        await new Promise(requestAnimationFrame)
      }
    })
    console.log(ready)
    if (Number(process.env.BEIYEMD_SAMPLE) === trials) {
      const files = names.map(name => join(process.env.BEIYEMD_SAMPLE_FOLDER, name + '.md'))
      const samples = await run(measureSwitches, files[1])
      console.log('Click to first animation frame with the requested document/mode visible. Two warm-ups per case.')
      console.table(Object.entries(samples).map(([action, durations]) => {
        const ordered = [...durations].sort((a, b) => a - b)
        return { action, count: ordered.length, medianMs: round(ordered[Math.floor(ordered.length / 2)]),
          p95Ms: round(ordered[Math.ceil(ordered.length * .95) - 1]) }
      }))
      await measureMemory(app, contents, run, files.slice(2))
    }
    clearTimeout(deadline)
    app.exit(0)
  } catch (error) {
    console.error(error)
    clearTimeout(deadline)
    app.exit(1)
  }
} else {
  const { default: electron } = await import('electron')
  const entry = join(root, 'dist/main/index.js')
  await Promise.all([entry, join(root, 'dist/preload/index.js'), join(root, 'dist/renderer/index.html')].map(path => access(path)))
  const directory = await mkdtemp(join(tmpdir(), 'beiyemd-workspace-perf-'))
  try {
    const profile = join(directory, 'profile')
    const launcher = join(directory, 'runner.cjs')
    await mkdir(profile)
    await Promise.all(names.map(name => writeFile(join(directory, name + '.md'), sampleText(name))))
    await writeFile(launcher, `
      const { app } = require('electron')
      app.setPath('userData', ${JSON.stringify(profile)})
      app.setPath('sessionData', ${JSON.stringify(profile)})
      app.on('browser-window-created', (_event, window) => window.webContents.setBackgroundThrottling(false))
      require(${JSON.stringify(entry)})
      import(${JSON.stringify(import.meta.url)}).catch(error => { console.error(error); app.exit(1) })
    `)
    const env = { ...process.env, BEIYEMD_SAMPLE_FOLDER: directory }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.ELECTRON_RENDERER_URL
    console.log('Built dist via Electron, fixture bytes:', Buffer.byteLength(sampleText('Alpha')))
    console.log('Each trial starts a new process. First profile is empty. Later trials reuse it. OS file caches are not flushed.')
    const startup = []
    for (let index = 1; index <= trials; index++) {
      const start = performance.now()
      const child = spawn(electron, [launcher, join(directory, 'Alpha.md')], {
        cwd: root, env: { ...env, BEIYEMD_SAMPLE: String(index) }, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true
      })
      const lines = createInterface({ input: child.stdout })
      lines.on('line', line => {
        if (line === ready) startup.push({ trial: index, profile: index === 1 ? 'fresh' : 'reused', startMs: round(performance.now() - start) })
        else console.log(line)
      })
      const code = await new Promise((resolve, reject) => {
        child.once('error', reject)
        child.once('close', resolve)
      })
      assert.equal(code, 0, 'Electron performance sample failed')
      assert.equal(startup.length, index, 'The editable preview signal was missing')
    }
    console.log('Spawn to focused editable preview, including launcher and readiness signaling overhead.')
    console.table(startup)
  } finally {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()))
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

// Executed in the renderer. Observe the requested content and visible surface,
// rather than timing only the promise returned by the IPC call.
async function measureSwitches(otherPath) {
  const api = window.electronAPI
  const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())))
  const preview = name => document.querySelector('.ProseMirror')?.clientHeight > 0 &&
    document.querySelector('.ProseMirror h1')?.textContent === name
  const source = document.getElementById('source-editor')
  const samples = { document: [], toSource: [], toPreview: [] }
  if (!await api.openFilePaths([otherPath])) throw new Error('Could not open second document')
  while (!preview('Beta')) await frame()
  const docs = (await api.getDocuments()).documents
  if (docs.length !== 2) throw new Error('Unexpected number of open files')
  const measure = async (selector, settled, list, round) => {
    const control = document.querySelector(selector)
    if (!control) throw new Error('Missing control ' + selector)
    await frame()
    const start = performance.now()
    let end
    do {
      if (end === undefined) control.click()
      end = await frame()
      if (end - start > 5000) throw new Error('Switch did not settle: ' + selector)
    } while (!settled())
    if (round >= 2) list.push(end - start)
  }
  for (let i = 0; i < 22; i++) {
    const doc = docs[i % 2]
    const name = doc.name.slice(0, -3)
    await measure(`[data-document-id="${doc.id}"]`, () => preview(name), samples.document, i)
    await measure('#markdown-mode-btn', () => source.clientHeight > 0 && source.value.startsWith('# ' + name + '\n'), samples.toSource, i)
    await measure('#preview-mode-btn', () => preview(name), samples.toPreview, i)
  }
  return samples
}

async function measureMemory(app, contents, run, paths) {
  const inspector = contents.debugger
  const samples = []
  const mib = bytes => round(bytes / 1024 / 1024)
  const cycle = async paths => {
    const api = window.electronAPI
    if (!await api.openFilePaths(paths)) throw new Error('Open failed')
    const { documents } = await api.getDocuments()
    if (documents.length !== 2 + paths.length) throw new Error('Missing cycle documents')
    for (const document of documents.slice(2).reverse()) {
      if (!await api.closeDocument(document.id)) throw new Error('Close failed')
    }
    const state = await api.getDocuments()
    if (state.documents.length !== 2 || state.documents.some(doc => doc.dirty)) throw new Error('Cycle did not return to baseline')
    await new Promise(requestAnimationFrame)
  }
  // Warm up the file watcher, recent list, and document views before baseline.
  await run(cycle, paths)
  inspector.attach()
  try {
    for (let step = 0; step <= 12; step++) {
      if (step > 0) await run(cycle, paths)
      if (step % 3 !== 0) continue
      await wait(500)
      await inspector.sendCommand('HeapProfiler.collectGarbage')
      const heap = await inspector.sendCommand('Runtime.getHeapUsage')
      const dom = await inspector.sendCommand('Memory.getDOMCounters')
      const renderer = app.getAppMetrics().find(metric => metric.pid === contents.getOSProcessId())
      assert.ok(renderer)
      samples.push({
        cycles: step, rendererJsMiB: mib(heap.usedSize), rendererWorkingSetMiB: mib(renderer.memory.workingSetSize * 1024),
        mainRssMiB: mib(process.memoryUsage().rss), domNodes: dom.nodes
      })
    }
  } finally {
    if (inspector.isAttached()) inspector.detach()
  }
  console.log('3 files opened and closed per cycle, 2 baseline files retained. Renderer GC before each sample.')
  console.log('Memory trends include caches and allocator behavior. These snapshots alone cannot establish a leak.')
  console.table(samples)
}
