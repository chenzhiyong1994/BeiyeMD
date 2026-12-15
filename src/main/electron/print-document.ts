import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, dirname, extname, join } from 'node:path'
import { BrowserWindow, dialog } from 'electron'
import type { Language } from '../../shared/contracts'
import { exportTarget } from '../infrastructure/portable-assets'

interface PrintSnapshot {
  html: string
  language: Language
  formulas: { source: string; block: boolean }[]
}

// Run synchronously in a separate JS world before showing the dialog. Build a new
// inert tree rather than copying the editor's HTML, event handlers or CSS.
const captureArticle = String.raw`(() => {
  const root = document.querySelector('#editor .ProseMirror')
  if (!root) throw new Error('Preview unavailable')
  const page = document.implementation.createHTMLDocument()
  const formulas = []
  const tags = new Set('p h1 h2 h3 h4 h5 h6 blockquote pre code br hr strong b i em s del u mark sub sup ul ol li a img table caption thead tbody tfoot tr th td'.split(' '))
  function copy(node, parent) {
    if (node.nodeType === Node.TEXT_NODE) {
      parent.append(node.data)
      return
    }
    if (!(node instanceof HTMLElement) || node.matches(
      'script,style,template,iframe,object,embed,button,input,select,textarea,[hidden],[role="toolbar"],' +
      '.code-controls,.task-check,.ProseMirror-trailingBreak,.ProseMirror-separator,.column-resize-handle,.ProseMirror-widget'
    )) return
    const type = node.dataset.type
    if (type === 'math_block' || type === 'math_inline') {
      const index = formulas.push({ source: node.dataset.value || '', block: type === 'math_block' }) - 1
      parent.append(page.createComment('formula-' + index))
      return
    }
    const tag = node.localName
    const out = tags.has(tag) ? page.createElement(tag) : parent
    if (tag === 'a' && /^(https?:|mailto:)/i.test(node.href)) out.href = node.href
    if (tag === 'ol') out.start = node.start
    if (tag === 'li' && node.dataset.itemType === 'task') out.dataset.checked = String(node.dataset.checked === 'true')
    if (tag === 'td' || tag === 'th') {
      out.colSpan = node.colSpan
      out.rowSpan = node.rowSpan
      out.style.textAlign = node.style.textAlign
    }
    if (tag === 'img') {
      let src = node.currentSrc || node.src
      if (src.startsWith('file:///')) {
        try {
          const path = decodeURIComponent(new URL(src).pathname).replace(/^\/(?=[A-Za-z]:\/)/, '')
          src = 'beiye-asset://local/' + encodeURIComponent(path)
        } catch { src = '' }
      }
      if (/^(?:beiye-asset:\/\/local\/|https?:\/\/|data:image\/)/i.test(src)) out.src = src
      out.alt = node.alt
      if (/^\d+(?:\.\d+)?(?:px|%)$/.test(node.dataset.beiyeWidth)) out.style.width = node.dataset.beiyeWidth
      if (['left', 'right'].includes(node.dataset.beiyeAlign)) out.dataset.align = node.dataset.beiyeAlign
    }
    for (const child of node.childNodes) copy(child, out)
    if (out !== parent) parent.append(out)
  }
  for (const child of root.childNodes) copy(child, page.body)
  return { html: page.body.innerHTML, language: document.documentElement.lang, formulas }
})()`

export function capturePrintSnapshot(window: BrowserWindow): Promise<PrintSnapshot> {
  return window.webContents.executeJavaScriptInIsolatedWorld(1010, [{ code: captureArticle }])
}

export const printStyles = `
  @page { size: A4; margin: 18mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: white; color: #202329; }
  body { max-width: 174mm; margin-inline: auto; font: 11.5pt/1.68 "Noto Serif SC", "Songti SC", Georgia, serif;
    overflow-wrap: anywhere; print-color-adjust: exact; }
  body > :first-child { margin-top: 0; }
  p { margin: .6em 0; widows: 2; orphans: 2; }
  h1,h2,h3,h4,h5,h6 { break-after: avoid; break-inside: avoid; margin: 1.3em 0 .45em;
    line-height: 1.3; font-family: "Segoe UI", "Noto Sans SC", sans-serif; }
  h1 { font-size: 1.9em; padding-bottom: .35em; border-bottom: 1px solid #d7dce1; }
  h2 { font-size: 1.5em; } h3 { font-size: 1.22em; } h4,h5,h6 { font-size: 1em; }
  a { color: #204e69; text-decoration: underline; }
  blockquote { margin: 1em 0; padding-left: 1em; color: #49545e; border-left: 2pt solid #a6b7bf; }
  hr { margin: 1.4em 0; border: 0; border-top: 1px solid #bec7cc; }
  ul,ol { padding-inline-start: 1.8em; } li > p { margin: .2em 0; }
  li[data-checked]::marker { content: "☐  "; } li[data-checked=true]::marker { content: "☑  "; }
  mark { background: #ffeb99; }
  pre,code { font: 9.5pt/1.5 "Cascadia Code", Consolas, monospace; background: #f3f5f7;
    white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 2; }
  pre { padding: 8pt; border: 1px solid #d7dce1; break-inside: auto; }
  table { table-layout: fixed; border-collapse: collapse; width: 100%; margin: 1em 0; font-size: 10pt; }
  thead { display: table-header-group; } tr { break-inside: avoid; }
  th,td { vertical-align: top; text-align: left; padding: 3pt 5pt; border: 1px solid #c8cfd5; }
  th { background: #eef1f4; }
  th > p, td > p { margin: 0; }
  table.wide { font-size: 8.5pt; } .wide :is(th,td) { padding-inline: 1pt; }
  td code, th code { font-size: .9em; }
  img { display: block; max-width: 100%; max-height: 244mm; object-fit: contain; margin: 1em auto; break-inside: avoid; }
  img[data-align=left] { margin-left: 0; } img[data-align=right] { margin-right: 0; }
  .katex-display { break-inside: avoid; }
`

