import assert from 'node:assert/strict'
import test from 'node:test'
import type { PaletteDocument } from '../src/shared/contracts'
import { codeTokens } from '../src/renderer/editor/code-tokens'
import { rankPaletteItems } from '../src/renderer/editor/command-palette'

function doc(name: string, content: string): PaletteDocument {
  return { name, id: name, path: null, content, dirty: false, readOnly: false }
}

test('快速打开优先显示文件名，正文按命中行展示并保留命中序号', () => {
  const first = doc('会议.md', '开场\r\n目标 目标\r\n\r\n第二个目标')
  const second = doc('目标.md', '本篇')
  const payload = { openDocuments: [first, second], recentDocuments: [{ name: '纪要.md', path: '/目标/纪要.md' }] }
  const items = rankPaletteItems(payload, '目标', 'zh-CN')
  assert.equal(items[0].document, second)
  assert.equal(items[1].kind, 'recent')
  assert.deepEqual(items.slice(2).map(item => item.kind === 'open' && [item.line, item.occurrence, item.excerpt]), [
    [2, 0, '目标 目标'], [4, 2, '第二个目标']
  ])
  assert.equal(rankPaletteItems(payload, '目标', 'zh-CN').length, 4)
  assert.equal(rankPaletteItems(payload, '', 'en').length, 3)
})

test('快速打开排除表格元数据，不因一篇长文占满所有结果而漏掉其他文档', () => {
  const first = doc('A.md', '<!-- beiye:columns=88,99 -->\n' + 'hello\n'.repeat(50))
  const second = doc('B.md', 'HELLO')
  const payload = { openDocuments: [first, second], recentDocuments: [] }
  assert.deepEqual(rankPaletteItems(payload, 'columns', 'en'), [])
  const items = rankPaletteItems(payload, 'hello', 'en')
  assert.equal(items.length, 30)
  assert.equal(items[1].document, second)
})

test('代码高亮跳过字符串内的语法标记和注释中的关键词，大块代码保留纯文本', () => {
  const code = 'const a = "/* return */"; // false\nread(42)'
  const tokens = codeTokens(code, 'js')
  assert.deepEqual(tokens.map(t => [t.type, code.slice(t.start, t.end)]), [
    ['keyword', 'const'], ['string', '"/* return */"'], ['comment', '// false'], ['name', 'read'], ['number', '42']
  ])
  assert.deepEqual(codeTokens(code, 'unknown'), [])
  assert.deepEqual(codeTokens(code.repeat(2000), 'ts'), [])
  assert.equal(codeTokens('{"x": 1}', 'json')[0].type, 'name')
  assert.deepEqual(codeTokens('# test', 'python').map(token => token.type), ['comment'])
})
