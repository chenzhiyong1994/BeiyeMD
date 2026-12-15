import { TextSelection } from '@milkdown/kit/prose/state'
import { closeHistory } from '@milkdown/kit/prose/history'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'

import type { Language } from '../../shared/contracts'
import { getActiveEditorView, searchDecorationsKey } from './editor-access'
import { FindReplaceEngine, type TextMatch } from './find-replace-engine'
import { renderSourceSearchHighlights } from './source-search-highlights'
import { getLongSource } from './long-source'
import './find-replace.css'

interface DocumentMatch extends TextMatch {
  from: number
  to: number
}

interface SourceSearchSurface {
  editor: HTMLTextAreaElement
  highlights: HTMLElement
}

type Source = HTMLTextAreaElement | NonNullable<ReturnType<typeof getLongSource>>

const copy = {
  'zh-CN': {
    toggle: '显示或隐藏替换', options: '查找选项', confirm: '确认替换 {count} 处', cancel: '取消',
    title: '文档查找', query: '查找内容', replacement: '替换为…', previous: '上一个匹配', next: '下一个匹配', close: '关闭',
    caseSensitive: '区分大小写', wholeWord: '全词匹配', regularExpression: '正则表达式', replaceOne: '替换', replaceAll: '全部替换',
    invalidExpression: '正则表达式有误'
  },
  en: {
    toggle: 'Show or hide replace', options: 'Search options', confirm: 'Replace {count} matches', cancel: 'Cancel',
    title: 'Find in document', query: 'Find', replacement: 'Replace with…', previous: 'Previous match', next: 'Next match', close: 'Close',
    caseSensitive: 'Match case', wholeWord: 'Whole word', regularExpression: 'Regular expression', replaceOne: 'Replace', replaceAll: 'Replace all',
    invalidExpression: 'Invalid regular expression'
  },
  'zh-TW': {
    toggle: '顯示或隱藏取代', options: '尋找選項', confirm: '確認取代 {count} 處', cancel: '取消',
    title: '文件尋找', query: '尋找內容', replacement: '取代為…', previous: '上一個結果', next: '下一個結果', close: '關閉',
    caseSensitive: '區分大小寫', wholeWord: '全字匹配', regularExpression: '規則運算式', replaceOne: '取代', replaceAll: '全部取代',
    invalidExpression: '規則運算式有誤'
  }
} as const

export class FindReplacePanel {
  private readonly panel: HTMLElement
  private readonly toggle: HTMLButtonElement
  private readonly optionsToggle: HTMLButtonElement
  private readonly replaceRow = document.createElement('div')
  private readonly confirmation = document.createElement('div')
  private readonly confirmAll: HTMLButtonElement
  private readonly cancel: HTMLButtonElement
  private readonly query: HTMLInputElement
  private readonly replacement: HTMLInputElement
  private readonly counter: HTMLElement
  private readonly message: HTMLElement
  private readonly previousButton: HTMLButtonElement
  private readonly nextButton: HTMLButtonElement
  private readonly closeButton: HTMLButtonElement
  private readonly replaceButton: HTMLButtonElement
  private readonly replaceAllButton: HTMLButtonElement
  private readonly caseButton: HTMLButtonElement
  private readonly wordButton: HTMLButtonElement
  private readonly expressionButton: HTMLButtonElement
  private language: Language
  private open = false
  private activeMatch = -1
  private matches: DocumentMatch[] = []
  private scannedDocument?: unknown
  private previousFocus?: HTMLElement | null

