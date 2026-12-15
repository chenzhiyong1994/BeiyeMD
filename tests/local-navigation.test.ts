import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { resolveDocumentLink } from '../src/main/application/document-link'
import { DocumentSession } from '../src/main/application/document-session'
import { DocumentFolder } from '../src/main/infrastructure/document-folder'
import { ReadingPositions } from '../src/main/infrastructure/reading-positions'

async function inFolder(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'beiye-navigation-'))
  try {
    await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}

test('文件夹只按层列举 Markdown 文件，目录优先并按自然数序排序', () => inFolder(async (dir) => {
  const root = join(dir, '项目')
  const subdir = join(root, '文档')
  await mkdir(subdir, { recursive: true })
  await Promise.all(['10.md', '2.MARKDOWN', 'assets.png', '.env', '文档/子文档.mkd'].map((name) =>
    writeFile(join(root, name), 'demo')))
  const folder = new DocumentFolder()
  assert.equal(await folder.read(root), null)
  const listing = await folder.open(root)
  assert.deepEqual(listing.entries.map(({ name }) => name), ['文档', '2.MARKDOWN', '10.md'])
  assert.equal((await folder.read(subdir))?.entries[0].name, '子文档.mkd')
  assert.equal(await folder.read(dir), null)
}))

test('支持编码后的相对 Markdown 路径与锚点，拒绝绝对路径、远程 URL 及非 Markdown 文件', () => {
  const source = join(tmpdir(), 'docs', 'draft.md')
  assert.deepEqual(resolveDocumentLink(source, '../周报%201.MD#%E6%A6%82%E8%A7%88'), {
    path: join(tmpdir(), '周报 1.MD'), anchor: '概览'
  })
  assert.deepEqual(resolveDocumentLink(null, '#first'), { path: null, anchor: 'first' })
  assert.deepEqual(resolveDocumentLink(source, 'topic.md?mode=plain#h3'), {
    path: join(tmpdir(), 'docs', 'topic.md'), anchor: 'h3'
  })
  for (const href of ['mailto:a@a.md', 'https://site/a.md', '/a.md', 'C:/notes.md', '//host/a.md', '%2Fetc/a.md', 'image.png', '%ZZ.md']) {
    assert.equal(resolveDocumentLink(source, href), null)
  }
  assert.equal(resolveDocumentLink(null, 'sibling.md'), null)
})

test('跨会话位置显式开启后才保存，关闭即清理，文件路径不写入位置文件', () => inFolder(async (dir) => {
  const file = join(dir, 'positions.json')
  const path = join(dir, '私密文件.md')
  const anchor = { scrollRatio: 0.45, cursorRatio: 0.72 }
  const store = new ReadingPositions(file, assert.fail)
  await store.load()
  store.remember(path, anchor)
  await store.flush()
  await assert.rejects(readFile(file), { code: 'ENOENT' })
  await store.setEnabled(true)
  store.remember(path, anchor)
  store.remember(path, { ...anchor, scrollRatio: Infinity })
  await store.flush()
  assert.equal((await readFile(file, 'utf8')).includes('私密文件'), false)
  const reopened = new ReadingPositions(file, assert.fail)
  await reopened.load()
  assert.deepEqual(reopened.get(path), anchor)
  await reopened.setEnabled(false)
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).positions, [])
}))

test('会话内置顶和拖动只改变同组顺序，当前文档和草稿不变', () => {
  let sequence = 0
  const session = new DocumentSession({
    createId: () => String(++sequence), untitledName: () => '未命名', canonicalizePath: (value) => value
  })
  session.openFiles(['a.md', 'b.md', 'c.md', 'd.md'].map((path) => ({ path, content: path })))
  const [a, b, c, d] = session.documents
  const order = () => session.documents.map((item) => item.name).join(' ')
  session.updateDraft(d.id, '草稿')
  assert.ok(session.pin(b.id, true))
  assert.ok(session.pin(c.id, true))
  assert.equal(order(), 'b.md c.md a.md d.md')
  assert.ok(session.move(b.id, null))
  assert.ok(session.move(d.id, a.id))
  assert.equal(order(), 'c.md b.md d.md a.md')
  assert.equal(session.move(a.id, c.id), false)
  assert.equal(session.move(d.id, 'non-existent'), false)
  assert.ok(session.pin(c.id, false))
  assert.equal(order(), 'b.md c.md d.md a.md')
  assert.equal(session.activeDocument?.id, d.id)
  assert.equal(session.activeDocument?.content, '草稿')
})
