import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const root = resolve(import.meta.dirname, '..')
const read = (path: string): string => readFileSync(resolve(root, path), 'utf8')

test('项目主页默认中文并支持切换英文', () => {
  const html = read('docs/index.html')
  const script = read('docs/home.js')

  assert.match(html, /<html lang="zh-CN" data-language="zh">/u)
  assert.match(html, /data-language-option="en"[^>]*aria-pressed="false"/u)
  assert.match(html, /data-language-option="zh"[^>]*aria-pressed="true"/u)
  assert.match(html, /data-copy="en"/u)
  assert.match(html, /data-copy="zh"/u)
  assert.match(script, /const defaultLanguage = 'zh'/u)
  assert.match(script, /localStorage\.setItem/u)
  assert.match(script, /URLSearchParams/u)
})

test('项目主页包含下载、源码、产品截图与静态发布入口', () => {
  const html = read('docs/index.html')
  const css = read('docs/home.css')

  assert.match(html, /releases\/latest/u)
  assert.match(html, /github\.com\/chenzhiyong1994\/BeiyeMD/u)
  assert.match(html, /screenshots\/beiyemd-workspace\.png/u)
  assert.match(css, /@media \(max-width: 620px\)/u)
  assert.match(css, /prefers-reduced-motion/u)
  assert.equal(existsSync(resolve(root, 'docs/.nojekyll')), true)
})

test('正式版提供三种交互演示和相同版本的三种安装包', () => {
  const html = read('docs/index.html')
  const script = read('docs/home.js')
  assert.doesNotMatch(html, /尚未发布|仍在开发中|Unreleased|Development preview/iu)
  const { version } = JSON.parse(read('package.json'))
  for (const mode of ['preview', 'source', 'diff']) {
    assert.ok(html.includes(`data-mode="${mode}" aria-controls="demo-${mode}"`))
    assert.ok(html.includes(`id="demo-${mode}"`))
  }
  assert.match(script, /ArrowLeft/u)
  assert.match(script, /ArrowRight/u)
  assert.match(script, /task\.checked/u)
  const links = [...html.matchAll(/class="download-card" href="([^"]+)"/gu)].map((match) => match[1])
  assert.equal(links.length, 3)
  const base = `https://github.com/chenzhiyong1994/BeiyeMD/releases/download/v${version}/`
  assert.deepEqual(links, [
    base + `BeiyeMD-Setup-${version}-Windows-x64.exe`,
    base + `BeiyeMD-${version}-mac-arm64.dmg`,
    base + `BeiyeMD-${version}-mac-x64.dmg`
  ])
  assert.ok(html.includes(base + 'SHA256SUMS.txt'))
})

test('主页分享图与双语 README 共用 1280 × 640 封面', () => {
  const file = 'social/beiyemd-cover.png'
  const png = readFileSync(resolve(root, 'docs', file))
  assert.equal(png.readUInt32BE(16), 1280)
  assert.equal(png.readUInt32BE(20), 640)
  assert.ok(png.length < 1_000_000)
  assert.ok(read('docs/index.html').includes(`property="og:image" content="https://chenzhiyong1994.github.io/BeiyeMD/${file}"`))
  for (const doc of ['README.md', 'README_CN.md']) {
    assert.ok(read(doc).includes('docs/' + file))
  }
})
