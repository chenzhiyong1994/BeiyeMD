import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function checkComposition(run, directory, window) {
  const path = join(directory, 'composition.md')
  const prefix = '写作测试'
  const previewText = '北页'
  const sourceText = '中文输入'
  const emoji = '👩🏽‍💻👨‍👩‍👧‍👦🏳️‍🌈🇨🇳'
  const click = selector => run(selector => document.querySelector(selector).click(), selector)
  const sourceValue = () => run(() => document.querySelector('#source-editor').value)
  const frames = () => run(async () => {
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
  })
  const save = async expected => {
    await click('[data-shortcut-action="save"]')
    for (let i = 0; i < 80; i++) {
      const text = await readFile(path, 'utf8')
      if (text === expected) return
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    assert.equal(await readFile(path, 'utf8'), expected)
  }
  await writeFile(path, prefix)
  await click('#preview-mode-btn')
  assert.equal(await run(path => window.electronAPI.openFilePaths([path]), path), true)
  await frames()
  // Dispatch the composition lifecycle around real edits. No system input
  // method, global keyboard setting or clipboard is needed by this fixture.
  const composed = await run((prefix, text) => {
    const editor = document.querySelector('#editor .ProseMirror')
    editor.focus()
    const compose = (type, data) => editor.dispatchEvent(new CompositionEvent(type, { data, bubbles: true }))
    const end = () => {
      const range = document.createRange()
      range.selectNodeContents(editor.querySelector('p'))
      range.collapse(false)
      getSelection().removeAllRanges()
      getSelection().addRange(range)
    }
    end()
    compose('compositionstart', '')
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: '/', isComposing: true, bubbles: true, cancelable: true }))
    const menu = document.querySelector('.writing-menu').hidden
    compose('compositionupdate', 'beiye')
    const typed = document.execCommand('insertText', false, 'beiye')
    const candidate = editor.textContent
    const node = editor.querySelector('p').firstChild
    getSelection().setBaseAndExtent(node, prefix.length, node, node.length)
    compose('compositionupdate', text)
    const accepted = document.execCommand('insertText', false, text)
    compose('compositionend', text)
    end()
    return { menu, typed, candidate, accepted, result: editor.textContent }
  }, prefix, previewText)
  assert.deepEqual(composed, {
    menu: true, typed: true, candidate: prefix + 'beiye', accepted: true, result: prefix + previewText
  })
  await frames()
  await window.webContents.insertText(emoji)
  await frames()
  const preview = prefix + previewText + emoji
  assert.equal(await run(() => document.querySelector('#editor .ProseMirror').textContent), preview)
  await click('#markdown-mode-btn')
  await frames()
  const initial = await sourceValue()
  assert.equal(initial.trim(), preview)
  await save(initial)

  const history = redo => run(redo => {
    const source = document.querySelector('#source-editor')
    source.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'z', keyCode: 90, metaKey: window.electronAPI.platform === 'darwin', ctrlKey: window.electronAPI.platform !== 'darwin',
      shiftKey: redo, bubbles: true, cancelable: true
    }))
  }, redo)
  await run((text, offset) => {
    const source = document.querySelector('#source-editor')
    source.focus()
    source.setSelectionRange(offset, offset)
    const compose = (type, data) => source.dispatchEvent(new CompositionEvent(type, { data, bubbles: true }))
    compose('compositionstart', '')
    for (const candidate of ['zhong', 'zhongwen', text]) {
      compose('compositionupdate', candidate)
      const options = { bubbles: true, data: candidate, inputType: 'insertCompositionText', isComposing: true }
      source.dispatchEvent(new InputEvent('beforeinput', options))
      source.setRangeText(candidate, offset, source.selectionEnd, 'end')
      source.dispatchEvent(new InputEvent('input', options))
    }
    compose('compositionend', text)
  }, sourceText, prefix.length)
  const expected = prefix + sourceText + initial.slice(prefix.length)
  assert.equal(await sourceValue(), expected)
  await history(false)
  assert.equal(await sourceValue(), initial, '一次撤销移除整次中文输入，不能还原到拼音候选')
  await history(true)
  assert.equal(await sourceValue(), expected)
  await save(expected)
  await click('#preview-mode-btn')
  await frames()
  assert.equal(await run(() => document.querySelector('#editor .ProseMirror').textContent), expected.trim())
  console.log('Chinese composition, complex emoji, source undo/redo and saved Unicode round trip passed')
}
