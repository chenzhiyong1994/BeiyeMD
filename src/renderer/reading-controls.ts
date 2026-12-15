import type { Language } from '../shared/contracts'
import { countMarkdownWords } from './workspace-model'
import { applyTheme, loadSavedTheme } from './themes/theme-manager'
import type { WorkspaceElements } from './workspace-view'
import { getLongSource } from './editor/long-source'
import './themes/reading.css'

const labels = {
  'zh-CN': {
    title: '阅读设置', focus: '专注模式', exit: '退出专注', find: '查找', font: '字体', size: '字号', width: '正文宽度',
    serif: '宋体', sans: '黑体', space: '舒展行距', typewriter: '打字机滚动', read: '只读模式', selected: '已选 {n} 字',
    reset: '恢复默认', theme: '主题', themes: ['纯白', '纸白', '雾蓝', '灰绿', '深灰', '纯黑']
  },
  en: {
    title: 'Reading settings', focus: 'Focus mode', exit: 'Exit focus', find: 'Find', font: 'Font', size: 'Size', width: 'Line width',
    serif: 'Serif', sans: 'Sans serif', space: 'Extra line spacing', typewriter: 'Typewriter scrolling', read: 'Read only', selected: '{n} selected',
    reset: 'Reset', theme: 'Theme', themes: ['White', 'Paper', 'Mist', 'Sage', 'Graphite', 'Black']
  },
  'zh-TW': {
    title: '閱讀設定', focus: '專注模式', exit: '退出專注', find: '尋找', font: '字型', size: '字號', width: '正文寬度',
    serif: '宋體', sans: '黑體', space: '舒展行距', typewriter: '打字機捲動', read: '唯讀模式', selected: '已選 {n} 字',
    reset: '恢復預設', theme: '主題', themes: ['純白', '紙白', '霧藍', '灰綠', '深灰', '純黑']
  }
}
const themes = ['light', 'paper', 'mist', 'sage', 'graphite', 'dark']
const defaults = { size: 17, width: 840, space: false, sans: false, typewriter: false }
const key = 'beiyemd-reading'
const get = (id: string) => document.getElementById(id)!
function readSettings(): typeof defaults {
  try {
    const data = JSON.parse(localStorage.getItem(key) || '{}')
    return {
      size: Math.max(14, Math.min(26, Number(data.size) || defaults.size)),
      width: Math.max(600, Math.min(1280, Number(data.width) || defaults.width)),
      sans: !!data.sans, space: !!data.space, typewriter: !!data.typewriter
    }
  } catch { return { ...defaults } }
}

export class ReadingControls {
  private settings = readSettings()
  private panel = document.createElement('section')
  private exit = document.createElement('button')
  private language: Language = 'zh-CN'
  private selectionTimer = 0
  private focus = false
  locked = false

