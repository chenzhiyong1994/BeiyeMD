import type { CommandPalettePayload, DocumentSnapshot, Language, PaletteDocument, RecentDocument } from '../../preload/index'

type PaletteItem =
  | { kind: 'open'; document: PaletteDocument; excerpt: string; score: number; line?: number; occurrence?: number }
  | { kind: 'recent'; document: RecentDocument; excerpt: string; score: number }

const paletteText = {
  'zh-CN': {
    title: '快速打开', placeholder: '搜索文档名称、路径或正文…', open: '已打开', recent: '最近使用', empty: '没有找到匹配内容',
    loading: '正在整理文档…', hint: '↑↓ 选择  ·  Enter 打开  ·  Esc 关闭', unsaved: '未保存文档'
  },
  en: {
    title: 'Quick Open', placeholder: 'Search document names, paths, or content…', open: 'Open', recent: 'Recent', empty: 'No matching content',
    loading: 'Collecting documents…', hint: '↑↓ Select  ·  Enter Open  ·  Esc Close', unsaved: 'Unsaved document'
  },
  'zh-TW': {
    title: '快速開啟', placeholder: '搜尋文件名稱、路徑或正文…', open: '已開啟', recent: '最近使用', empty: '找不到符合內容',
    loading: '正在整理文件…', hint: '↑↓ 選擇  ·  Enter 開啟  ·  Esc 關閉', unsaved: '未儲存文件'
  }
} as const

function normalize(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase()
}

function fuzzyScore(value: string, query: string, path = false): number {
  const haystack = normalize(value)
  const needle = normalize(query)
  if (!needle) return 1
  const directIndex = haystack.indexOf(needle)
  if (haystack === needle) return path ? 2000 : 2200
  if (!path && haystack.replace(/\.(?:md|markdown)$/u, '') === needle) return 2100
  if (directIndex >= 0) {
    const base = path ? 1300 : directIndex === 0 ? 1800 : 1550
    return base - Math.min(190, directIndex * 2 + haystack.length - needle.length)
  }

  let cursor = 0
  let gap = 0
  for (const char of needle) {
    const found = haystack.indexOf(char, cursor)
    if (found < 0) return -1
    gap += found - cursor
    cursor = found + char.length
  }
  return (path ? 350 : 500) - Math.min(gap, 240)
}

function excerptAround(content: string, query: string): string {
  const compact = content.replace(/\s+/g, ' ').trim()
  if (!compact) return ''
  const index = normalize(compact).indexOf(normalize(query))
  if (index < 0) return compact.slice(0, 116)
  const start = Math.max(0, index - 16)
  const end = Math.min(compact.length, index + query.length + 68)
  return `${start > 0 ? '…' : ''}${compact.slice(start, end)}${end < compact.length ? '…' : ''}`
}

const corpus = new WeakMap<PaletteDocument, string>()

export function rankPaletteItems(payload: CommandPalettePayload, query: string, language: Language): PaletteItem[] {
  const items: PaletteItem[] = []
  const needle = query.toLowerCase()
  for (const document of payload.openDocuments) {
    const score = query ? Math.max(fuzzyScore(document.name, query), fuzzyScore(document.path ?? '', query, true)) : 20
    if (score >= 0) items.push({ kind: 'open', document, excerpt: document.path ?? paletteText[language].unsaved, score })
    if (!query) continue
    // Cache the folded text for this palette session. Generate a row for each
    // matching source line while retaining its true offset among all hits.
    let content = corpus.get(document)
    if (content === undefined) {
      content = document.content.toLowerCase()
      corpus.set(document, content)
    }
    let line = 1
    let occurrence = 0
    let rows = 0
    let start = 0
    let hit = content.indexOf(needle)
    while (hit >= 0 && rows < 30) {
      let next = content.indexOf('\n', start)
      while (next >= 0 && next < hit) {
        line++
        start = next + 1
        next = content.indexOf('\n', start)
      }
      const end = next === -1 ? content.length : next
      const row = document.content.slice(start, end)
      if (!/^<!--\s*(?:beiye:columns|beiyemd:table-widths)=/u.test(row)) {
        items.push({ kind: 'open', document, line, occurrence, excerpt: excerptAround(row, query), score: 940 - rows * 8 })
        rows++
      }
      do {
        occurrence++
        hit = content.indexOf(needle, hit + needle.length)
      } while (hit >= 0 && hit < end)
    }
  }
  for (const document of payload.recentDocuments) {
    const score = query ? Math.max(fuzzyScore(document.name, query), fuzzyScore(document.path, query, true)) : 10
    if (score >= 0) items.push({ kind: 'recent', document, excerpt: document.path, score })
  }
  return items.sort((a, b) => b.score - a.score).slice(0, 30)
}

