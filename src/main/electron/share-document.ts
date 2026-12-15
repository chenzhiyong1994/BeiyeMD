import { basename, extname } from 'node:path'
import { type BrowserWindow, clipboard, ClipboardItem, dialog } from 'electron'
import type { Language, ShareKind, ShareResult } from '../../shared/contracts'
import { embedLocalImages, exportTarget, MissingImageError, writeMarkdownBundle } from '../infrastructure/portable-assets'
import { capturePrintSnapshot, printStyles, typeset, withPrintPage } from './print-document'

const messages = {
  'zh-CN': {
    folder: '选择 Markdown 资源包的保存位置', html: '导出独立 HTML', png: '导出 PNG 长图',
    missing: '无法读取本地图片，请检查图片路径后重试。'
  },
  'zh-TW': {
    folder: '選擇 Markdown 資源包的儲存位置', html: '匯出獨立 HTML', png: '匯出 PNG 長圖',
    missing: '無法讀取本機圖片，請檢查圖片路徑後重試。'
  },
  en: {
    folder: 'Choose a location for the Markdown folder', html: 'Export standalone HTML', png: 'Export a long PNG image',
    missing: 'A local image could not be read. Check the image path and try again.'
  }
}

function standaloneHtml(article: { html: string; css: string }, title: string, language: Language): string {
  const name = title.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  return `<!doctype html>
<html lang="${language}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data: https: http:; base-uri 'none'; form-action 'none'">
<title>${name}</title>
<style>${article.css}${printStyles}
@media screen {
  body { max-width: 860px; padding: clamp(20px, 6vw, 64px); font-size: 17px; }
  .katex-display { overflow-x: auto; overflow-y: hidden; padding-block: .25em; }
  table { display: block; overflow-x: auto; table-layout: auto; }
  th,td { min-width: 6em; }
}
</style></head><body><article>${article.html}</article></body></html>`
}

// Native clipboard formats don't carry the surrounding document's CSS. Inline
// styles on a detached clone so reading style never forces a layout per element.
const clipboardContent = String.raw`(() => {
  const properties = ['color','background-color','font-family','font-weight','font-style','font-size',
    'line-height','text-align','text-decoration','margin','padding','border','border-collapse','white-space','max-width']
  const copy = document.body.cloneNode(true)
  const targets = copy.querySelectorAll('*')
  document.body.querySelectorAll('*').forEach((node, index) => {
    const target = targets[index]
    const style = getComputedStyle(node)
    for (const key of properties) target.style.setProperty(key, style.getPropertyValue(key))
    if (node.matches('li[data-checked]')) {
      target.style.listStyle = 'none'
      const marker = node.dataset.checked === 'true' ? '☑ ' : '☐ '
      ;(target.querySelector('p') || target).prepend(marker)
    }
  })
  return { text: document.body.innerText, html: copy.innerHTML }
})()`

async function longImage(page: BrowserWindow): Promise<Buffer> {
  // Use only the isolated print window. Capture beyond its viewport so that
  // neither native window-size limits nor scrollbars clip the last paragraph.
  // Windows will not produce a compositor surface for a never-shown window.
  // Keep the export non-interactive and invisible, without taking focus.
  page.setFocusable(false)
  page.setSkipTaskbar(true)
  page.setIgnoreMouseEvents(true)
  page.setOpacity(0)
  page.showInactive()
  const inspector = page.webContents.debugger
  inspector.attach()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await inspector.sendCommand('Emulation.setDeviceMetricsOverride', {
      width: 820, height: 900, deviceScaleFactor: 1, mobile: false
    })
    const height: number = await page.webContents.executeJavaScript('Math.ceil(document.body.getBoundingClientRect().height)')
    const capture = inspector.sendCommand('Page.captureScreenshot', {
      format: 'png', captureBeyondViewport: true, fromSurface: true,
      clip: { x: 0, y: 0, width: 820, height, scale: height < 8000 ? 1.5 : 1 }
    })
    const { data } = await Promise.race([capture, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Image capture timed out')), 30000)
    })])
    const png = Buffer.from(data, 'base64')
    if (png.readUInt32BE(20) < height) throw new Error('Incomplete image')
    return png
  } finally {
    clearTimeout(timer)
    if (inspector.isAttached()) inspector.detach()
  }
}

export async function shareDocument(
  window: BrowserWindow, kind: ShareKind, name: string, markdown: string, path: string | null, language: Language
): Promise<ShareResult> {
  const text = messages[language]
  try {
    if (kind === 'bundle') {
      const selected = await dialog.showOpenDialog(window, { title: text.folder, properties: ['openDirectory', 'createDirectory'] })
      if (selected.canceled || !selected.filePaths[0]) return 'canceled'
      await writeMarkdownBundle(selected.filePaths[0], name, markdown, path)
      return 'success'
    }
    const snapshot = await capturePrintSnapshot(window)
    if (kind === 'rich-text') {
      const article = await typeset(snapshot)
      article.html = await embedLocalImages(article.html)
      const content: { text: string; html: string } = await withPrintPage(article, (page) =>
        page.webContents.executeJavaScript(clipboardContent))
      await clipboard.write([new ClipboardItem({
        'text/plain': content.text,
        'text/html': content.html
      })])
      return 'success'
    }
    if (kind !== 'html' && kind !== 'png') return 'failed'
    const title = basename(name, extname(name)) || 'document'
    const selected = await dialog.showSaveDialog(window, {
      title: text[kind],
      defaultPath: `${title}.${kind}`,
      filters: [{ name: kind.toUpperCase(), extensions: [kind] }]
    })
    if (selected.canceled || !selected.filePath) return 'canceled'
    const save = await exportTarget(selected.filePath, kind)
    const article = await typeset(snapshot)
    article.html = await embedLocalImages(article.html)
    if (kind === 'html') await save(standaloneHtml(article, title, language))
    else await save(await withPrintPage(article, longImage,
      'html { scrollbar-width: none; } body { max-width: none; padding: 46px 56px; font-size: 17px; }'))
    return 'success'
  } catch (error) {
    if (error instanceof MissingImageError && !window.isDestroyed()) {
      await dialog.showMessageBox(window, { type: 'warning', message: text.missing, detail: error.message })
    } else console.error('Document export failed', error)
    return 'failed'
  }
}
