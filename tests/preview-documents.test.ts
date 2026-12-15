import assert from 'node:assert/strict'
import test from 'node:test'
import type { EditorState, Transaction } from '@milkdown/kit/prose/state'
import type { EditorView } from '@milkdown/kit/prose/view'
import { PreviewDocuments } from '../src/renderer/editor/preview-documents'
import { makeMarkdownImagePathsPortable, resolveMarkdownImagePaths } from '../src/renderer/editor/markdown-paths'
import { injectTableColumnWidths, stripTableColumnWidths } from '../src/renderer/editor/markdown-presentation'

async function fixture() {
  const { history, redo, undo, undoDepth } = await import('@milkdown/kit/prose/history')
  const { Schema } = await import('@milkdown/kit/prose/model')
  const { EditorState } = await import('@milkdown/kit/prose/state')
  const schema = new Schema({ nodes: { doc: { content: 'paragraph+' }, paragraph: { content: 'text*' }, text: {} } })
  const documents = new PreviewDocuments()
  const changes: string[] = []
  let parses = 0
  const view = {
    editable: true,
    updateState(state: EditorState) { view.state = state }
  } as EditorView
  const markdown = () => documents.markdown((doc) => doc.textContent)
  const dispatch = (tr: Transaction) => documents.dispatch(view, tr, () => changes.push(markdown()))
  const load = (id: string, text: string) => {
    view.state = documents.activate(id, text, () => {
      parses++
      const doc = schema.node('doc', null, [schema.node('paragraph', null, [schema.text(text.trim())])])
      return EditorState.create({ doc, plugins: [history()] })
    })
  }
  return { view, documents, dispatch, load, markdown, changes, undo, redo, undoDepth, parses: () => parses }
}

test('每份文档独立撤销和重做，切回相同草稿无需重解析，编辑立即可读', async () => {
  const { load, view, dispatch, changes, parses, markdown, undo, redo } = await fixture()
  load('1', 'A  ')
  dispatch(view.state.tr.insertText('!', 2))
  assert.deepEqual(changes, ['A!'])
  load('2', 'B')
  assert.equal(undo(view.state, dispatch), false)
  dispatch(view.state.tr.insertText('?', 2))
  load('1', 'A!')
  assert.equal(parses(), 2)
  assert.equal(undo(view.state, dispatch), true)
  assert.equal(markdown(), 'A  ')
  load('2', 'B?')
  assert.equal(undo(view.state, dispatch), true)
  load('1', 'A  ')
  assert.equal(redo(view.state, dispatch), true)
  assert.deepEqual(changes, ['A!', 'B?', 'A  ', 'B', 'A!'])
  assert.equal(parses(), 2)
})

test('淘汰旧预览但保留编辑过的文档及其撤销记录', async () => {
  const { load, view, dispatch, parses, undo, markdown } = await fixture()
  load('edited', 'A')
  dispatch(view.state.tr.insertText('!', 2))
  for (let i = 0; i < 12; i++) load(String(i), 'note ' + i)
  load('11', 'note 11')
  load('edited', 'A!')
  assert.equal(parses(), 13)
  assert.equal(undo(view.state, dispatch), true)
  assert.equal(markdown(), 'A')
  load('0', 'note 0')
  assert.equal(parses(), 14)
})

test('外部更新、关闭与只读文档不会复用失效的撤销记录或提交写入', async () => {
  const { load, view, documents, dispatch, changes, parses, markdown, undoDepth } = await fixture()
  load('1', 'A')
  dispatch(view.state.tr.insertText('!', 2))
  load('1', 'from source')
  assert.equal(undoDepth(view.state), 0)
  dispatch(view.state.tr.setMeta('selectionOnly', true))
  Object.assign(view, { editable: false })
  dispatch(view.state.tr.insertText('!', 2))
  assert.equal(markdown(), 'from source')
  documents.retain(new Set())
  load('1', 'from source')
  assert.equal(parses(), 3)
  assert.deepEqual(changes, ['A!'])
})

test('图片地址保留查询参数、片段、空格、括号，跳过示例代码和外链', () => {
  const path = 'D:/文档/北页.md'
  const links = [
    '![图](assets/图%20(1).svg?theme=light#symbol "title") ![图](<assets/另一 张.png>)',
    '`![code](image.png)` ![web](https://example.test/a.png)',
    '~~~~', '![test](image.png)', '~~~~'
  ].join('\n')
  const resolved = resolveMarkdownImagePaths(links, path)
  assert.equal(resolved.match(/beiye-asset:/gu)?.length, 2)
  assert.equal(makeMarkdownImagePathsPortable(resolved, path), links)
  const literal = resolveMarkdownImagePaths('![img](assets/100%.png)', path)
  assert.match(literal, /100%25\.png/u)
})

test('只有部分表格调整列宽时，保存重开仍关联正确的表格', () => {
  const table = '| x | y |\n| --- | --- |\n| a | b |'
  const source = [table, '~~~~\n' + table + '\n~~~~', table, '| x |\n| --- |'].join('\n\n')
  const output = injectTableColumnWidths(source, [[0, 0], [110, 220], [160]])
  assert.deepEqual(stripTableColumnWidths(output), { markdown: source, widths: [[], [110, 220], [160]] })
})