function emphasize(element: HTMLElement, text: string, query: string): void {
  const from = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1
  if (from < 0) { element.textContent = text; return }
  const mark = document.createElement('mark')
  mark.textContent = text.slice(from, from + query.length)
  element.append(text.slice(0, from), mark, text.slice(from + query.length))
}

export class CommandPalette {
  private overlay: HTMLDivElement
  private panel: HTMLDivElement
  private input: HTMLInputElement
  private list: HTMLDivElement
  private title: HTMLDivElement
  private hint: HTMLDivElement
  private payload: CommandPalettePayload = { openDocuments: [], recentDocuments: [] }
  private items: PaletteItem[] = []
  private selectedIndex = 0
  private previousFocus?: HTMLElement
  private generation = 0
  private language: Language

  constructor(
    language: Language,
    private readonly getData: () => Promise<CommandPalettePayload | null>,
    private readonly getSnapshot: () => DocumentSnapshot | undefined,
    private readonly activateDocument: (documentId: string, snapshot?: DocumentSnapshot) => Promise<boolean>,
    private readonly openRecentDocument: (path: string, snapshot?: DocumentSnapshot) => Promise<boolean>,
    private readonly findAfterOpen: (query: string, occurrence: number) => void
  ) {
    this.language = language
    this.overlay = document.createElement('div')
    this.overlay.className = 'command-palette-overlay'
    this.overlay.hidden = true

    this.panel = document.createElement('div')
    this.panel.className = 'command-palette'
    this.panel.setAttribute('role', 'dialog')
    this.panel.setAttribute('aria-modal', 'true')

    const heading = document.createElement('div')
    heading.className = 'command-palette-heading'
    this.title = document.createElement('div')
    this.title.className = 'command-palette-title'
    const key = document.createElement('kbd')
    key.textContent = window.electronAPI.platform === 'darwin' ? '⌘ P' : 'Ctrl P'
    heading.append(this.title, key)

    const inputShell = document.createElement('label')
    inputShell.className = 'command-palette-input-shell'
    inputShell.innerHTML = '<svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5"/><path d="m12.2 12.2 4 4"/></svg>'
    this.input = document.createElement('input')
    this.input.type = 'text'
    this.input.autocomplete = 'off'
    this.input.spellcheck = false
    inputShell.append(this.input)

    this.list = document.createElement('div')
    this.list.className = 'command-palette-results'
    this.list.id = 'quick-open-results'
    this.list.setAttribute('role', 'listbox')
    this.input.setAttribute('role', 'combobox')
    this.input.setAttribute('aria-expanded', 'true')
    this.input.setAttribute('aria-controls', this.list.id)

    this.hint = document.createElement('div')
    this.hint.className = 'command-palette-hint'
    this.panel.append(heading, inputShell, this.list, this.hint)
    this.overlay.append(this.panel)
    document.body.append(this.overlay)

    this.input.addEventListener('input', (event) => {
      if ((event as InputEvent).isComposing) return
      this.selectedIndex = 0
      this.render()
    })
    this.input.addEventListener('compositionend', () => { this.selectedIndex = 0; this.render() })
    this.input.addEventListener('keydown', (event) => this.onKeydown(event))
    this.list.addEventListener('mousemove', (event) => {
      const row = (event.target as HTMLElement).closest<HTMLElement>('[data-palette-index]')
      if (!row || this.selectedIndex === Number(row.dataset.paletteIndex)) return
      this.selectedIndex = Number(row.dataset.paletteIndex)
      this.syncSelection()
    })
    this.list.addEventListener('click', (event) => {
      const row = (event.target as HTMLElement).closest<HTMLElement>('[data-palette-index]')
      if (!row) return
      this.selectedIndex = Number(row.dataset.paletteIndex)
      void this.openSelected()
    })
    this.overlay.addEventListener('mousedown', (event) => {
      if (event.target === this.overlay) this.hide()
    })
    this.setLanguage(language)
  }

  setLanguage(language: Language): void {
    this.language = language
    const text = paletteText[language]
    this.title.textContent = text.title
    this.panel.setAttribute('aria-label', text.title)
    this.input.placeholder = text.placeholder
    this.input.setAttribute('aria-label', text.placeholder)
    this.hint.textContent = text.hint
    if (!this.overlay.hidden) this.render()
  }