  constructor(language: Language = 'zh-CN', private readonly sourceSurface?: SourceSearchSurface) {
    this.language = language
    this.panel = document.createElement('aside')
    this.panel.className = 'find-replace-panel'
    this.panel.hidden = true
    this.panel.setAttribute('role', 'dialog')
    this.panel.setAttribute('aria-modal', 'false')

    this.counter = document.createElement('span')
    this.counter.className = 'find-replace-counter'
    this.counter.setAttribute('aria-live', 'polite')
    this.closeButton = this.makeIconButton('×', () => this.hide())
    this.toggle = this.makeIconButton('›', () => {
      this.expand(this.replaceRow.hidden)
      if (this.replaceRow.hidden) this.query.focus()
      else this.replacement.focus()
      this.revealActive()
    })
    this.toggle.classList.add('find-replace-toggle')

    const queryRow = document.createElement('div')
    queryRow.className = 'find-replace-row find-query'
    this.query = this.makeInput()
    const queryField = this.wrapField(this.query)
    this.previousButton = this.makeIconButton('↑', () => this.move(-1))
    this.nextButton = this.makeIconButton('↓', () => this.move(1))

    this.replaceRow.className = 'find-replace-row find-substitute'
    this.replacement = this.makeInput()
    this.replaceButton = this.makeTextButton(() => this.replaceCurrent())
    this.replaceAllButton = this.makeTextButton(() => this.replaceEveryMatch())
    this.replaceRow.append(this.wrapField(this.replacement), this.replaceButton, this.replaceAllButton)
    this.confirmation.className = 'find-confirm'
    this.cancel = this.makeTextButton(() => this.cancelAll())
    this.confirmAll = this.makeTextButton(() => this.applyAll())
    this.confirmAll.classList.add('find-confirm-all')
    this.confirmation.append(this.cancel, this.confirmAll)
    this.confirmation.hidden = true

    const options = document.createElement('div')
    options.className = 'find-replace-options'
    this.caseButton = this.makeOption('Aa')
    this.wordButton = this.makeOption('Ab')
    this.expressionButton = this.makeOption('.*')
    this.message = document.createElement('span')
    this.message.className = 'find-replace-message'
    this.optionsToggle = this.makeIconButton('···', () => {
      const expanded = this.panel.classList.toggle('show-options')
      this.optionsToggle.setAttribute('aria-expanded', String(expanded))
      this.revealActive()
    })
    this.optionsToggle.classList.add('find-options-toggle')
    options.append(this.caseButton, this.wordButton, this.expressionButton)
    queryRow.append(this.toggle, queryField, this.counter, this.optionsToggle, options, this.previousButton, this.nextButton, this.closeButton)

    this.panel.append(queryRow, this.replaceRow, this.confirmation, this.message)
    document.body.append(this.panel)
    this.bindEvents()
    this.setLanguage(language)
    window.addEventListener('resize', () => {
      if (!this.open) return
      this.position()
      this.revealActive()
    })
  }

  setLanguage(language: Language): void {
    this.language = language
    const text = copy[language]
    this.panel.setAttribute('aria-label', text.title)
    this.setLabel(this.toggle, text.toggle)
    this.setLabel(this.optionsToggle, text.options)
    this.cancel.textContent = text.cancel
    this.confirmAll.textContent = text.confirm.replace('{count}', String(this.matches.length))
    this.query.placeholder = text.query
    this.replacement.placeholder = text.replacement
    this.setLabel(this.query, text.query)
    this.setLabel(this.replacement, text.replacement)
    this.setLabel(this.previousButton, text.previous)
    this.setLabel(this.nextButton, text.next)
    this.setLabel(this.closeButton, text.close)
    this.setLabel(this.caseButton, text.caseSensitive)
    this.setLabel(this.wordButton, text.wholeWord)
    this.setLabel(this.expressionButton, text.regularExpression)
    this.replaceButton.textContent = text.replaceOne
    this.replaceAllButton.textContent = text.replaceAll
    this.setLabel(this.replaceButton, text.replaceOne)
    this.setLabel(this.replaceAllButton, text.replaceAll)
  }

