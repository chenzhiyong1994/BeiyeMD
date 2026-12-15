import type { DocumentSnapshot, DocumentSummary, ElectronAPI, Language } from '../shared/contracts'
import { resolveMarkdownImagePaths } from './editor/markdown-paths'
import './themes/reference.css'

const copy = {
  'zh-CN': { title: '只读对照', swap: '交换文档', close: '结束对照', empty: '打开另一篇文档…', source: '源码', preview: '预览' },
  en: { title: 'Read-only reference', swap: 'Swap documents', close: 'Close reference', empty: 'Open another file…', source: 'Source', preview: 'Preview' },
  'zh-TW': { title: '唯讀對照', swap: '交換文件', close: '結束對照', empty: '開啟另一份文件…', source: '原始碼', preview: '預覽' }
}

export class ReferencePane {
  private readonly pane = document.createElement('aside')
  private readonly title = document.createElement('span')
  private readonly select = document.createElement('select')
  private readonly swap = document.createElement('button')
  private readonly mode = document.createElement('button')
  private readonly close = document.createElement('button')
  private readonly open = document.createElement('button')
  private readonly content = document.createElement('article')
  private language: Language = 'zh-CN'
  private documents: readonly DocumentSummary[] = []
  private activeId: string | null = null
  private peerId = ''
  private peerPath: string | null = null
  private revision = 0
  private asSource = false

  constructor(
    editor: HTMLElement,
    private readonly api: ElectronAPI,
    private readonly snapshot: () => DocumentSnapshot | undefined,
    private readonly render: (markdown: string, element: HTMLElement) => void
  ) {
    const canvas = editor.parentElement!
    const pair = document.createElement('div')
    pair.className = 'reading-pair'
    canvas.before(pair)
    pair.append(canvas, this.pane)
    this.pane.id = 'reference-pane'
    this.pane.hidden = true
    const bar = document.createElement('header')
    this.select.id = 'reference-select'
    this.content.tabIndex = 0
    this.swap.textContent = '⇄'
    this.swap.id = 'reference-swap'
    this.close.textContent = '×'
    this.close.id = 'reference-close'
    this.mode.id = 'reference-mode'
    bar.append(this.title, this.select, this.mode, this.swap, this.close)
    this.pane.append(bar, this.open, this.content)
    this.select.onchange = () => this.display(this.select.value)
    this.swap.onclick = () => { if (this.peerId) void api.activateDocument(this.peerId, this.snapshot()) }
    this.open.onclick = () => void api.openDocuments(this.snapshot())
    this.mode.onclick = () => {
      this.asSource = !this.asSource
      this.display(this.peerId, true)
    }
    this.close.onclick = () => this.toggle()
  }

  setLanguage(language: Language): void {
    this.language = language
    const text = copy[language]
    this.title.textContent = this.select.title = text.title
    this.select.setAttribute('aria-label', text.title)
    this.pane.setAttribute('aria-label', text.title)
    this.open.textContent = text.empty
    this.swap.setAttribute('aria-label', this.swap.title = text.swap)
    this.close.setAttribute('aria-label', this.close.title = text.close)
    this.mode.textContent = this.asSource ? text.preview : text.source
  }

  toggle(): void {
    this.pane.hidden = !this.pane.hidden
    if (this.pane.hidden) {
      this.revision++
      this.content.replaceChildren()
      document.getElementById('document-actions')?.focus()
    } else {
      this.sync(this.documents, this.activeId, true)
      if (this.peerId) this.select.focus()
      else this.open.focus()
    }
  }

  sync(documents: readonly DocumentSummary[], activeId: string | null, force = false): void {
    const previous = this.activeId
    this.documents = documents
    this.activeId = activeId
    if (this.pane.hidden) return
    const peers = documents.filter(doc => doc.id !== activeId)
    const preferred = this.peerId === activeId ? previous : this.peerId
    const next = peers.find(doc => doc.id === preferred) ?? peers[0]
    const choices = peers.map(doc => {
      const option = new Option(doc.name + (doc.dirty ? ' *' : ''), doc.id)
      option.title = doc.path ?? doc.name
      return option
    })
    this.select.replaceChildren(...choices)
    this.select.value = next?.id ?? ''
    this.open.hidden = Boolean(next)
    this.content.hidden = this.select.hidden = this.swap.hidden = this.mode.hidden = !next
    if (!next) {
      this.revision++
      this.peerId = ''
      this.content.replaceChildren()
    } else if (force || next.id !== this.peerId || next.path !== this.peerPath) {
      this.display(next.id)
    }
  }

  changed(id: string): void {
    if (!this.pane.hidden && id === this.peerId) this.display(id, true)
  }

  private display(id: string, keepScroll = false): void {
    const doc = this.documents.find(item => item.id === id)
    if (!doc) return
    const revision = ++this.revision
    this.peerId = id
    this.peerPath = doc.path
    const last = this.content.scrollTop / Math.max(1, this.content.scrollHeight - this.content.clientHeight)
    this.select.title = doc.path ?? doc.name
    if (!keepScroll) this.content.replaceChildren()
    void this.api.readOpenDocument(id).then(content => {
      if (revision !== this.revision || content === null) return
      if (content.length > 1_500_000 && !keepScroll) this.asSource = true
      if (!this.asSource) {
        try { this.render(resolveMarkdownImagePaths(content, doc.path), this.content) }
        catch { this.asSource = true }
      }
      if (this.asSource) this.content.textContent = content
      this.content.classList.toggle('reference-source', this.asSource)
      this.mode.textContent = this.asSource ? copy[this.language].preview : copy[this.language].source
      this.content.scrollTop = keepScroll ? last * (this.content.scrollHeight - this.content.clientHeight) : 0
    })
  }
}