  async show(initialQuery = ''): Promise<void> {
    if (!this.overlay.hidden) { this.input.focus(); this.input.select(); return }
    const generation = ++this.generation
    this.previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    this.overlay.hidden = false
    document.body.classList.add('has-modal-overlay')
    this.input.value = initialQuery
    this.list.innerHTML = `<div class="command-palette-empty">${paletteText[this.language].loading}</div>`
    this.input.focus()
    const payload = await this.getData()
    if (this.overlay.hidden || generation !== this.generation) return
    this.payload = payload ?? { openDocuments: [], recentDocuments: [] }
    this.selectedIndex = 0
    this.render()
    this.input.focus()
  }

  hide(restore = true): void {
    ++this.generation
    this.overlay.hidden = true
    document.body.classList.remove('has-modal-overlay')
    this.payload = { openDocuments: [], recentDocuments: [] }
    this.items = []
    this.list.replaceChildren()
    if (restore) {
      const target = this.previousFocus
      if (target && target !== document.body && target.getClientRects().length) target.focus({ preventScroll: true })
      else document.querySelector<HTMLElement>('#source-editor-shell.visible textarea, #editor:not([hidden]) .ProseMirror')?.focus({ preventScroll: true })
    }
    this.previousFocus = undefined
  }

  private onKeydown(event: KeyboardEvent): void {
    event.stopPropagation()
    if (event.isComposing || event.keyCode === 229) return
    if (event.key === 'Tab') { event.preventDefault(); return }
    if (event.key === 'Escape') {
      event.preventDefault()
      this.hide()
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (this.items.length === 0) return
      const delta = event.key === 'ArrowDown' ? 1 : -1
      this.selectedIndex = (this.selectedIndex + delta + this.items.length) % this.items.length
      this.syncSelection(true)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      void this.openSelected()
    }
  }

  private render(): void {
    const query = this.input.value.trim()
    this.items = rankPaletteItems(this.payload, query, this.language)
    this.input.removeAttribute('aria-activedescendant')
    this.selectedIndex = Math.min(this.selectedIndex, Math.max(0, this.items.length - 1))
    this.list.innerHTML = ''
    if (this.items.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'command-palette-empty'
      empty.textContent = paletteText[this.language].empty
      this.list.append(empty)
      return
    }

    this.items.forEach((item, index) => {
      const row = document.createElement('button')
      row.type = 'button'
      row.id = 'quick-open-' + index
      row.tabIndex = -1
      row.className = 'command-palette-result'
      row.dataset.paletteIndex = String(index)
      row.setAttribute('role', 'option')

      const marker = document.createElement('span')
      marker.className = 'command-palette-marker'
      marker.textContent = item.kind === 'recent' ? '↗' : item.line ? '¶' : '#'
      const copy = document.createElement('span')
      copy.className = 'command-palette-copy'
      const name = document.createElement('span')
      name.className = 'command-palette-name'
      emphasize(name, item.document.name, query)
      if (item.kind === 'open' && item.line) {
        const line = document.createElement('span')
        line.className = 'command-palette-line'
        line.textContent = this.language === 'en' ? 'Line ' + item.line : '第 ' + item.line + ' 行'
        name.append(line)
      }
      const excerpt = document.createElement('span')
      excerpt.className = 'command-palette-excerpt'
      emphasize(excerpt, item.excerpt, query)
      const badge = document.createElement('span')
      badge.className = 'command-palette-badge'
      badge.textContent = item.kind === 'open' ? paletteText[this.language].open : paletteText[this.language].recent
      copy.append(name, excerpt)
      row.append(marker, copy, badge)
      this.list.append(row)
    })
    this.syncSelection()
  }

  private syncSelection(scroll = false): void {
    this.list.querySelectorAll<HTMLElement>('[data-palette-index]').forEach((row) => {
      const active = Number(row.dataset.paletteIndex) === this.selectedIndex
      row.classList.toggle('selected', active)
      row.setAttribute('aria-selected', String(active))
      if (active) this.input.setAttribute('aria-activedescendant', row.id)
      if (active && scroll) row.scrollIntoView({ block: 'nearest' })
    })
  }

  private async openSelected(): Promise<void> {
    const item = this.items[this.selectedIndex]
    if (!item) return
    const query = this.input.value.trim()
    this.hide(false)
    const generation = this.generation
    const opened = item.kind === 'open'
      ? await this.activateDocument(item.document.id, this.getSnapshot())
      : await this.openRecentDocument(item.document.path, this.getSnapshot())
    if (opened && item.kind === 'open' && item.occurrence !== undefined && query) {
      const occurrence = item.occurrence
      requestAnimationFrame(() => {
        if (generation === this.generation && this.getSnapshot()?.id === item.document.id) this.findAfterOpen(query, occurrence)
      })
    }
  }
}