  show(query?: string, replace = false, occurrence = 0): void {
    const source = this.sourceEditor()
    const view = getActiveEditorView()
    if (!this.open) this.previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const selection = view?.state.selection
    const selected = source
      ? source.value.slice(source.selectionStart, source.selectionEnd)
      : selection && !selection.empty ? view?.state.doc.textBetween(selection.from, selection.to, '\n') : ''
    if (query !== undefined) {
      this.query.value = query
      for (const option of [this.caseButton, this.wordButton, this.expressionButton]) {
        option.classList.remove('active')
        option.setAttribute('aria-pressed', 'false')
      }
    } else if (!this.open && selected && selected.length <= 256 && !/[\r\n]/u.test(selected)) this.query.value = selected
    this.open = true
    this.panel.hidden = false
    this.panel.classList.remove('show-options')
    this.optionsToggle.setAttribute('aria-expanded', 'false')
    this.position()
    this.expand(replace)
    const input = replace && this.query.value && !this.replaceRow.hidden ? this.replacement : this.query
    input.focus()
    input.select()
    this.recalculate(true, occurrence)
  }

  hide(): void {
    if (!this.open) return
    const active = this.matches[this.activeMatch]
    this.open = false
    this.panel.hidden = true
    this.matches = []
    this.activeMatch = -1
    this.message.textContent = ''
    this.scannedDocument = undefined
    this.clearPreviewHighlights()
    const previous = this.previousFocus
    this.previousFocus = null
    if (previous && !previous.closest('#content-shell') && previous.matches('input, textarea') && previous.getClientRects().length) {
      previous.focus({ preventScroll: true })
      return
    }
    const source = this.sourceEditor()
    if (source) source.focus()
    else {
      const view = getActiveEditorView()
      if (view && active && active.to <= view.state.doc.content.size) view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(active.to))))
      view?.focus()
    }
  }

  refresh(): void {
    if (this.open) {
      this.position()
      this.recalculate(false)
    }
  }

  private position(): void {
    const source = this.sourceEditor()
    const viewport = source instanceof HTMLTextAreaElement ? source : source?.scrollDOM ?? document.getElementById('editor')
    if (!viewport) return
    const bounds = viewport.getBoundingClientRect()
    const width = Math.max(210, Math.min(490, bounds.width - 20))
    this.panel.classList.toggle('narrow', width < 386)
    this.panel.classList.remove('at-bottom')
    this.panel.style.width = width + 'px'
    this.panel.style.right = Math.max(10, window.innerWidth - bounds.right + 10) + 'px'
    this.panel.style.top = bounds.top + 10 + 'px'
    this.panel.style.bottom = 'auto'
  }

  private writable(): boolean {
    const source = this.sourceEditor()
    return source ? !source.readOnly : Boolean(getActiveEditorView()?.editable)
  }

  private expand(expanded: boolean): void {
    this.replaceRow.hidden = !expanded || !this.writable()
    this.toggle.setAttribute('aria-expanded', String(!this.replaceRow.hidden))
    this.confirmation.hidden = true
  }

  private revealActive(): void {
    const source = this.sourceEditor()
    if (source) this.selectSourceMatch(source)
    else this.scrollPreviewToActive()
  }

  private bindEvents(): void {
    for (const input of [this.query, this.replacement]) {
      input.addEventListener('input', (event) => {
        if (!(event as InputEvent).isComposing) this.recalculate(input === this.query)
      })
      input.addEventListener('compositionend', () => this.recalculate(input === this.query))
    }
    this.query.addEventListener('keydown', (event) => {
      if (event.isComposing || event.keyCode === 229 || event.key !== 'Enter') return
      event.preventDefault()
      this.move(event.shiftKey ? -1 : 1)
    })
    this.replacement.addEventListener('keydown', (event) => {
      if (event.isComposing || event.keyCode === 229 || event.key !== 'Enter') return
      event.preventDefault()
      if (event.metaKey || event.ctrlKey) this.replaceEveryMatch()
      else this.replaceCurrent()
    })
    for (const button of [this.caseButton, this.wordButton, this.expressionButton]) {
      button.addEventListener('click', () => {
        const active = !button.classList.contains('active')
        button.classList.toggle('active', active)
        button.setAttribute('aria-pressed', String(active))
        this.recalculate()
      })
    }
    this.panel.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault()
        if (!this.confirmation.hidden) this.cancelAll()
        else this.hide()
      }
      event.stopPropagation()
    })
  }

  private recalculate(scroll = true, occurrence?: number): void {
    const engine = this.engine()
    const source = this.sourceEditor()
    const text = source?.value
    this.scannedDocument = text ?? getActiveEditorView()?.state.doc
    this.confirmation.hidden = true
    const previousMatch = scroll ? undefined : this.matches[this.activeMatch]
    this.message.textContent = engine.error ? copy[this.language].invalidExpression : ''
    this.matches = []
    this.activeMatch = -1
    if (engine.error || !this.query.value) {
      this.clearPreviewHighlights()
      this.updateAvailability()
      return
    }

    if (text !== undefined) {
      this.matches = engine.locate(text).map((match) => ({ ...match, from: match.start, to: match.end }))
    } else {
      const view = getActiveEditorView()
      view?.state.doc.descendants((node, position) => {
        if (!node.isText || !node.text) return
        const matches = engine.locate(node.text)
        this.matches.push(...matches.map((match) => ({ ...match, from: position + match.start, to: position + match.end })))
      })
    }
    this.activeMatch = this.matches.length ? Math.max(0, occurrence !== undefined ? Math.min(occurrence, this.matches.length - 1) : this.matches.findIndex((match) =>
      match.from === previousMatch?.from && match.to === previousMatch.to
    )) : -1
    if (source) {
      this.clearPreviewHighlights(false)
      this.paintSourceHighlights(source)
      if (scroll) this.selectSourceMatch(source)
    } else {
      this.paintPreviewHighlights()
      if (scroll) this.scrollPreviewToActive()
    }
    this.updateAvailability()
  }

  private move(delta: number): void {
    if (!this.isCurrent()) { this.recalculate(); return }
    if (!this.matches.length) return
    this.activeMatch = (this.activeMatch + delta + this.matches.length) % this.matches.length
    const source = this.sourceEditor()
    if (source) {
      this.paintSourceHighlights(source)
      this.selectSourceMatch(source)
    }
    else {
      this.paintPreviewHighlights()
      this.scrollPreviewToActive()
    }
    this.updateAvailability()
  }

  private replaceCurrent(): void {
    const match = this.matches[this.activeMatch]
    if (!this.writable() || this.replaceRow.hidden || !match) return
    if (!this.isCurrent()) { this.recalculate(); return }
    const nextMatch = this.activeMatch < this.matches.length - 1 ? this.activeMatch : 0
    const source = this.sourceEditor()
    if (source && !(source instanceof HTMLTextAreaElement)) {
      source.replace(match.from, match.to, match.replacement)
    } else if (source) {
      source.setRangeText(match.replacement, match.from, match.to, 'end')
      source.dispatchEvent(new InputEvent('input', { inputType: 'insertReplacementText', bubbles: true }))
    } else {
      const view = getActiveEditorView()
      if (!view) return
      view.dispatch(closeHistory(view.state.tr.insertText(match.replacement, match.from, match.to)))
      view.dispatch(closeHistory(view.state.tr))
    }
    this.recalculate(true, nextMatch)
  }

  private replaceEveryMatch(): void {
    if (!this.writable() || this.replaceRow.hidden || !this.matches.length) return
    if (!this.isCurrent()) { this.recalculate(); return }
    this.confirmAll.textContent = copy[this.language].confirm.replace('{count}', String(this.matches.length))
    this.confirmation.hidden = false
    this.confirmAll.focus()
    this.revealActive()
  }

  private isCurrent(): boolean {
    return this.scannedDocument === (this.sourceEditor()?.value ?? getActiveEditorView()?.state.doc)
  }

  private cancelAll(): void {
    this.confirmation.hidden = true
    this.replacement.focus()
  }

  private applyAll(): void {
    if (this.confirmation.hidden || !this.writable() || this.replaceRow.hidden || !this.matches.length) return
    this.cancelAll()
    if (!this.isCurrent()) { this.recalculate(); return }
    const source = this.sourceEditor()
    if (source && !(source instanceof HTMLTextAreaElement)) {
      const text = source.value
      const parts: string[] = []
      let cursor = 0
      for (const match of this.matches) {
        parts.push(text.slice(cursor, match.from), match.replacement)
        cursor = match.to
      }
      parts.push(text.slice(cursor))
      source.replace(0, text.length, parts.join(''))
    } else if (source) {
      source.value = this.engine().replaceEvery(source.value)
      source.dispatchEvent(new InputEvent('input', { inputType: 'insertReplacementText', bubbles: true }))
    } else {
      const view = getActiveEditorView()
      if (!view) return
      let transaction = view.state.tr
      for (const match of [...this.matches].reverse()) transaction = transaction.insertText(match.replacement, match.from, match.to)
      view.dispatch(closeHistory(transaction))
      view.dispatch(closeHistory(view.state.tr))
    }
    this.recalculate()
  }

  private engine(): FindReplaceEngine {
    return new FindReplaceEngine({
      query: this.query.value,
      replacement: this.replacement.value,
      caseSensitive: this.caseButton.classList.contains('active'),
      wholeWord: this.wordButton.classList.contains('active'),
      regularExpression: this.expressionButton.classList.contains('active')
    })
  }

  private sourceEditor(): Source | null {
    if (!document.getElementById('source-editor-shell')?.classList.contains('visible')) return null
    return getLongSource() ?? this.sourceSurface?.editor ?? document.getElementById('source-editor') as HTMLTextAreaElement | null
  }

  private paintSourceHighlights(source: Source): void {
    if (!(source instanceof HTMLTextAreaElement)) {
      source.highlight(this.matches, this.activeMatch)
      return
    }
    const root = this.sourceSurface?.highlights ?? document.getElementById('source-search-highlights')
    if (root) {
      // Match the textarea's text width, excluding its scrollbar gutter.
      root.style.width = `${source.clientWidth}px`
      renderSourceSearchHighlights(root, source.value, this.matches, this.activeMatch)
    }
  }

  private clearSourceHighlights(): void {
    const source = this.sourceEditor()
    if (source && !(source instanceof HTMLTextAreaElement)) source.highlight([], -1)
    const root = this.sourceSurface?.highlights ?? document.getElementById('source-search-highlights')
    root?.replaceChildren()
  }

  private paintPreviewHighlights(): void {
    const view = getActiveEditorView()
    if (!view) return
    const decorations = this.matches.map((match, index) => Decoration.inline(match.from, match.to, {
      class: index === this.activeMatch ? 'search-match-current' : 'search-match'
    }))
    view.dispatch(view.state.tr.setMeta(searchDecorationsKey, DecorationSet.create(view.state.doc, decorations)))
  }

  private clearPreviewHighlights(clearSource = true): void {
    const view = getActiveEditorView()
    if (view) view.dispatch(view.state.tr.setMeta(searchDecorationsKey, DecorationSet.empty))
    if (clearSource) this.clearSourceHighlights()
  }

  private scrollPreviewToActive(): void {
    const view = getActiveEditorView()
    const match = this.matches[this.activeMatch]
    const viewport = document.getElementById('editor')
    if (!view || !match || !viewport) return
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, match.from, match.to)))
    this.scrollToMatch(viewport, view.coordsAtPos(match.from))
  }

  private selectSourceMatch(source: Source): void {
    const match = this.matches[this.activeMatch]
    if (!match) return
    if (!(source instanceof HTMLTextAreaElement)) {
      source.reveal(match.from, match.to)
      // CodeMirror draws the newly visible lines on its next measurement.
      // Leave its centered scroll position intact, moving only the panel.
      requestAnimationFrame(() => {
        if (!this.open || this.sourceEditor() !== source || this.matches[this.activeMatch] !== match) return
        const bounds = source.scrollDOM.getBoundingClientRect()
        this.panel.style.top = bounds.top + 10 + 'px'
        this.panel.style.bottom = 'auto'
        const hit = source.scrollDOM.querySelector('.source-search-match-current')?.getClientRects()[0]
        const panel = this.panel.getBoundingClientRect()
        if (hit && hit.top < panel.bottom + 4 && hit.right >= panel.left && hit.left <= panel.right) {
          this.panel.style.top = 'auto'
          this.panel.style.bottom = Math.max(10, window.innerHeight - bounds.bottom + 10) + 'px'
        }
      })
      return
    }
    source.setSelectionRange(match.from, match.to)
    const root = this.sourceSurface?.highlights ?? document.getElementById('source-search-highlights')
    if (!root) return
    // A previous navigation may have scrolled before its scroll event was delivered.
    root.style.transform = `translateY(${-source.scrollTop}px)`
    let point = root.querySelector('.source-search-match-current')?.getClientRects()[0]
    // Zero-width regular expressions have no highlight element; measure their caret.
    if (!point) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      let node = walker.nextNode()
      let offset = match.from
      while (node && offset > (node.textContent?.length ?? 0)) {
        offset -= node.textContent?.length ?? 0
        node = walker.nextNode()
      }
      if (node) {
        const range = document.createRange()
        range.setStart(node, offset)
        range.collapse(true)
        point = range.getClientRects()[0]
      }
    }
    if (point) this.scrollToMatch(source, point)
  }

  private scrollToMatch(viewport: HTMLElement, point: { top: number; bottom: number; left: number; right: number }): void {
    const bounds = viewport.getBoundingClientRect()
    this.panel.style.top = bounds.top + 10 + 'px'
    this.panel.style.bottom = 'auto'
    const panel = this.panel.getBoundingClientRect()
    const overlapsPanel = point.left <= panel.right && point.right >= panel.left
    const visibleTop = overlapsPanel ? Math.max(bounds.top, panel.bottom + 16) : bounds.top
    const targetTop = visibleTop + Math.max(0, bounds.bottom - visibleTop) * .32
    const originalScroll = viewport.scrollTop
    viewport.scrollTo({ top: originalScroll + point.top - targetTop, behavior: 'instant' })
    // At the first line the document cannot scroll further. Move the panel
    // instead of covering the active result in a narrow editor.
    if (overlapsPanel && point.top + originalScroll - viewport.scrollTop < panel.bottom + 4) {
      this.panel.style.top = 'auto'
      this.panel.style.bottom = Math.max(10, window.innerHeight - bounds.bottom + 10) + 'px'
    }
  }

  private updateAvailability(): void {
    const disabled = this.matches.length === 0
    const locked = !this.writable()
    if (locked) this.expand(false)
    this.toggle.disabled = locked
    for (const button of [this.previousButton, this.nextButton]) button.disabled = disabled
    for (const button of [this.replaceButton, this.replaceAllButton]) button.disabled = locked || disabled
    this.counter.textContent = this.matches.length ? `${this.activeMatch + 1} / ${this.matches.length}` : this.query.value ? '0 / 0' : ''
  }

  private makeInput(): HTMLInputElement {
    const input = document.createElement('input')
    input.type = 'text'
    input.autocomplete = 'off'
    input.spellcheck = false
    return input
  }

  private wrapField(input: HTMLInputElement): HTMLElement {
    const field = document.createElement('label')
    field.className = 'find-replace-field'
    field.append(input)
    return field
  }

  private makeIconButton(label: string, action: () => void): HTMLButtonElement {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'find-replace-icon'
    button.textContent = label
    button.addEventListener('mousedown', (event) => event.preventDefault())
    button.addEventListener('click', action)
    return button
  }

  private makeTextButton(action: () => void): HTMLButtonElement {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'find-replace-action'
    button.addEventListener('mousedown', (event) => event.preventDefault())
    button.addEventListener('click', action)
    return button
  }

  private makeOption(label: string): HTMLButtonElement {
    const button = this.makeIconButton(label, () => undefined)
    button.className = 'find-replace-option'
    button.setAttribute('aria-pressed', 'false')
    return button
  }

  private setLabel(element: HTMLElement, label: string): void {
    element.setAttribute('aria-label', label)
    if (element instanceof HTMLButtonElement) element.title = label
  }
}
