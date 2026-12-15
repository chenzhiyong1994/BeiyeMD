import { toggleMark } from '@milkdown/kit/prose/commands'
import { Fragment, Slice } from '@milkdown/kit/prose/model'
import { TextSelection } from '@milkdown/kit/prose/state'
import { isInTable } from '@milkdown/kit/prose/tables'
import type { EditorView } from '@milkdown/kit/prose/view'
import type { ImageAssetResult, Language } from '../../shared/contracts'
import type { MarkdownEditor } from './markdown-editor'
import { resolveMarkdownImagePaths } from './markdown-paths'
import { writingCopy } from './writing-copy'
import './writing-tools.css'

interface WritingOptions {
  root: HTMLElement
  editor: MarkdownEditor
  language: Language
  chooseImage: () => Promise<ImageAssetResult | null>
  notify: (message: string) => void
  documentPath?: () => string | null
}

const formatActions = [
  ['strong', 'B', 'B'], ['emphasis', 'I', 'I'], ['strike_through', 'S', 'Alt+X'],
  ['highlight', 'A', 'Shift+H'], ['inlineCode', '</>', 'E'], ['link', '↗', 'K'], ['clear', 'T×', '\\']
] as const
const blockActions = [
  ['heading', 'H1'], ['heading', 'H2'], ['heading', 'H3'], ['heading', 'H4'], ['heading', 'H5'], ['heading', 'H6'],
  ['bullet', '• ≡'], ['ordered', '1.'], ['task', '☑'], ['quote', '❝'], ['divider', '━'], ['table', '▦'],
  ['image', '▧'], ['code', '</>'], ['formula', '∑']
] as const

type Format = typeof formatActions[number][0]
type Block = typeof blockActions[number][0]
const modifier = () => window.electronAPI.platform === 'darwin' ? '⌘' : 'Ctrl+'

function button(label: string, hint = label): HTMLButtonElement {
  const item = document.createElement('button')
  item.type = 'button'
  item.textContent = label
  item.title = hint
  item.setAttribute('aria-label', hint)
  return item
}

function emptyParagraph(view: EditorView): boolean {
  const { empty, $from } = view.state.selection
  return empty && $from.depth === 1 && $from.parent.type.name === 'paragraph' && !$from.parent.content.size
}

function insertBlock(view: EditorView, key: Block, level: number): void {
  const { schema: { nodes }, tr, selection: { $from } } = view.state
  const paragraph = nodes.paragraph.create()
  const start = $from.before()
  const end = $from.after()
  switch (key) {
    case 'heading': tr.setBlockType(start, end, nodes.heading, { level }); break
    case 'code': tr.setBlockType(start, end, nodes.code_block); break
    case 'divider': tr.insert(start, nodes.hr.create()); break
    case 'quote': tr.replaceWith(start, end, nodes.blockquote.create(null, paragraph)); break
    case 'task':
    case 'bullet':
    case 'ordered': {
      const list = key === 'ordered' ? nodes.ordered_list : nodes.bullet_list
      const item = nodes.list_item.create({ checked: key === 'task' ? false : null, listType: key === 'ordered' ? 'ordered' : 'bullet' }, paragraph)
      tr.replaceWith(start, end, list.create(null, item))
      break
    }
    case 'table': {
      const rows = Array.from({ length: 3 }, (_, i) => {
        const cell = i === 0 ? nodes.table_header : nodes.table_cell
        const row = i === 0 ? nodes.table_header_row : nodes.table_row
        return row.create(null, Array.from({ length: 3 }, () => cell.create(null, paragraph)))
      })
      tr.replaceWith(start, end, nodes.table.create(null, rows))
      break
    }
    default: return
  }
  tr.setSelection(TextSelection.near(tr.doc.resolve(start + 1)))
  view.dispatch(tr.scrollIntoView())
}

function pastePlain(view: EditorView, value: string): void {
  const { schema, tr, selection } = view.state
  if (selection.$from.parent.type.spec.code || !value.includes('\n')) {
    view.dispatch(tr.insertText(value).scrollIntoView())
    return
  }
  const paragraphs = value.split('\n').map((line) => schema.nodes.paragraph.create(null, line ? schema.text(line) : undefined))
  view.dispatch(tr.replaceSelection(Slice.maxOpen(Fragment.fromArray(paragraphs))).scrollIntoView())
}

