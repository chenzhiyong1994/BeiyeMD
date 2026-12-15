import assert from 'node:assert/strict'
import test from 'node:test'

import { diffLines } from '../src/renderer/editor/line-diff'

test('外部更新区分连续替换、插入和删除，两边行号从一开始', () => {
  const before = '标题\n草稿\n待改\n小节\n保留\n结尾\n已删'
  const after = '标题\n定稿\n小节\n新增\n保留\n结尾'
  assert.deepEqual(diffLines(before, after), [
    { kind: 'modified', beforeLine: 2, afterLine: 2, before: ['草稿', '待改'], after: ['定稿'] },
    { kind: 'added', beforeLine: 5, afterLine: 4, before: [], after: ['新增'] },
    { kind: 'removed', beforeLine: 7, afterLine: 7, before: ['已删'], after: [] }
  ])
})

test('空文档、末尾空行、跨平台换行符与相同内容', () => {
  assert.deepEqual(diffLines('', ''), [])
  assert.deepEqual(diffLines('一行\r\n二行', '一行\n二行'), [])
  assert.equal(diffLines('旧稿', '')[0].kind, 'removed')
  assert.equal(diffLines('', '新稿')[0].kind, 'added')
  assert.deepEqual(diffLines('第一行', '第一行\n')[0].after, [''])
})

test('长文相隔很远的两次改动独立定位，替换重复内容仍能完整比较', () => {
  const source = Array.from({ length: 10_000 }, (_, i) => '第' + i + '段')
  const next = source.slice()
  next[1] = '第一段修订'
  next[9997] = '末尾修订'
  assert.deepEqual(diffLines(source.join('\n'), next.join('\n')).map((hunk) => hunk.afterLine), [2, 9998])
  const replaced = diffLines('旧\n'.repeat(10_000), '新\n'.repeat(10_000))
  assert.equal(replaced.length, 1)
  assert.equal(replaced[0].after.length, 10_000)
})

test('重排和重复空行的比较结果能还原目标版本', () => {
  const left = ['开头', '', '一', '二', '', '重复', '', '重复', '三', '']
  const right = ['开头', '重复', '二', '一', '重复', '', '重复', '三', '新增', '']
  for (const block of diffLines(left.join('\n'), right.join('\n')).reverse()) {
    left.splice(block.beforeLine - 1, block.before.length, ...block.after)
  }
  assert.deepEqual(left, right)
})
