import type { Language } from '../../preload/index'
import type { getLongSource } from './long-source'

export interface OutlineHeading {
  level: number
  text: string
  line: number
  offset: number
  index: number
}

const outlineText = {
  'zh-CN': { empty: '当前文档还没有标题', line: '第 {line} 行', toggle: '展开或折叠子标题', untitled: '无标题' },
  en: { empty: 'No headings in this document', line: 'Line {line}', toggle: 'Toggle subheadings', untitled: 'Untitled' },
  'zh-TW': { empty: '目前文件還沒有標題', line: '第 {line} 行', toggle: '展開或摺疊子標題', untitled: '無標題' }
} as const

function headingText(value = ''): string {
  let end = value.length
  while (end && value[end - 1] === '#') end--
  return end === 0 || /[ \t]/.test(value[end - 1]) ? value.slice(0, end).trim() : value.trim()
}

export function extractOutline(markdown: string): OutlineHeading[] {
  const headings: OutlineHeading[] = []
  const lines = markdown.split('\n')
  let fence = ''
  let paragraph: { offset: number; line: number } | null = null
  let offset = 0
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trimEnd()
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !marker[2]) fence = ''
    } else if (marker) {
      paragraph = null
      fence = marker[1]
    } else {
      const match = line.match(/^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/)
      const underline = paragraph && line.match(/^ {0,3}(=+|-+)$/)
      if (match) {
        headings.push({
          level: match[1].length,
          text: headingText(match[2]),
          line: index + 1,
          offset,
          index: headings.length
        })
        paragraph = null
      } else if (paragraph && underline) {
        const text = lines.slice(paragraph.line - 1, index).map(line => line.trim()).join(' ')
        headings.push({ ...paragraph, text, level: underline[1][0] === '=' ? 1 : 2, index: headings.length })
        paragraph = null
      } else if (!line || /^(?: {4}|\t| {0,3}(?:>|[#*-]{3,}$|_{3,}$|(?:[-*+]|\d+[.)])\s|\|))/.test(line)) {
        paragraph = null
      } else {
        paragraph ??= { offset, line: index + 1 }
      }
    }
    offset += lines[index].length + 1
  }
  return headings
}

export class OutlinePanel {
  private headings: OutlineHeading[] = []
  private language: Language
  private documentId: string | null = null
  private collapsed = new Set<number>()
  private rows: HTMLElement[] = []
  private parents: number[] = []
  private active = -1
  private current = -1
  private frame = 0
  private previewHeadings: { element: HTMLElement; index: number }[] | null = null
  private readonly editor = document.getElementById('editor')!
  private readonly source = document.getElementById('source-editor') as HTMLTextAreaElement
  private readonly sourceShell = document.getElementById('source-editor-shell')!

  constructor(
    private readonly container: HTMLElement,
    language: Language,
    private readonly onSelect: (heading: OutlineHeading) => void,
    // Type-only dependency keeps the Markdown quality worker independent of CodeMirror.
    private readonly longSource: typeof getLongSource = () => null
  ) {
    this.language = language
    this.container.addEventListener('click', (event) => {
      const target = event.target as HTMLElement
      const row = target.closest<HTMLElement>('[data-outline-index]')
      const heading = row ? this.headings[Number(row.dataset.outlineIndex)] : undefined
      if (!heading) return
      if (target.closest('.expandable')) this.toggle(heading.index)
      else {
        this.highlight(heading.index)
        this.onSelect(heading)
      }
    })
    this.container.addEventListener('keydown', event => this.navigate(event))
    this.editor.addEventListener('scroll', () => this.follow(false), { passive: true })
    this.sourceShell.addEventListener('scroll', () => this.follow(false), { passive: true, capture: true })
    this.sourceShell.addEventListener('input', () => this.follow(true), true)
    this.editor.addEventListener('outline-fold', () => {
      this.previewHeadings = null
      this.follow(true)
    }, true)
    document.addEventListener('selectionchange', () => this.follow(true), true)
    const observer = new ResizeObserver(() => {
      this.previewHeadings = null
      this.follow(true)
    })
    for (const element of [this.container, this.editor, this.sourceShell]) observer.observe(element)
  }

  setLanguage(language: Language): void {
    this.language = language
    this.render()
  }

  setContent(markdown: string, documentId: string | null = null): void {
    const previous = this.headings
    const next = extractOutline(markdown)
    const changed = documentId !== this.documentId
    if (changed || next.length !== previous.length) this.collapsed.clear()
    this.documentId = documentId
    this.headings = next
    this.previewHeadings = null
    if (changed || !this.container.firstChild || next.length !== previous.length ||
        next.some((item, i) => item.text !== previous[i].text || item.level !== previous[i].level)) {
      this.render()
    } else {
      next.forEach((heading, i) => {
        if (heading.line !== previous[i].line) this.rows[i].title = this.title(heading)
      })
    }
    this.follow(true)
  }

  private follow(selection: boolean): void {
    if (!this.headings.length || this.container.parentElement?.hidden) return
    cancelAnimationFrame(this.frame)
    this.frame = requestAnimationFrame(() => {
      if (!this.container.clientHeight || !this.headings.length) return
      const source = this.sourceShell.classList.contains('visible')
      const long = source ? this.longSource() : null
      const root = long?.scrollDOM ?? (source ? this.source : this.editor)
      // CodeMirror and preview center jumps. The textarea puts them at 32%.
      const y = root.getBoundingClientRect().top + root.clientHeight * (source && !long ? .34 : .5)
      let index = 0
      if (long) {
        const offset = selection && long.hasFocus ? long.selectionStart : null
        const line = offset === null ? long.lineAtHeight(y) : 0
        index = lastBefore(this.headings, item => offset === null ? item.line <= line : item.offset <= offset)
      } else if (source) {
        const cursor = selection && this.source === document.activeElement
        let line = 1
        if (!cursor) {
          for (const label of document.querySelectorAll('#source-line-numbers .source-gutter-rail span')) {
            if (label.getBoundingClientRect().top > y) break
            line = Number(label.textContent)
          }
        }
        const offset = this.source.selectionStart
        index = lastBefore(this.headings, item => cursor ? item.offset <= offset : item.line <= line)
      } else {
        const items = this.previewHeadings ??= Array.from(
          root.querySelectorAll<HTMLElement>('.ProseMirror > :is(h1,h2,h3,h4,h5,h6)'),
          (element, index) => ({ element, index })
        ).filter(item => !item.element.classList.contains('outline-folded-block'))
        const anchor = selection && document.getSelection()?.focusNode
        const cursor = anchor && root.contains(anchor) ? anchor : null
        const section = lastBefore(items, ({ element }) => cursor
          ? element === cursor || Boolean(element.compareDocumentPosition(cursor) & Node.DOCUMENT_POSITION_FOLLOWING)
          : element.getBoundingClientRect().top <= y)
        index = items[section]?.index ?? 0
      }
      this.highlight(index)
    })
  }

  private highlight(index: number): void {
    if (!this.rows[index]) return
    this.current = index
    while (this.rows[index].hidden) index = this.parents[index]
    if (this.active === index) return
    this.rows[this.active]?.classList.remove('active')
    this.rows[this.active]?.querySelector('.outline-jump')?.removeAttribute('aria-current')
    this.active = index
    const row = this.rows[index]
    row.classList.add('active')
    row.querySelector('.outline-jump')?.setAttribute('aria-current', 'location')
    const bounds = this.container.getBoundingClientRect()
    const rect = row.getBoundingClientRect()
    if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
      this.container.scrollTop += rect.top - bounds.top - (bounds.height - rect.height) / 2
    }
  }

  private toggle(index: number): void {
    if (!this.collapsed.delete(index)) this.collapsed.add(index)
    this.updateTree()
    this.highlight(this.current)
  }

  private updateTree(): void {
    this.rows.forEach((row, index) => {
      const parent = this.parents[index]
      row.hidden = parent >= 0 && (this.rows[parent].hidden || this.collapsed.has(parent))
      const collapsed = this.collapsed.has(index)
      row.classList.toggle('collapsed', collapsed)
      row.querySelector('.expandable')?.setAttribute('aria-expanded', String(!collapsed))
    })
  }

  private navigate(event: KeyboardEvent): void {
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-outline-index]')
    if (!row || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    const index = Number(row.dataset.outlineIndex)
    const left = event.key === 'ArrowLeft'
    if ((left || event.key === 'ArrowRight') && row.querySelector('.expandable') && this.collapsed.has(index) !== left) {
      this.toggle(index)
      return
    }
    const step = event.key === 'ArrowUp' ? -1 : 1
    let next = left ? this.parents[index] : index + step
    while (this.rows[next]?.hidden) next += step
    this.rows[next]?.querySelector<HTMLButtonElement>('.outline-jump')?.focus()
  }

  private title(heading: OutlineHeading): string {
    const text = outlineText[this.language]
    return `${heading.text || text.untitled} · ${text.line.replace('{line}', String(heading.line))}`
  }

  private render(): void {
    this.container.innerHTML = ''
    this.rows = []
    this.parents = []
    this.active = -1
    if (this.headings.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'outline-empty'
      empty.textContent = outlineText[this.language].empty
      this.container.append(empty)
      return
    }
    const stack: number[] = []
    const fragment = document.createDocumentFragment()
    const text = outlineText[this.language]
    for (const heading of this.headings) {
      while (stack.length && this.headings[stack[stack.length - 1]].level >= heading.level) stack.pop()
      this.parents.push(stack[stack.length - 1] ?? -1)
      stack.push(heading.index)
      const button = document.createElement('div')
      button.className = 'outline-item'
      button.dataset.outlineIndex = String(heading.index)
      button.style.setProperty('--outline-depth', String(heading.level - 1))
      button.style.setProperty('--outline-indent', `${Math.min(heading.level - 1, 4) * 11}px`)
      button.style.setProperty('--outline-rail-height', `${15 - Math.min(heading.level - 1, 4) * 1.6}px`)
      button.style.setProperty('--outline-copy-size', `${12 - Math.min(heading.level - 1, 3) * 0.25}px`)
      button.style.setProperty('--outline-copy-weight', String(680 - Math.min(heading.level - 1, 4) * 65))
      button.title = this.title(heading)
      const expandable = this.headings[heading.index + 1]?.level > heading.level
      const rail = document.createElement(expandable ? 'button' : 'span')
      rail.className = 'outline-rail'
      if (rail instanceof HTMLButtonElement) {
        rail.type = 'button'
        rail.classList.add('expandable')
        rail.title = text.toggle
        rail.setAttribute('aria-label', `${text.toggle} · ${heading.text || text.untitled}`)
      }
      const jump = document.createElement('button')
      jump.type = 'button'
      jump.className = 'outline-jump'
      const copy = document.createElement('span')
      copy.className = 'outline-copy'
      copy.textContent = heading.text || text.untitled
      const level = document.createElement('span')
      level.className = 'outline-level'
      level.textContent = `H${heading.level}`
      jump.append(copy, level)
      button.append(rail, jump)
      this.rows.push(button)
      fragment.append(button)
    }
    this.updateTree()
    this.container.append(fragment)
    this.follow(true)
  }
}

function lastBefore<T>(items: T[], before: (item: T) => boolean): number {
  let low = 0
  let high = items.length
  while (low < high) {
    const middle = (high + low) >>> 1
    if (before(items[middle])) low = middle + 1
    else high = middle
  }
  return Math.max(0, low - 1)
}
