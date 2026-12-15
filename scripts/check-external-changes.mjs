import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function checkExternalChanges(run, directory, dialog) {
  const path = join(directory, 'watch-changes.md')
  const copy = join(directory, 'watch-changes-copy.md')
  const click = selector => run(selector => document.querySelector(selector).click(), selector)
  const wait = async (test, message, ...args) => {
    const deadline = Date.now() + 5000
    while (!await run(test, ...args)) {
      if (Date.now() >= deadline) assert.fail(message)
      await new Promise(resolve => setTimeout(resolve, 25))
    }
  }
  const lines = Array.from({ length: 120 }, (_, i) => 'Paragraph ' + (i + 1))
  const text = () => lines.join('\n')
  await writeFile(path, text())
  await click('#preview-mode-btn')
  assert.ok(await run(path => window.electronAPI.openFilePaths([path]), path))
  const previewContains = value => document.querySelector('#editor .ProseMirror').textContent.includes(value)
  await wait(previewContains, 'The fixture did not open', 'Paragraph 120')

  // Wait for each independent watch event. The comparison must retain the
  // first version even when a second editor writes several times in a row.
  lines[2] = 'Intermediate version'
  await writeFile(path, text())
  await wait(previewContains, 'First external edit was not applied', lines[2])
  lines[2] = 'Updated near the start'
  lines[110] = 'Updated near the end'
  await writeFile(path, text())
  await wait(previewContains, 'Second external edit was not applied', lines[110])
  assert.equal(await run(() => document.querySelector('#external-changes').getBoundingClientRect().width > 0), true)
  await click('#external-changes')
  const comparison = () => run(() => document.querySelector('#external-comparison').innerText)
  const first = await comparison()
  assert.match(first, /Paragraph 3/u)
  assert.doesNotMatch(first, /Intermediate version/u)
  assert.ok(first.includes(lines[2]))
  assert.ok(await run(() => document.querySelector('#external-comparison').getBoundingClientRect().top >=
    document.querySelector('#content-shell').getBoundingClientRect().bottom))
  const atLine = n => {
    const source = document.querySelector('#source-editor')
    return source.clientHeight > 0 && source.value.slice(0, source.selectionStart).split('\n').length === n
  }
  await click('[data-change="next"]')
  await wait(atLine, 'Next change should jump to line 111', 111)
  assert.ok((await comparison()).includes(lines[110]))
  await click('[data-change="previous"]')
  await wait(atLine, 'Previous change should jump back to line 3', 3)
  await click('[data-change="close"]')
  await click('[data-change="dismiss"]')

  const draft = text().replace(lines[2], 'My local draft')
  await run(value => {
    const source = document.querySelector('#source-editor')
    source.value = value
    source.dispatchEvent(new Event('input', { bubbles: true }))
  }, draft)
  await wait(async draft => (await window.electronAPI.getActiveDocument()).content === draft, 'Draft did not sync', draft)
  lines[2] = 'Conflicting disk version'
  await writeFile(path, text())
  await wait(() => document.querySelector('.external-conflict #external-changes')?.clientWidth > 0, 'Conflict not signaled')
  await click('#external-changes')
  await wait(value => document.querySelector('#external-comparison').innerText.includes(value), 'No disk comparison', lines[2])
  assert.match(await comparison(), /My local draft/u)
  assert.equal(await run(() => document.querySelector('#source-editor').value), draft)
  const choose = dialog.showSaveDialog
  try {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: copy })
    await click('[data-change="save-as"]')
    await wait(async copy => (await window.electronAPI.getActiveDocument()).path === copy, 'Save a copy failed', copy)
    assert.equal(await readFile(path, 'utf8'), text())
    assert.equal(await readFile(copy, 'utf8'), draft)
    await wait(() => document.querySelector('#external-comparison').hidden, 'Resolved comparison stayed open')
  } finally {
    dialog.showSaveDialog = choose
  }
  console.log('External edit coalescing, line navigation, conflict comparison and saving a copy passed')

  const paragraphs = join(directory, 'reading-location.md')
  const body = Array.from({ length: 140 }, (_, i) => 'A passage about the trail ' + i).join('\n\n')
  const addition = Array.from({ length: 30 }, (_, i) => 'Added passage ' + i).join('\n\n') + '\n\n'
  await writeFile(paragraphs, body)
  await click('#preview-mode-btn')
  assert.ok(await run(path => window.electronAPI.openFilePaths([path]), paragraphs))
  await wait(previewContains, 'Reading fixture missing', 'trail 139')
  const target = 'A passage about the trail 65'
  const position = (target, scroll) => {
    const p = Array.from(document.querySelectorAll('#editor .ProseMirror > p')).find(p => p.textContent === target)
    if (scroll) p.scrollIntoView({ block: 'center', behavior: 'instant' })
    return p.getBoundingClientRect().top
  }
  const before = await run(position, target, true)
  await writeFile(paragraphs, addition + body)
  await wait(previewContains, 'Paragraphs not inserted', 'Added passage 29')
  assert.ok(Math.abs(await run(position, target, false) - before) <= 2, 'Prepending content moved the visible paragraph')
  await click('#markdown-mode-btn')
  await run(target => {
    const s = document.querySelector('#source-editor')
    const start = s.value.indexOf(target)
    s.setSelectionRange(start, start)
  }, target)
  await writeFile(paragraphs, body)
  await wait(text => document.querySelector('#source-editor').value === text, 'Source did not update', body)
  assert.equal(await run(() => document.querySelector('#source-editor').selectionStart), body.indexOf(target))
  console.log('External edits preserve the preview paragraph and source cursor across insertions and deletions')
}