// Resolve the bundled dependency only for documents containing math. A data:
// print page can't fetch relative font URLs from the application's source tree.
export async function typeset(snapshot: PrintSnapshot): Promise<{ html: string; css: string }> {
  if (!snapshot.formulas.length) return { html: snapshot.html, css: '' }
  const load = createRequire(__filename)
  const katex: typeof import('katex') = load('katex')
  const path = load.resolve('katex/dist/katex.min.css')
  const sheet = await readFile(path, 'utf8')
  const faces = /src:url\((fonts\/KaTeX_[\w-]+\.woff2)\)[^}]+/gu
  const fonts = new Map<string, string>()
  await Promise.all([...sheet.matchAll(faces)].map(async ([, file]) => {
    const data = await readFile(join(dirname(path), file))
    fonts.set(file, data.toString('base64'))
  }))
  const css = sheet.replace(faces, (_, file: string) => `src:url(data:font/woff2;base64,${fonts.get(file)}) format("woff2")`)
  const html = snapshot.html.replace(/<!--formula-(\d+)-->/gu, (_, index: string) => {
    const formula = snapshot.formulas[Number(index)]
    return katex.renderToString(formula.source, { displayMode: formula.block, trust: false, throwOnError: false, output: 'html' })
  })
  return { html, css }
}

const preparePage = String.raw`async html => {
  document.body.innerHTML = html
  for (const table of document.querySelectorAll('table')) {
    const first = table.rows[0]
    if (!first) continue
    if (!table.tHead && first.querySelector('th')) table.createTHead().append(first)
    table.classList.toggle('wide', first.cells.length > 7)
  }
  const images = Array.from(document.images)
  let timer
  await Promise.race([
    Promise.all(images.map(image => image.decode().catch(() => {}))),
    new Promise(resolve => { timer = setTimeout(resolve, 15000) })
  ])
  clearTimeout(timer)
  for (const image of images) {
    if (!image.complete || !image.naturalWidth) image.replaceWith(image.alt || '[×]')
  }
  document.body.getBoundingClientRect()
  await document.fonts.ready
  for (const formula of document.querySelectorAll('.katex-display > .katex')) {
    if (formula.scrollWidth > formula.clientWidth && formula.clientWidth) formula.style.fontSize =
      (parseFloat(getComputedStyle(formula).fontSize) * formula.clientWidth / formula.scrollWidth) + 'px'
  }
}`

export async function withPrintPage<T>(
  article: { html: string; css: string },
  render: (page: BrowserWindow) => Promise<T>,
  extraStyles = ''
): Promise<T> {
  const page = new BrowserWindow({
    show: false, width: 820, backgroundColor: '#ffffff',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  })
  try {
    const policy = "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data: beiye-asset: https: http:; base-uri 'none'; form-action 'none'"
    const shell = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><body></body>`
    await page.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(shell)}`)
    await page.webContents.insertCSS(article.css + printStyles + extraStyles)
    await page.webContents.executeJavaScript(`(${preparePage})(${JSON.stringify(article.html)})`)
    return await render(page)
  } finally {
    if (!page.isDestroyed()) page.destroy()
  }
}

export async function exportPdf(window: BrowserWindow, name: string): Promise<boolean> {
  let language: Language = 'zh-CN'
  try {
    const snapshot = await capturePrintSnapshot(window)
    language = snapshot.language
    const selected = await dialog.showSaveDialog(window, {
      defaultPath: `${basename(name, extname(name)) || 'document'}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (selected.canceled || !selected.filePath) return false
    const save = await exportTarget(selected.filePath, 'pdf')
    const bytes = await withPrintPage(await typeset(snapshot), (page) =>
      page.webContents.printToPDF({ pageSize: 'A4', preferCSSPageSize: true, printBackground: true }))
    await save(bytes)
    return true
  } catch (error) {
    console.error('PDF export failed', error)
    const message = language === 'en' ? 'PDF export failed. Check the destination and file permissions.'
      : language === 'zh-TW' ? 'PDF 匯出失敗，請檢查儲存位置和檔案權限。' : 'PDF 导出失败，请检查保存位置和文件权限。'
    if (!window.isDestroyed()) await dialog.showMessageBox(window, { type: 'error', message })
    return false
  }
}
