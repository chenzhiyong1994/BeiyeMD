import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function checkWritingTools(run, directory, dialog) {
  const click = (selector) => run(selector => document.querySelector(selector).click(), selector)
  const frames = async () => run(async () => {
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
  })
  const load = async (name, text) => {
    const path = join(directory, name)
    await writeFile(path, text)
    assert.equal(await run(path => window.electronAPI.openFilePaths([path]), path), true)
    await frames()
    return path
  }
  const select = async (selector, collapse = false) => {
    await run((selector, collapse) => {
      const editor = document.querySelector('#editor .ProseMirror')
      const target = editor.querySelector(selector)
      editor.focus()
      target.scrollIntoView({ block: 'center', behavior: 'instant' })
      const range = document.createRange()
      range.selectNodeContents(target)
      if (collapse) range.collapse(false)
      document.getSelection().removeAllRanges()
      document.getSelection().addRange(range)
    }, selector, collapse)
    await frames()
  }
  const key = (key, extra = {}) => run((key, extra) => {
    const editor = document.querySelector('#editor .ProseMirror')
    editor.focus()
    editor.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra }))
  }, key, extra)

  await click('#preview-mode-btn')
  await writeFile(join(directory, 'sample.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="72" height="36"><circle cx="18" cy="18" r="16"/></svg>')
  const article = await load('writing-tools.md', [
    '标记这一段', '- [ ] 先写草稿', '```js\nconst message = "北页"\n```', '![图](sample.svg)',
    '| a | b |\n| --- | --- |\n| 1 | 2 |'
  ].join('\n\n'))
  await select(':scope > p:first-child')
  assert.equal(await run(() => document.querySelector('.writing-bar').hidden), false, '选中文本后显示格式栏')
  await click('[data-format="strong"]')
  assert.equal(await run(() => document.querySelector('.ProseMirror strong')?.textContent), '标记这一段')
  await click('.task-check')
  assert.equal(await run(() => document.querySelector('li[data-item-type=task]').dataset.checked), 'true')
  assert.equal(await run(() => document.querySelector('.code-block .syntax-keyword')?.textContent), 'const')
  await run(() => {
    const language = document.querySelector('.code-controls select')
    language.value = 'typescript'
    language.dispatchEvent(new Event('change', { bubbles: true }))
  })
  assert.equal(await run(() => document.querySelector('.code-block pre').dataset.language), 'typescript')
  await run(() => {
    const image = document.querySelector('.ProseMirror img:not(.ProseMirror-separator)')
    image.scrollIntoView({ block: 'center', behavior: 'instant' })
    image.click()
    document.querySelector('[data-image-action="zoom"]').click()
  })
  assert.equal(await run(() => document.querySelector('.image-inspector').open), true)
  await run(() => {
    document.querySelector('.image-inspector input').value = '示例圆形'
    document.querySelector('.image-inspector form').requestSubmit()
  })
  assert.equal(await run(() => document.querySelector('.ProseMirror img:not(.ProseMirror-separator)').alt), '示例圆形')
  await select('td p', true)
  await run(() => {
    const cell = document.querySelector('.ProseMirror td')
    const box = cell.getBoundingClientRect()
    cell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.x, clientY: box.y }))
  })
  assert.equal(await run(() => Boolean(document.querySelector('.table-toolbar.table-context:not([hidden])'))), true)
  await click('[data-table-action="addRow"]')
  assert.equal(await run(() => document.querySelector('.ProseMirror table').rows.length), 3)
  await select('tr:last-child td:last-child p', true)
  await key('Tab')
  assert.equal(await run(() => document.querySelector('.ProseMirror table').rows.length), 4)
  await click('[data-shortcut-action="save"]')
  for (let attempt = 0; attempt < 60 && !(await readFile(article, 'utf8')).includes('示例圆形'); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  const saved = await readFile(article, 'utf8')
  assert.match(saved, /\[x\] 先写草稿/iu)
  assert.match(saved, /typescript\s+const message/u)
  assert.match(saved, /!\[示例圆形\]\(sample\.svg/u)
  assert.doesNotMatch(saved, /复制代码|beiye-asset:/u)

  await load('insert-test.md', '')
  await select('p', true)
  await key('/')
  assert.equal(await run(() => document.querySelectorAll('.writing-menu:not([hidden]) [data-insert]').length), 15)
  await key('ArrowDown')
  await key('Enter')
  assert.equal(await run(() => Boolean(document.querySelector('.ProseMirror h2'))), true)

  const choose = dialog.showOpenDialog
  try {
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })
    await load('cancel-image.md', '')
    await select('p', true)
    await key('/')
    await click('[data-insert="image"]')
    await frames()
    assert.equal(await run(() => document.querySelector('.ProseMirror').textContent), '')
  } finally {
    dialog.showOpenDialog = choose
  }
  console.log('Selection formatting, task, code language, image description, table navigation and slash insertion passed')

  await load('palette-lines.md', '首行跳转目标\n\n下一行跳转目标')
  await select('p:first-child')
  await click('[data-shortcut-action="search"]')
  assert.equal(await run(() => document.querySelector('.find-query input').value), '首行跳转目标')
  assert.equal(await run(() => document.querySelector('.find-substitute').hidden), true)
  await click('.find-replace-toggle')
  await run(() => {
    const [query, replacement] = document.querySelectorAll('.find-replace-panel input')
    query.value = '跳转目标'
    query.dispatchEvent(new Event('input', { bubbles: true }))
    replacement.value = '已处理'
    replacement.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click('.find-replace-panel [aria-label="全部替换"]')
  assert.equal(await run(() => document.querySelector('.find-confirm-all').textContent), '确认替换 2 处')
  assert.equal(await run(() => document.querySelector('.ProseMirror').textContent.includes('已处理')), false)
  await click('.find-confirm-all')
  assert.equal(await run(() => document.querySelector('.ProseMirror').textContent), '首行已处理下一行已处理')
  await click('.find-replace-panel [aria-label="关闭"]')
  await key('z', { keyCode: 90, ctrlKey: process.platform !== 'darwin', metaKey: process.platform === 'darwin' })
  assert.equal(await run(() => document.querySelector('.ProseMirror').textContent), '首行跳转目标下一行跳转目标')

  await click('[data-shortcut-action="quick-open"]')
  await run(async () => {
    const input = document.querySelector('.command-palette-input-shell input')
    input.value = '跳转目标'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    for (let i = 0; i < 80 && !document.querySelector('.command-palette-line'); i++) {
      await new Promise(requestAnimationFrame)
    }
  })
  assert.deepEqual(await run(() => [...document.querySelectorAll('.command-palette-line')].map(item => item.textContent)), ['第 1 行', '第 3 行'])
  await click('[data-palette-index="1"]')
  await run(async () => {
    for (let i = 0; i < 80 && document.querySelector('.find-replace-panel').hidden; i++) await new Promise(requestAnimationFrame)
  })
  assert.equal(await run(() => document.querySelector('.find-replace-counter').textContent), '2 / 2')
  await click('.find-replace-panel [aria-label="关闭"]')
  console.log('Search selection, confirmed replace all, single-step undo and quick-open lines passed')

  const nested = '# 章节\n\n## 子标题\n\n折叠内容\n\n# 下一章\n\n结束\n'
  await load('folds.md', nested)
  await click('#outline-tab')
  await frames()
  assert.equal(await run(() => document.querySelectorAll('.outline-item').length), 3)
  await click('.outline-rail.expandable')
  assert.equal(await run(() => document.querySelector('[data-outline-index="1"]').hidden), true)
  await click('.outline-rail.expandable')
  assert.equal(await run(() => document.querySelector('[data-outline-index="1"]').hidden), false)
  await select('h2 + p', true)
  await click('.ProseMirror h1 .heading-toggle')
  assert.deepEqual(await run(() => [...document.querySelectorAll('.ProseMirror > *')].map(element => !!element.offsetHeight)),
    [true, false, false, true, true], '折叠只隐藏该节，保留下一章')
  await select('h1', true)
  await key('Delete', { keyCode: 46 })
  assert.equal(await run(() => !!document.querySelector('.ProseMirror h2')?.offsetHeight), true, '折叠边界删除前先展开正文')
  await click('.ProseMirror h1 .heading-toggle')
  await click('[data-outline-index="1"] .outline-jump')
  await frames()
  assert.equal(await run(() => !!document.querySelector('.ProseMirror h2').offsetHeight), true, '大纲跳转展开目标章节')
  assert.equal(await run(() => document.querySelector('.outline-item.active')?.dataset.outlineIndex), '1')
  await click('.ProseMirror h2 .heading-toggle')
  assert.equal(await run(() => document.querySelector('.ProseMirror h2 + p').offsetHeight), 0)
  await click('[data-shortcut-action="search"]')
  await run(() => {
    const query = document.querySelector('.find-query input')
    query.value = '折叠内容'
    query.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await frames()
  assert.equal(await run(() => !!document.querySelector('.ProseMirror h2 + p').offsetHeight), true, '搜索展开命中的章节')
  await click('.find-replace-panel [aria-label="关闭"]')
  assert.equal(await run(() => document.querySelector('#document-state').classList.contains('is-dirty')), false)
  await click('#markdown-mode-btn')
  await frames()
  assert.equal(await run(() => document.querySelector('#source-editor').value), nested)
  await click('#preview-mode-btn')
  await click('#documents-tab')
  console.log('Outline navigation and folding, search reveal and unchanged Markdown passed')
}
