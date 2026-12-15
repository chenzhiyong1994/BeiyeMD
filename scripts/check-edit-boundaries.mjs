import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function checkEditBoundaries(run, directory, dialog) {
  const a = join(directory, 'meeting.md')
  const b = join(directory, 'interview.md')
  const pause = (ms = 300) => new Promise((resolve) => setTimeout(resolve, ms))
  const click = (selector) => run(selector => document.querySelector(selector).click(), selector)
  const preview = () => run(() => document.querySelector('.ProseMirror').textContent)
  const activate = async (name) => {
    await run(name => [...document.querySelectorAll('.document-main')].find(row => row.innerText.includes(name)).click(), name)
    await pause()
  }
  const edit = async (suffix, immediate) => {
    assert.ok(await run((suffix, immediate) => {
      const editor = document.querySelector('.ProseMirror')
      editor.focus()
      const range = document.createRange()
      range.selectNodeContents(editor.lastElementChild)
      range.collapse(false)
      getSelection().removeAllRanges()
      getSelection().addRange(range)
      const inserted = document.execCommand('insertText', false, suffix)
      if (immediate === 'save') document.querySelector('[data-shortcut-action="save"]').click()
      else if (immediate) [...document.querySelectorAll('.document-main')].find(row => row.innerText.includes(immediate)).click()
      return inserted
    }, suffix, immediate))
  }
  const undo = async () => {
    await run(() => {
      const editor = document.querySelector('.ProseMirror')
      editor.focus()
      editor.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'z', keyCode: 90, ctrlKey: window.electronAPI.platform !== 'darwin',
        metaKey: window.electronAPI.platform === 'darwin', bubbles: true, cancelable: true
      }))
    })
    await pause()
  }
  const save = () => click('[data-shortcut-action="save"]')
  await writeFile(a, '会议')
  await writeFile(b, '访谈')
  await click('#preview-mode-btn')
  assert.equal(await run(paths => window.electronAPI.openFilePaths(paths), [b, a]), true)
  await pause()
  await edit('最后一个字', 'save')
  await pause()
  assert.equal((await readFile(a, 'utf8')).trim(), '会议最后一个字', '立即保存应包含末笔输入')
  await edit('追加', 'interview.md')
  await pause()
  await undo()
  assert.equal(await preview(), '访谈', '不能把其他文档撤回到此处')
  await activate('meeting.md')
  assert.equal(await preview(), '会议最后一个字追加')
  await undo()
  assert.equal(await preview(), '会议最后一个字', '切回后保留独立的撤销记录')
  await edit('源码')
  await click('#markdown-mode-btn')
  const source = () => run(() => document.querySelector('#source-editor').value.trim())
  assert.equal(await source(), '会议最后一个字源码')
  await click('#current-document-name')
  await run(() => {
    const input = document.querySelector('#document-name-input')
    input.value = 'renamed.md'
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  await pause()
  const renamed = join(directory, 'renamed.md')
  assert.equal((await readFile(renamed, 'utf8')).trim(), '会议最后一个字')
  assert.equal(await run(() => document.querySelector('#document-state').textContent), '未保存')
  await activate('interview.md')
  await activate('renamed.md')
  assert.equal(await source(), '会议最后一个字源码')
  await writeFile(renamed, '外部版本')
  await pause(500)
  const previous = dialog.showMessageBox
  let asked = false
  dialog.showMessageBox = async (_, options) => {
    asked = true
    return { response: options.cancelId }
  }
  try {
    await save()
    await pause()
    assert.equal(asked, true)
    assert.equal(await readFile(renamed, 'utf8'), '外部版本')
    assert.equal(await source(), '会议最后一个字源码')
  } finally {
    dialog.showMessageBox = previous
  }
  console.log('Immediate save, switching, independent undo, rename and external conflicts passed')
  await activate('interview.md')
  const setSource = text => run(text => {
    const source = document.querySelector('#source-editor')
    source.value = text
    source.dispatchEvent(new Event('input', { bubbles: true }))
  }, text)
  await setSource('另外的文档')
  await activate('renamed.md')
  await activate('interview.md')
  await run(() => document.querySelector('#source-editor').dispatchEvent(new KeyboardEvent('keydown', { ctrlKey: true, key: 'z' })))
  assert.equal(await source(), '访谈')
  await pause()
  await writeFile(b, '外部更新')
  await pause(500)
  assert.equal(await source(), '外部更新')
  await setSource(Array.from({length: 120}, (_, i) => 'Row ' + i + ' testing the multi-page PDF layout.').join('\n\n'))
  await click('#preview-mode-btn')
  await click('[data-shortcut-action="search"]')
  const pdf = join(directory, 'test-print.pdf')
  const choose = dialog.showSaveDialog
  dialog.showSaveDialog = async () => ({ filePath: pdf, canceled: false })
  try {
    assert.ok(await run(() => window.electronAPI.exportPDF()))
    const bytes = await readFile(pdf)
    assert.ok((bytes.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length > 1, '导出长文必须包含多页')
    assert.equal(await run(() => document.querySelector('.find-replace-panel').hidden), false)
  } finally {
    dialog.showSaveDialog = choose
  }
  await click('.find-replace-panel [aria-label="关闭"]')
  console.log('Source undo, live refresh and multi-page PDF passed')
}
