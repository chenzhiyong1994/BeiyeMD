import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { once } from 'node:events'

// The caller's window may contain intentional conflicts. Use the real New
// Window menu item to exercise the preload bridge in a fresh session.
export async function checkLocalFiles(_run, directory, dialog, window) {
  const { app, Menu } = await import('electron')
  const folder = join(directory, 'local-files')
  const pages = join(folder, 'chapters')
  const a = join(folder, 'draft.md')
  const b = join(folder, 'notes.md')
  const c = join(pages, 'week 1.md')
  await mkdir(pages, { recursive: true })
  await Promise.all([
    writeFile(a, '[Read](chapters/week%201.md#intro)'),
    writeFile(b, 'Notes'),
    writeFile(c, '# Intro'),
    writeFile(join(folder, 'ignore.txt'), 'Excluded')
  ])
  const items = Menu.getApplicationMenu().items.flatMap(item => item.submenu?.items ?? [])
  const positions = items.find(item => ['记住文件阅读位置', 'Remember Reading Positions', '記住檔案閱讀位置'].includes(item.label))
  assert.ok(positions)
  const initiallyChecked = positions.checked
  const nextWindow = once(app, 'browser-window-created')
  items.find(item => item.accelerator === 'CmdOrCtrl+N').click()
  const [, isolated] = await nextWindow
  const run = (action, ...args) => isolated.webContents.executeJavaScript(
    `(${action.toString()})(...${JSON.stringify(args)})`
  )
  const original = {
    showOpenDialog: dialog.showOpenDialog,
    showSaveDialog: dialog.showSaveDialog,
    showMessageBox: dialog.showMessageBox
  }
  const unexpected = []
  const decisions = []
  dialog.showOpenDialog = async (owner, options) => {
    if (owner === isolated && options.properties.includes('openDirectory')) return { filePaths: [folder], canceled: false }
    unexpected.push('open')
    return { filePaths: [], canceled: true }
  }
  dialog.showSaveDialog = async () => {
    unexpected.push('save')
    return { canceled: true }
  }
  dialog.showMessageBox = async (owner, options) => {
    if (owner === isolated && decisions.length) return { response: decisions.shift() }
    unexpected.push(options?.message ?? 'dialog')
    return { response: options?.cancelId ?? 2 }
  }
  try {
    if (isolated.webContents.isLoading()) await once(isolated.webContents, 'did-finish-load')
    await run(async () => {
      while (!document.querySelector('.ProseMirror')) await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
    })
    const listing = await run(() => window.electronAPI.chooseFolder())
    assert.deepEqual(listing.entries.map(item => item.name), ['chapters', 'draft.md', 'notes.md'])
    const sub = await run(path => window.electronAPI.readFolder(path), listing.entries[0].path)
    assert.equal(sub.entries[0].name, 'week 1.md')
    assert.equal(await run(path => window.electronAPI.readFolder(path), directory), null)
    assert.equal(await run(paths => window.electronAPI.openFilePaths(paths), [b, a]), true)
    const active = () => run(() => window.electronAPI.getActiveDocument())
    const documents = async () => (await run(() => window.electronAPI.getDocuments())).documents
    const [notes, draft] = await documents()
    assert.equal((await active()).id, draft.id)
    const linked = await run(() => window.electronAPI.openDocumentLink('chapters/week%201.md#intro'))
    assert.equal(linked.anchor, 'intro')
    assert.equal((await active()).path, c)
    assert.equal((await active()).id, linked.id)
    assert.equal(await run(() => window.electronAPI.openDocumentLink('ignore.txt')), null)
    assert.ok(await run(id => window.electronAPI.pinDocument(id, true), draft.id))
    assert.ok(await run((id, before) => window.electronAPI.moveDocument(id, before), linked.id, notes.id))
    assert.deepEqual((await documents()).map(doc => doc.id), [draft.id, linked.id, notes.id])
    assert.equal((await documents())[0].pinned, true)

    const position = { cursorRatio: 0.54, scrollRatio: 0.28 }
    if (!initiallyChecked) {
      await run((id, anchor) => window.electronAPI.rememberPosition(id, anchor), linked.id, position)
      assert.equal((await active()).position, undefined)
      positions.click()
    }
    await run((id, anchor) => window.electronAPI.rememberPosition(id, anchor), linked.id, position)
    assert.deepEqual((await active()).position, position)
    decisions.push(1)
    assert.ok(await run(id => window.electronAPI.closeDocument(id, { id, content: 'Discard this', dirty: true }), linked.id))
    assert.equal(decisions.length, 0)
    assert.ok(await run(() => window.electronAPI.reopenClosed()))
    assert.equal((await active()).content, '# Intro')
    assert.deepEqual((await active()).position, position)
    assert.equal(await readFile(c, 'utf8'), '# Intro')

    assert.ok(await run(async (draft, notes) => {
      const api = window.electronAPI
      await api.activateDocument(draft.id)
      await api.activateDocument(notes.id, { id: draft.id, content: 'Edited draft', dirty: true })
      while (document.querySelector('.document-row.active [data-document-id]')?.dataset.documentId !== notes.id ||
        document.querySelector('.ProseMirror').textContent !== 'Notes') await new Promise(requestAnimationFrame)
      document.querySelector('#markdown-mode-btn').click()
      const source = document.querySelector('#source-editor')
      source.value = 'Edited notes'
      source.dispatchEvent(new Event('input', { bubbles: true }))
      return api.saveAll()
    }, draft, notes))
    assert.equal(await readFile(a, 'utf8'), 'Edited draft')
    assert.equal(await readFile(b, 'utf8'), 'Edited notes')
    assert.ok((await documents()).every(document => !document.dirty))

    // Closing immediately after a keystroke must still retrieve the last edit.
    await run(() => {
      const source = document.querySelector('#source-editor')
      source.value += ' before close'
      source.dispatchEvent(new Event('input', { bubbles: true }))
    })
    decisions.push(0)
    const closed = once(isolated, 'closed')
    isolated.close()
    await closed
    assert.equal(decisions.length, 0)
    assert.equal(await readFile(b, 'utf8'), 'Edited notes before close')
    assert.deepEqual(unexpected, [])
    console.log('Local folder, relative links, reading positions, pin/order, reopen, save all and close handshake passed')
  } finally {
    if (positions.checked !== initiallyChecked) positions.click()
    Object.assign(dialog, original)
    if (!isolated.isDestroyed()) isolated.destroy()
    if (!window.isDestroyed()) window.focus()
  }
}