  constructor(private readonly elements: WorkspaceElements, find: () => void, private readonly lock: () => void) {
    const toggle = get('reader-options')
    this.panel.className = 'reader-panel'
    this.panel.hidden = true
    this.panel.setAttribute('role', 'dialog')
    this.exit.className = 'exit-focus'
    this.exit.hidden = true
    document.body.append(this.panel, this.exit)
    toggle.onclick = () => {
      if (!this.panel.hidden) return this.hide()
      this.render()
      this.panel.hidden = false
      toggle.setAttribute('aria-expanded', 'true')
      this.panel.querySelector('button')?.focus()
    }
    get('search-current').onclick = find
    get('focus-mode').onclick = this.exit.onclick = () => this.toggleFocus()
    document.addEventListener('pointerdown', event => {
      if (!this.panel.hidden && !this.panel.contains(event.target as Node) && !toggle.contains(event.target as Node)) this.hide()
    })
    document.addEventListener('keydown', event => {
      if (event.isComposing || event.defaultPrevented) return
      if (event.key === 'Escape') {
        if (!this.panel.hidden) { this.hide(); toggle.focus() }
        else if (this.focus && !document.querySelector('[role=dialog]:not([hidden])')) this.toggleFocus()
      }
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        this.toggleFocus()
      }
    })
    document.addEventListener('selectionchange', () => {
      clearTimeout(this.selectionTimer)
      this.selectionTimer = window.setTimeout(() => this.updateSelection(), 80)
    }, true)
    for (const viewport of [elements.editor, elements.sourceShell]) {
      viewport.addEventListener('scroll', () => this.progress(), { passive: true, capture: true })
      viewport.addEventListener('input', event => {
        if (!this.settings.typewriter || (event as InputEvent).isComposing) return
        const target = viewport === elements.editor ? viewport : getLongSource()?.scrollDOM ?? elements.source
        requestAnimationFrame(() => this.centerCaret(target))
      }, true)
    }
    this.apply()
  }

  private centerCaret(viewport: HTMLElement): void {
    if (!viewport.clientHeight) return
    if (viewport instanceof HTMLTextAreaElement) {
      const probe = this.elements.sourceSearchHighlights.cloneNode(false) as HTMLElement
      probe.removeAttribute('id')
      const style = getComputedStyle(viewport)
      Object.assign(probe.style, { position: 'fixed', visibility: 'hidden', top: '0', left: '0',
        width: viewport.clientWidth + 'px', font: style.font, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
        padding: style.padding, tabSize: style.tabSize })
      probe.textContent = viewport.value.slice(0, viewport.selectionStart) + '\u200b'
      document.body.append(probe)
      viewport.scrollTop = probe.offsetHeight - parseFloat(style.paddingBottom) - viewport.clientHeight / 2
      probe.remove()
    } else {
      const selection = getSelection()
      if (!selection?.rangeCount || !viewport.contains(selection.anchorNode)) return
      const rect = selection.getRangeAt(0).getBoundingClientRect()
      if (rect.height) viewport.scrollTop += rect.top - viewport.getBoundingClientRect().top - viewport.clientHeight * .46
    }
  }

  progress(): void {
    const { editor, source } = this.elements
    const viewport = editor.hidden ? getLongSource()?.scrollDOM ?? source : editor
    const max = viewport.scrollHeight - viewport.clientHeight
    get('reading-progress').textContent = max > 0 ? Math.round(viewport.scrollTop / max * 100) + '%' : ''
  }

  private updateSelection(): void {
    const { source, editor } = this.elements
    const selection = getSelection()
    const long = editor.hidden ? getLongSource() : null
    const value = long?.hasFocus ? (long.selectionStart === long.selectionEnd ? '' : long.value.slice(long.selectionStart, long.selectionEnd))
      : document.activeElement === source ? source.value.slice(source.selectionStart, source.selectionEnd)
      : editor.contains(selection?.anchorNode ?? null) ? selection?.toString() : ''
    get('selection-count').textContent = value ? labels[this.language].selected.replace('{n}', String(countMarkdownWords(value))) : ''
  }

  private toggleFocus(): void {
    this.hide()
    this.focus = !this.focus
    document.body.classList.toggle('writing-focus', this.focus)
    this.exit.hidden = !this.focus
    get('focus-mode').setAttribute('aria-pressed', String(this.focus))
    this.elements.edgeToggle.hidden = this.focus
    const target = this.elements.editor.hidden ? getLongSource() ?? this.elements.source : this.elements.editor.querySelector<HTMLElement>('.ProseMirror')
    target?.focus({ preventScroll: true })
  }

  setLanguage(language: Language): void {
    this.language = language
    const copy = labels[language]
    this.panel.setAttribute('aria-label', copy.title)
    for (const [id, text] of [['reader-options', copy.title], ['focus-mode', copy.focus], ['search-current', copy.find]]) {
      const button = get(id)
      button.title = text
      button.setAttribute('aria-label', text)
    }
    this.exit.textContent = copy.exit + '   Esc'
    if (!this.panel.hidden) this.render()
    this.updateSelection()
  }

  hide(): void {
    this.panel.hidden = true
    get('reader-options').setAttribute('aria-expanded', 'false')
  }

  private apply(): void {
    const settings = this.settings
    document.body.style.setProperty('--page-size', settings.size + 'px')
    document.body.style.setProperty('--page-width', settings.width + 'px')
    document.body.classList.toggle('reader-sans', settings.sans)
    document.body.classList.toggle('reader-spacious', settings.space)
    document.body.classList.toggle('reader-locked', this.locked)
    document.body.classList.toggle('typewriter', settings.typewriter)
    localStorage.setItem(key, JSON.stringify(settings))
    requestAnimationFrame(() => this.progress())
  }

  private render(): void {
    const text = labels[this.language]
    this.panel.innerHTML = `
      <header><strong>${text.title}</strong><button data-reset>${text.reset}</button></header>
      <div class="theme-options" role="group" aria-label="${text.theme}">${themes.map((name, i) =>
        `<button data-theme="${name}" title="${text.themes[i]}" aria-label="${text.themes[i]}" aria-pressed="${name === loadSavedTheme()}"></button>`).join('')}</div>
      <label>${text.font}<select><option>${text.serif}</option><option>${text.sans}</option></select></label>
      ${(['size', 'width'] as const).map(name => `<label>${text[name]}<input data-range="${name}" type="range"
        ${name === 'size' ? 'min="14" max="26"' : 'min="600" max="1280" step="20"'}
        value="${this.settings[name]}"><output>${this.settings[name]}</output></label>`).join('')}
      ${(['space', 'typewriter', 'read'] as const).map(name => `<label>${text[name]}<input type="checkbox" data-flag="${name}" ${(name === 'read' ? this.locked : this.settings[name]) ? 'checked' : ''}></label>`).join('')}`
    this.panel.querySelector<HTMLButtonElement>('[data-reset]')!.onclick = () => {
      this.settings = { ...defaults }
      applyTheme('light')
      this.apply()
      this.render()
    }
    for (const button of this.panel.querySelectorAll<HTMLButtonElement>('[data-theme]')) button.onclick = () => {
      applyTheme(button.dataset.theme!)
      for (const node of this.panel.querySelectorAll('[data-theme]')) node.setAttribute('aria-pressed', String(node === button))
    }
    const select = this.panel.querySelector('select')!
    select.selectedIndex = Number(this.settings.sans)
    select.onchange = () => { this.settings.sans = !!select.selectedIndex; this.apply() }
    for (const control of this.panel.querySelectorAll('input')) control.oninput = () => {
      if (control.type === 'range') {
        this.settings[control.dataset.range as 'width' | 'size'] = control.valueAsNumber
        control.nextElementSibling!.textContent = control.value
      } else if (control.dataset.flag === 'read') {
        this.locked = control.checked
        this.lock()
      } else this.settings[control.dataset.flag as 'space' | 'typewriter'] = control.checked
      this.apply()
    }
  }
}
