import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function checkReference(run, directory, dialog, window) {
  const root = join(directory, 'pair')
  const chapters = join(root, 'chapters')
  const path = join(chapters, 'trail.md')
  const reference = join(root, 'interview.md')
  await mkdir(chapters, { recursive: true })
  await writeFile(path, '# Trail\n\nWorking notes')
  await writeFile(reference, '# Interview\n\n[Source](https://example.com)\n\n<span onclick="test()">Example</span>')
  await writeFile(join(root, 'ignored.png'), '')
  const original = dialog.showOpenDialog
  const [width, height] = window.getSize()
  const click = selector => run(selector => document.querySelector(selector).click(), selector)
  const wait = async (test, message, ...args) => {
    const deadline = Date.now() + 7000
    while (!await run(test, ...args)) {
      if (Date.now() >= deadline) assert.fail(message)
      await new Promise(resolve => setTimeout(resolve, 25))
    }
  }
  const active = value => document.querySelector('#current-document-name-text').textContent === value
  const peer = value => document.querySelector('#reference-pane article').textContent.includes(value)
  try {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] })
    await click('#preview-mode-btn')
    await click('#document-actions')
    await click('[data-action="folder"]')
    await wait(() => document.querySelector('.folder-list details')?.offsetHeight, 'Folder not opened')
    assert.equal(await run(() => document.querySelectorAll('.folder-list div button').length), 1)
    await click('.folder-list > div > button')
    await wait(active, 'Could not open top level file', 'interview.md')
    await click('.folder-list details summary')
    await wait(() => document.querySelector('.folder-list details button')?.offsetHeight, 'Did not expand a subfolder')
    await click('.folder-list details button')
    await wait(active, 'Could not open nested file', 'trail.md')
    await click('#go-back')
    await wait(active, 'Back did not restore the interview', 'interview.md')
    await click('#go-forward')
    await wait(active, 'Forward did not return to the trail', 'trail.md')
    await click('#document-actions')
    await click('[data-action="split"]')
    await run(() => {
      const select = document.querySelector('#reference-select')
      select.value = Array.from(select.options).find(item => item.textContent === 'interview.md').value
      select.dispatchEvent(new Event('change'))
    })
    await wait(peer, 'No rendered reference', 'Interview')
    assert.ok(await run(() => {
      const article = document.querySelector('#reference-pane article')
      return !article.isContentEditable && article.querySelector('h1')?.textContent === 'Interview' &&
        !article.querySelector('a[href],[onclick],script') && article.textContent.includes('<span')
    }))
    await click('#reference-mode')
    await wait(peer, 'Source mode failed', '# Interview')
    await click('#reference-mode')
    await wait(() => Boolean(document.querySelector('#reference-pane h1')), 'No preview after switching back')
    await writeFile(reference, '# Interview\n\nUpdated notes')
    await wait(peer, 'External change not reflected in reference', 'Updated notes')
    await click('#markdown-mode-btn')
    await run(() => {
      const source = document.querySelector('#source-editor')
      source.value = '# Unpublished draft'
      source.dispatchEvent(new Event('input', { bubbles: true }))
      document.querySelector('#reference-swap').click()
    })
    await wait(active, 'Did not exchange documents', 'interview.md')
    await wait(peer, 'Last edit missing after exchange', 'Unpublished draft')
    assert.equal(await readFile(path, 'utf8'), '# Trail\n\nWorking notes')
    const separate = vertical => {
      const main = document.querySelector('#content-shell').getBoundingClientRect()
      const pane = document.querySelector('#reference-pane').getBoundingClientRect()
      return main.height > 60 && pane.height > 60 && (vertical ? main.bottom <= pane.top : main.right <= pane.left)
    }
    await wait(separate, 'Wide view should use two columns', false)
    window.setSize(740, 570)
    await wait(separate, 'Narrow view should use two rows', true)
    await click('#reference-swap')
    await wait(active, 'Could not return to the original document', 'trail.md')
    assert.equal(await run(() => document.querySelector('#source-editor').value), '# Unpublished draft')
    await click('#reference-close')
    await click('.folder-list header button:last-child')
    assert.equal(await run(() => document.querySelector('#reference-pane').hidden && document.querySelector('.folder-list').hidden), true)
    await click('#document-actions')
    await click('[data-action="save"]')
    await wait(async () => !(await window.electronAPI.getActiveDocument()).dirty, 'Draft did not save')
    assert.equal(await readFile(path, 'utf8'), '# Unpublished draft')
    assert.equal(await readFile(reference, 'utf8'), '# Interview\n\nUpdated notes')
    console.log('Folder navigation, history, split layout, passive rendering, external refresh and draft exchange passed')
  } finally {
    window.setSize(width, height)
    dialog.showOpenDialog = original
  }
}
