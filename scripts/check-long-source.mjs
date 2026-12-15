import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function checkLongSource(run, directory, window) {
  const longPath = join(directory, 'long-source.md')
  const shortPath = join(directory, 'short-source.md')
  const target = '最后一节的定位标题'
  const replacement = '最后一节已修改'
  const rows = Array.from({ length: 1800 }, (_, i) => `第 ${i + 1} 段 普通文字用于检查长文档查找、切换和末行定位。`)
  const original = ['# 长文档', '', ...rows, '', '## ' + target].join('\n')
  const expected = original.replace(target, replacement)
  const short = '# 短文档\n\n保留原文'
  assert.ok(original.length > 30_000)
  await Promise.all([writeFile(longPath, original), writeFile(shortPath, short)])

  const wait = async (test, message, ...args) => {
    const deadline = Date.now() + 7000
    while (!await run(test, ...args)) {
      if (Date.now() >= deadline) assert.fail(message)
      await new Promise(resolve => setTimeout(resolve, 25))
    }
  }
  const click = selector => run(selector => document.querySelector(selector).click(), selector)
  const lineVisible = title => {
    const viewport = document.querySelector('#long-source .cm-scroller')?.getBoundingClientRect()
    const line = Array.from(document.querySelectorAll('#long-source .cm-line'))
      .find(item => item.textContent.includes(title))?.getBoundingClientRect()
    return Boolean(viewport && line && line.height > 0 && line.top >= viewport.top - 1 && line.bottom <= viewport.bottom + 1)
  }
  const showMatch = async () => {
    await run(text => {
      document.querySelector('#search-current').click()
      const input = document.querySelector('.find-query input')
      input.value = text
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }, target)
    await wait(lineVisible, '查找未定位到长文档的最后一行', target)
    const result = await run(() => ({
      counter: document.querySelector('.find-replace-counter').textContent,
      focused: document.activeElement === document.querySelector('.find-query input'),
      scrolled: document.querySelector('#long-source .cm-scroller').scrollTop > 0,
      numbers: [...document.querySelectorAll('#long-source .cm-lineNumbers .cm-gutterElement')].map(row => Number(row.textContent))
    }))
    assert.equal(result.counter, '1 / 1')
    assert.ok(result.focused && result.scrolled, '末行定位必须滚动编辑区并保留查找输入焦点')
    assert.ok(result.numbers.includes(original.split('\n').length), '长文档行号应覆盖末行')
  }
  const replace = (value, switchTo) => {
    const panel = document.querySelector('.find-replace-panel')
    if (panel.querySelector('.find-substitute').hidden) panel.querySelector('.find-replace-toggle').click()
    const input = panel.querySelector('.find-substitute input')
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
    panel.querySelector('.find-substitute .find-replace-action').click()
    panel.querySelector('.find-query > button:last-child').click()
    // No timer or frame between replacing the match and leaving the document.
    if (switchTo) document.querySelector(`[data-document-id="${switchTo}"]`).click()
    else document.querySelector('#long-source .cm-content').focus()
  }

  await click('#documents-tab')
  await click('#markdown-mode-btn')
  assert.ok(await run(paths => window.electronAPI.openFilePaths(paths), [shortPath, longPath]))
  await wait(() => document.querySelector('#long-source.cm-editor .cm-content')?.isContentEditable &&
    document.querySelector('#long-source .cm-line')?.textContent.includes('长文档'), '长文档没有进入可编辑的 CodeMirror')
  const documents = await run(async () => (await window.electronAPI.getDocuments()).documents)
  const longId = documents.find(item => item.path === longPath).id
  const shortId = documents.find(item => item.path === shortPath).id
  const counts = await run(() => ({
    lines: document.querySelectorAll('#long-source .cm-content .cm-line').length,
    labels: document.querySelectorAll('#long-source .cm-lineNumbers .cm-gutterElement').length
  }))
  for (const count of Object.values(counts)) {
    assert.ok(count > 0 && count < rows.length / 3, `长文档应只渲染视口附近的内容与行号 ${JSON.stringify(counts)}`)
  }
  await click('#reader-options')
  await click('[data-flag=read]')
  await wait(() => document.querySelector('#long-source .cm-content')?.isContentEditable === false, '只读设置没有锁定长文档')
  await click('[data-flag=read]')
  await click('#reader-options')
  await wait(() => document.querySelector('#long-source .cm-content')?.isContentEditable, '关闭只读后长文档仍不可编辑')
  await showMatch()
  await run(replace, replacement, null)
  await wait(lineVisible, '长文档末行替换未生效', replacement)
  window.focus()
  window.webContents.focus()
  const modifiers = [process.platform === 'darwin' ? 'meta' : 'control']
  for (const type of ['keyDown', 'keyUp']) window.webContents.sendInputEvent({ type, keyCode: 'Z', modifiers })
  await wait(lineVisible, 'Ctrl/Cmd + Z 未能撤销末行替换', target)

  await showMatch()
  await run(replace, replacement, shortId)
  await wait(text => {
    const source = document.querySelector('#source-editor')
    return source.clientHeight > 0 && source.value === text && !document.querySelector('#long-source')?.clientHeight
  }, '切换到短文后未恢复普通源码编辑器', short)
  assert.equal(await readFile(longPath, 'utf8'), original)
  await click(`[data-document-id="${longId}"]`)
  await wait(async id => {
    const active = await window.electronAPI.getActiveDocument()
    return active.id === id && active.dirty && document.querySelector('#long-source .cm-content')?.isContentEditable
  }, '切回长文档时未保留未保存状态', longId)
  const draft = await run(() => window.electronAPI.getActiveDocument())
  assert.ok(draft.content === expected, '立即切走后，长文档的草稿内容发生变化')
  await showDraftHeading()
  await click('[data-shortcut-action="save"]')
  await wait(async () => !(await window.electronAPI.getActiveDocument()).dirty, '长文档保存未完成')
  assert.ok(await readFile(longPath, 'utf8') === expected, '保存内容必须与完整草稿逐字一致')
  assert.equal(await readFile(shortPath, 'utf8'), short)
  const immediately = (text, id) => {
    document.querySelector('#long-source .cm-content').focus()
    if (!document.execCommand('insertText', false, text)) throw Error('Cannot insert text')
    if (id) document.querySelector(`[data-document-id="${id}"]`).click()
    else document.querySelector('[data-shortcut-action="save"]').click()
  }
  await run(immediately, '立刻保存', null)
  await wait(async () => (await window.electronAPI.getActiveDocument()).savedContent === undefined &&
    (await window.electronAPI.getActiveDocument()).content.includes('立刻保存'), '长文末笔没有保存')
  assert.ok((await readFile(longPath, 'utf8')).endsWith('立刻保存'))
  await run(immediately, '立刻切走', shortId)
  await wait(() => document.querySelector('#source-editor').clientHeight > 0, '收尾时未恢复短文档')
  assert.ok((await run(id => window.electronAPI.readOpenDocument(id), longId)).endsWith('立刻保存立刻切走'))
  console.log('Long source virtualization, read-only, last heading, replace, undo, switch and disk save passed')

  async function showDraftHeading() {
    await click('#outline-tab')
    await wait(text => [...document.querySelectorAll('.outline-jump')].some(row => row.textContent.includes(text)),
      '大纲没有显示更新后的末行标题', replacement)
    await run(text => [...document.querySelectorAll('.outline-jump')].find(row => row.textContent.includes(text)).click(), replacement)
    await wait(lineVisible, '大纲跳转到长文档末节失败', replacement)
    await click('#documents-tab')
  }
}