export class WritingTools {
  private readonly format = document.createElement('div')
  private readonly menu = document.createElement('div')
  private readonly linkDialog = document.createElement('dialog')
  private language: Language
  private menuIndex = 0
  private generation = 0
  private frame = 0
  private menuMode: 'insert' | 'paste' = 'insert'

  constructor(private readonly options: WritingOptions) {
    this.language = options.language
    this.format.className = 'writing-bar'
    this.menu.className = 'writing-menu'
    this.linkDialog.className = 'writing-dialog'
    this.format.setAttribute('role', 'toolbar')
    this.menu.setAttribute('role', 'menu')
    document.body.append(this.format, this.menu, this.linkDialog)
    this.setLanguage(options.language)
    this.linkDialog.addEventListener('close', () => this.schedule())
    for (const surface of [this.format, this.menu]) {
      surface.addEventListener('mousedown', (event) => event.preventDefault())
    }
    const { root } = options
    document.addEventListener('selectionchange', () => this.schedule())
    document.addEventListener('pointerdown', (event) => {
      const target = event.target as Node
      if (this.format.contains(target) || this.menu.contains(target)) return
      this.menu.hidden = true
      this.format.hidden = true
    }, true)
    document.addEventListener('focusin', (event) => {
      const target = event.target as Node
      if (root.contains(target) || this.format.contains(target) || this.menu.contains(target)) return
      this.menu.hidden = true
      this.format.hidden = true
    })
    root.addEventListener('keydown', (event) => this.onKey(event), true)
    root.addEventListener('contextmenu', (event) => this.openPaste(event))
    root.addEventListener('scroll', () => { this.menu.hidden = true; this.schedule() }, { passive: true })
    new ResizeObserver(() => { this.menu.hidden = true; this.schedule() }).observe(root)
    this.format.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        this.format.hidden = true
        this.options.editor.view()?.focus()
      }
    })
  }

  setLanguage(language: Language): void {
    this.language = language
    this.hide()
    const text = writingCopy(language)
    this.format.setAttribute('aria-label', text.format)
    this.format.replaceChildren(...formatActions.map(([action, icon, key]) => {
      const item = button(icon, text[action] + '  ' + modifier() + key)
      item.dataset.format = action
      item.addEventListener('click', () => this.formatSelection(action))
      return item
    }))
  }

  hide(): void {
    this.generation++
    window.cancelAnimationFrame(this.frame)
    this.frame = 0
    this.format.hidden = true
    this.menu.hidden = true
    this.linkDialog.close()
  }

  private schedule(): void {
    if (this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      const view = this.options.editor.view()
      if (!view?.editable || !view.hasFocus() || !this.menu.hidden || view.composing ||
          !(view.state.selection instanceof TextSelection) || view.state.selection.empty ||
          view.state.selection.$from.parent.type.spec.code || isInTable(view.state)) {
        this.format.hidden = true
        return
      }
      const { from, to } = view.state.selection
      const point = view.coordsAtPos(view.state.selection.head)
      const bounds = this.options.root.getBoundingClientRect()
      if (point.bottom < bounds.top || point.top > bounds.bottom) {
        this.format.hidden = true
        return
      }
      for (const item of this.format.querySelectorAll<HTMLButtonElement>('button')) {
        const mark = view.state.schema.marks[item.dataset.format!]
        if (mark) item.setAttribute('aria-pressed', String(view.state.doc.rangeHasMark(from, to, mark)))
      }
      this.place(this.format, point.left, point.top, point.bottom)
    })
  }

  private place(el: HTMLElement, x: number, top: number, bottom: number): void {
    const rect = this.options.root.getBoundingClientRect()
    el.style.maxWidth = Math.max(120, rect.width - 16) + 'px'
    el.style.maxHeight = Math.max(100, rect.height - 16) + 'px'
    el.hidden = false
    const margin = 8
    const left = el === this.format ? x - el.offsetWidth / 2 : x
    const above = top - el.offsetHeight - margin
    const below = bottom + margin
    const y = (el === this.format || below + el.offsetHeight > rect.bottom) && above > rect.top ? above : below
    el.style.left = Math.max(rect.left + margin, Math.min(rect.right - el.offsetWidth - margin, left)) + 'px'
    el.style.top = Math.max(rect.top + margin, Math.min(rect.bottom - el.offsetHeight - margin, y)) + 'px'
  }

  private formatSelection(action: Format): void {
    const view = this.options.editor.view()
    if (!view?.editable) return
    if (action === 'link') {
      this.openLink(view)
      return
    }
    const { state } = view
    if (action === 'clear') {
      const { from, to, empty } = state.selection
      view.dispatch(empty ? state.tr.setStoredMarks([]) : state.tr.removeMark(from, to))
    } else {
      const mark = state.schema.marks[action]
      if (mark) toggleMark(mark)(state, view.dispatch)
    }
    view.focus()
    this.schedule()
  }

  private openLink(view: EditorView): void {
    this.format.hidden = true
    const { state } = view
    const { selection, schema: { marks: { link } } } = state
    const text = writingCopy(this.language)
    let { from, to } = selection
    const mark = link.isInSet(selection.$from.nodeAfter?.marks ?? []) ?? link.isInSet(selection.$from.marks())
    if (selection.empty && mark) {
      const { parent, parentOffset } = selection.$from
      const start = selection.$from.start()
      parent.forEach((node, offset) => {
        if (mark.isInSet(node.marks) && offset <= parentOffset && offset + node.nodeSize >= parentOffset) {
          from = start + offset
          to = from + node.nodeSize
        }
      })
    }
    const form = document.createElement('form')
    const label = document.createElement('label')
    label.textContent = text.address
    const field = document.createElement('input')
    field.placeholder = 'https://…'
    field.value = mark?.attrs.href ?? ''
    label.append(field)
    const actions = document.createElement('div')
    const cancel = button(text.cancel)
    const apply = button(text.confirm)
    apply.type = 'submit'
    const commit = (href: string) => {
      if (!view.editable || view.state.doc !== state.doc) { this.hide(); return }
      const tr = view.state.tr
      if (from === to && href) {
        tr.insertText(href, from, to)
        to = from + href.length
      }
      tr.removeMark(from, to, link)
      if (href) tr.addMark(from, to, link.create({ href }))
      this.linkDialog.close()
      view.dispatch(tr.scrollIntoView())
      view.focus()
    }
    if (mark || (!selection.empty && state.doc.rangeHasMark(from, to, link))) {
      const unlink = button(text.unlink)
      unlink.addEventListener('click', () => commit(''))
      actions.append(unlink)
    }
    cancel.addEventListener('click', () => this.linkDialog.close())
    actions.append(cancel, apply)
    form.append(label, actions)
    field.addEventListener('input', () => field.setCustomValidity(''))
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      const value = field.value.trim()
      if (!value || (/^[a-z][a-z0-9+.-]*:/iu.test(value) && !/^https?:\/\//iu.test(value))) {
        field.setCustomValidity(text.invalid)
        field.reportValidity()
        return
      }
      commit(value)
    })
    this.linkDialog.replaceChildren(form)
    this.linkDialog.setAttribute('aria-label', text.link)
    this.linkDialog.showModal()
    field.select()
  }

  private onKey(event: KeyboardEvent): void {
    const view = this.options.editor.view()
    if (!view?.editable || event.defaultPrevented || event.isComposing || view.composing ||
        (event.target as HTMLElement).closest('button, input, select, textarea')) return
    const mod = (event.metaKey || event.ctrlKey) && !event.getModifierState('AltGraph')
    const key = event.key.toLowerCase()
    if (!this.menu.hidden) {
      const items = this.menu.querySelectorAll('button')
      if (['arrowup', 'arrowdown', 'home', 'end', 'tab', 'escape', 'enter'].includes(key)) {
        event.preventDefault()
        event.stopPropagation()
        if (key === 'escape') this.menu.hidden = true
        else if (key === 'enter') items[this.menuIndex]?.click()
        else {
          const offset = key === 'arrowup' || (key === 'tab' && event.shiftKey) ? -1 : 1
          this.selectItem(key === 'home' ? 0 : key === 'end' ? items.length - 1 :
            (this.menuIndex + items.length + offset) % items.length)
        }
        return
      }
      this.menu.hidden = true
      if (this.menuMode === 'insert' && !mod && key.length === 1) view.dispatch(view.state.tr.insertText('/'))
    }
    if (!mod && !event.altKey && key === '/' && emptyParagraph(view)) {
      event.preventDefault()
      event.stopPropagation()
      this.openInsert(view)
      return
    }
    if (!mod || view.state.selection.$from.parent.type.spec.code) return
    const action = formatActions.find(([, , shortcut]) =>
      shortcut.toLowerCase() === (event.altKey ? 'alt+' : '') + (event.shiftKey ? 'shift+' : '') + key
    )?.[0]
    if (action) {
      event.preventDefault()
      event.stopPropagation()
      this.formatSelection(action)
    } else if (key === 'v' && event.shiftKey !== event.altKey) {
      event.preventDefault()
      event.stopPropagation()
      void this.paste(event.altKey)
    }
  }

  private openInsert(view: EditorView): void {
    const text = writingCopy(this.language)
    this.menuMode = 'insert'
    this.menu.setAttribute('aria-label', text.insert)
    this.menu.replaceChildren(...blockActions.map(([action, icon]) => {
      const heading = action === 'heading'
      const label = text[action] + (heading ? ' ' + icon[1] : '')
      const item = button(label, label)
      item.setAttribute('role', 'menuitem')
      item.dataset.insert = heading ? icon : action
      const symbol = document.createElement('span')
      symbol.textContent = icon
      symbol.setAttribute('aria-hidden', 'true')
      item.prepend(symbol)
      item.addEventListener('click', () => {
        this.menu.hidden = true
        if (!view.editable || !emptyParagraph(view)) return
        view.focus()
        if (action === 'formula') this.options.editor.showMath()
        else if (action === 'image') void this.chooseImage()
        else insertBlock(view, action, Number(icon[1]))
      })
      return item
    }))
    const hint = document.createElement('footer')
    hint.textContent = text.menuHint
    this.menu.append(hint)
    const point = view.coordsAtPos(view.state.selection.head)
    this.openMenu(point.left, point.top, point.bottom)
  }

  private openPaste(event: MouseEvent): void {
    const view = this.options.editor.view()
    if (!view?.editable || (event.target as HTMLElement).closest('table,img,button,select,input') || view.state.selection.$from.parent.type.spec.code) return
    event.preventDefault()
    view.focus()
    const text = writingCopy(this.language)
    this.menuMode = 'paste'
    this.menu.setAttribute('aria-label', text.markdown)
    this.menu.replaceChildren(...([false, true] as const).map((markdown) => {
      const item = button(markdown ? text.markdown : text.plain)
      const key = document.createElement('kbd')
      key.textContent = modifier() + (markdown ? 'Alt+V' : 'Shift+V')
      item.append(key)
      item.setAttribute('role', 'menuitem')
      item.addEventListener('click', () => { this.menu.hidden = true; void this.paste(markdown) })
      return item
    }))
    this.openMenu(event.clientX, event.clientY, event.clientY)
  }

  private openMenu(x: number, top: number, bottom: number): void {
    this.format.hidden = true
    this.menu.dataset.mode = this.menuMode
    this.place(this.menu, x, top, bottom)
    this.menu.querySelectorAll('button').forEach((item, index) => {
      item.addEventListener('pointermove', () => this.selectItem(index, false))
    })
    this.selectItem(0)
  }

  private selectItem(index: number, scroll = true): void {
    this.menuIndex = index
    this.menu.querySelectorAll('button').forEach((item, i) => {
      item.classList.toggle('active', i === index)
      if (scroll && i === index) item.scrollIntoView({ block: 'nearest' })
    })
  }

  private guard(view: EditorView): () => boolean {
    const { doc, selection } = view.state
    const generation = this.generation
    return () => {
      const valid = generation === this.generation && view.editable && view.state.doc === doc && selection.eq(view.state.selection)
      if (!valid) this.options.notify(writingCopy(this.language).otherDocument)
      return valid
    }
  }

  private async chooseImage(): Promise<void> {
    const view = this.options.editor.view()
    if (!view?.editable) return
    const valid = this.guard(view)
    try {
      const image = await this.options.chooseImage()
      if (image && valid()) {
        this.options.editor.insertImage(image.fileUrl, image.name, { width: image.width ? image.width + 'px' : null })
      }
    } catch {
      this.options.notify(writingCopy(this.language).imageFailed)
    }
  }

  private async paste(markdown: boolean): Promise<void> {
    const view = this.options.editor.view()
    if (!view?.editable) return
    const valid = this.guard(view)
    try {
      const value = (await navigator.clipboard.readText()).replace(/\r\n?/gu, '\n')
      if (!value || !valid()) return
      if (markdown) this.options.editor.insertMarkdown(resolveMarkdownImagePaths(value, this.options.documentPath?.()))
      else pastePlain(view, value)
      view.focus()
    } catch {
      this.options.notify(writingCopy(this.language).pasteFailed)
    }
  }
}
