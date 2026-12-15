import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { FileChangedError } from '../src/main/infrastructure/atomic-file'
import { DraftRecovery } from '../src/main/infrastructure/draft-recovery'
import { MarkdownFileRepository } from '../src/main/infrastructure/markdown-file-repository'
import { SettingsStore } from '../src/main/infrastructure/settings-store'

async function inFolder(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'beiye-reliability-'))
  try {
    await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}

test('写入前复核外部修改、缺失和新建竞争，不留临时文件', () => inFolder(async (dir) => {
  const repository = new MarkdownFileRepository()
  const path = join(dir, 'a.md')
  await assert.rejects(repository.save(path, '草稿', '已删除'), FileChangedError)
  await repository.save(path, '外部版本', null)
  await assert.rejects(repository.save(path, '草稿', '旧基准'), FileChangedError)
  await assert.rejects(repository.save(path, '草稿', null), FileChangedError)
  assert.equal(await readFile(path, 'utf8'), '外部版本')
  assert.deepEqual(await readdir(dir), ['a.md'])
}))

test('两个窗口基于同一版本并发保存，只有一个能直接写入', () => inFolder(async (dir) => {
  const path = join(dir, 'a.md')
  const files = new MarkdownFileRepository()
  await writeFile(path, '基准')
  const results = await Promise.allSettled([files.save(path, '甲', '基准'), files.save(path, '乙', '基准')])
  assert.equal(results[0].status, 'fulfilled')
  assert.ok(results[1].status === 'rejected' && results[1].reason instanceof FileChangedError)
  assert.equal(await readFile(path, 'utf8'), '甲')
  await files.save(path, '丙', '甲')
  assert.equal(await readFile(path, 'utf8'), '丙')
}))

test('批量打开按选择顺序保留可读文档，单个失败有明确列表', () => inFolder(async (dir) => {
  const a = join(dir, 'A.md')
  const b = join(dir, 'B.md')
  const bad = join(dir, 'missing.md')
  await Promise.all([writeFile(a, 'A'), writeFile(b, 'B')])
  const result = await new MarkdownFileRepository().loadBatch([b, bad, a])
  assert.deepEqual(result.loaded.map(({ content }) => content), ['B', 'A'])
  assert.deepEqual(result.failed, [bad])
}))

test('恢复只保留最后一份草稿，重新启动恢复后可清理，不触碰其他文件', () => inFolder(async (dir) => {
  const errors: unknown[] = []
  const recovery = new DraftRecovery(dir, (error) => errors.push(error))
  await writeFile(join(dir, 'unrelated.json'), '{}')
  recovery.schedule('document-1', { name: 'a.md', content: '1' })
  recovery.schedule('document-1', { name: 'a.md', content: '2' })
  recovery.schedule('document-2', { name: 'b.md', content: '3' })
  await recovery.clear('document-2')
  const next = new DraftRecovery(dir, (error) => errors.push(error))
  await recovery.flush('document-1')
  const entries = await next.list()
  assert.equal(entries.length, 1)
  assert.equal(entries[0].content, '2')
  next.attach('document-8', entries[0])
  await next.discard(entries)
  assert.equal((await next.list()).length, 1)
  await next.clear('document-8')
  assert.deepEqual(await readdir(dir), ['unrelated.json'])
  assert.deepEqual(errors, [])
}))

test('恢复开关和批量最近列表在重启后保持', () => inFolder(async (dir) => {
  const path = join(dir, 'settings.json')
  const settings = new SettingsStore(path)
  assert.equal(settings.recovery, true)
  await Promise.all([settings.rememberDocuments(['a', 'b', 'c', 'b']), settings.setRecovery(false)])
  const reloaded = new SettingsStore(path)
  await reloaded.load()
  assert.equal(reloaded.recovery, false)
  assert.deepEqual(reloaded.recentDocumentPaths, ['b', 'c', 'a'])
}))
