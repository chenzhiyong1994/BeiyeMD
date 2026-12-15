import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { assetUrl } from '../src/main/infrastructure/asset-files'
import { embedLocalImages, exportTarget, MissingImageError, writeMarkdownBundle } from '../src/main/infrastructure/portable-assets'

const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO/a6IkAAAAASUVORK5CYII=', 'base64')

test('资源包独立复制本地图片、重用同一来源、不改代码或原文档', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'beiye-bundle-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, '文章.md')
  await writeFile(path, '旧稿')
  await mkdir(join(dir, '文章'))
  await mkdir(join(dir, '子目录'))
  const image = '图 (1).png'
  await writeFile(join(dir, image), pixel)
  await writeFile(join(dir, '子目录', image), pixel)
  const code = ['`![a](no.png)`', '~~~md', '![b](no.png)', '~~~', '![c](https://example.com/o.png)'].join('\r\n')
  const original = '![a](<图 (1).png> "备注") ![b](图%20(1).png) ![c](<子目录/图 (1).png>)\r\n' + code
  const output = await writeMarkdownBundle(dir, '文章.md', original, path)
  assert.equal(output, join(dir, '文章 (2)'))
  assert.equal(await readFile(path, 'utf8'), '旧稿')
  assert.equal(await readFile(join(output, '文章.md'), 'utf8'),
    '![a](<assets/image-1.png> "备注") ![b](assets/image-1.png) ![c](<assets/image-2.png>)\r\n' + code)
  assert.deepEqual((await readdir(join(output, 'assets'))).sort(), ['image-1.png', 'image-2.png'])
  assert.deepEqual(await readFile(join(output, 'assets', 'image-1.png')), pixel)
  await assert.rejects(writeMarkdownBundle(dir, '缺失.md', '![a](no.png)', path), MissingImageError)
  assert.equal((await readdir(dir)).includes('缺失'), false)
})

test('HTML 内嵌本地图片，不替换正文里的路径', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'beiye-inline-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const image = join(dir, '示意 1.png')
  await writeFile(image, pixel)
  const url = assetUrl(image)
  const article = `<p>${url}</p><img src="${url}" alt="示意"><img src="https://example.com/x.png">`
  assert.equal(await embedLocalImages(article), article.replace(`src="${url}"`, `src="data:image/png;base64,${pixel.toString('base64')}"`))
})

test('导出拒绝跨扩展名、已变化的文件与对话框后抢先创建的目标', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'beiye-target-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await assert.rejects(exportTarget(join(dir, '原文.md'), 'html'))
  const target = join(dir, '示意.png')
  const save = await exportTarget(target, 'png')
  await save(pixel)
  assert.deepEqual(await readFile(target), pixel)
  await assert.rejects(save('x'))
  const overwrite = await exportTarget(target, 'png')
  await writeFile(target, '已变更')
  await assert.rejects(overwrite(pixel))
  assert.equal(await readFile(target, 'utf8'), '已变更')
})
