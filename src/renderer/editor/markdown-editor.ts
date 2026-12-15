import { Editor, defaultValueCtx, editorStateCtx, editorViewCtx, parserCtx, remarkPluginsCtx, remarkStringifyOptionsCtx, rootCtx, serializerCtx } from '@milkdown/kit/core'
import { closeHistory, redo, undo } from '@milkdown/kit/prose/history'
import { DOMSerializer, Slice, type Node as ProseMirrorNode } from '@milkdown/kit/prose/model'
import { EditorState, Plugin, TextSelection } from '@milkdown/kit/prose/state'
import { Transform } from '@milkdown/kit/prose/transform'
import { TableMap } from '@milkdown/kit/prose/tables'
import { DecorationSet, type EditorView } from '@milkdown/kit/prose/view'
import { clipboard } from '@milkdown/kit/plugin/clipboard'
import { history } from '@milkdown/kit/plugin/history'
import { commonmark } from '@milkdown/kit/preset/commonmark'
import { columnResizingPlugin, gfm } from '@milkdown/kit/preset/gfm'
import { $prose } from '@milkdown/kit/utils'
import { katexOptionsCtx, mathBlockSchema, mathInlineSchema, remarkMathPlugin } from '@milkdown/plugin-math'
import remarkBreaks from 'remark-breaks'

import type { Language } from '../../shared/contracts'
import { getActiveEditorView, searchDecorationsKey, setActiveEditorView } from './editor-access'
import { highlightMark, parseHighlightSyntax, stringifyHighlight } from './highlight-mark'
import { decodeImageLayout, encodeImageLayout, injectTableColumnWidths, stripTableColumnWidths, type ImageLayout } from './markdown-presentation'
import { formulaDialog } from './formula-dialog'
import { PreviewDocuments } from './preview-documents'
import { rawHtmlView } from './raw-html-view'
import { updateCodeLabels, writingPlugins } from './writing-plugins'
import { headingFolds } from './outline-folds'

import 'katex/dist/katex.min.css'
import '@milkdown/kit/prose/view/style/prosemirror.css'
import '@milkdown/kit/prose/tables/style/tables.css'
import './task.css'

export interface MarkdownEditorOptions {
  root: HTMLElement
  onChange?: () => void
  openExternal: (url: string) => void
}

const searchDecorations = $prose(() => new Plugin({
  key: searchDecorationsKey,
  state: {
    init: () => DecorationSet.empty,
    apply(transaction, previous) {
      const replacement = transaction.getMeta(searchDecorationsKey)
      return replacement === undefined ? previous.map(transaction.mapping, transaction.doc) : replacement
    }
  },
  props: { decorations: (state) => searchDecorationsKey.getState(state) }
}))

const mathInteraction = $prose(() => new Plugin({
  props: {
    handleClickOn(view, _position, node, nodePosition) {
      if (!view.editable) return false
      if (node.type.name !== 'math_inline' && node.type.name !== 'math_block') return false
      const block = node.type.name === 'math_block'
      formulaDialog.show(block ? String(node.attrs.value ?? '') : node.textContent, block, nodePosition)
      return true
    }
  }
}))

const taskView = $prose(() => new Plugin({
  props: {
    nodeViews: {
      list_item(node, view, getPos) {
        const spec = DOMSerializer.renderSpec(document, node.type.spec.toDOM!(node))
        if (node.attrs.checked == null) return spec
        const item = spec.dom as HTMLElement
        const checkbox = document.createElement('input')
        checkbox.type = 'checkbox'
        checkbox.className = 'task-check'
        checkbox.contentEditable = 'false'
        checkbox.disabled = !view.editable
        const content = document.createElement('div')
        content.className = 'task-text'
        item.append(checkbox, content)
        const update = (next: ProseMirrorNode) => {
          if (next.type !== node.type || next.attrs.checked == null) return false
          checkbox.checked = Boolean(next.attrs.checked)
          checkbox.setAttribute('aria-label', next.firstChild?.textContent.trim() || '☑')
          item.dataset.checked = String(checkbox.checked)
          return true
        }
        update(node)
        checkbox.addEventListener('change', () => {
          const position = getPos()
          if (position == null || !view.editable) return
          toggleTaskAt(view, position + 1)
        })
        return {
          dom: item, contentDOM: content, update,
          stopEvent: (event) => event.target === checkbox,
          ignoreMutation: (mutation) => mutation.type === 'attributes' && (mutation.target === item || mutation.target === checkbox)
        }
      }
    }
  }
}))

const imageView = $prose(() => new Plugin({
  props: {
    nodeViews: {
      image(initialNode) {
        let node = initialNode
        const element = document.createElement('img')
        element.draggable = false
        const render = (nextNode: ProseMirrorNode) => {
          const layout = decodeImageLayout(nextNode.attrs.title)
          element.src = String(nextNode.attrs.src ?? '')
          element.alt = String(nextNode.attrs.alt ?? '')
          element.style.width = layout.width ?? 'auto'
          element.dataset.beiyeWidth = layout.width ?? 'auto'
          element.dataset.beiyeAlign = layout.align
          const title = String(nextNode.attrs.title ?? '')
          if (title && !title.startsWith('beiye:') && !title.startsWith('beiye-')) element.title = title
          else element.removeAttribute('title')
        }
        element.addEventListener('load', () => element.classList.remove('image-load-error'))
        element.addEventListener('error', () => element.classList.add('image-load-error'))
        render(node)
        return {
          dom: element,
          update(nextNode) {
            if (nextNode.type !== node.type) return false
            node = nextNode
            render(node)
            return true
          }
        }
      }
    }
  }
}))

export class MarkdownEditor {
  private editor: Editor | null = null
  private readonly root: HTMLElement
  private readonly onChange?: () => void
  private readonly documents = new PreviewDocuments()
  private readonly openExternal: (url: string) => void
  private readonly disposers: Array<() => void> = []

  constructor(options: MarkdownEditorOptions) {
    this.root = options.root
    this.onChange = options.onChange
    this.openExternal = options.openExternal
  }

  async create(): Promise<void> {
    if (this.editor) return
    this.editor = await Editor.make()
      .config((context) => {
        context.set(rootCtx, this.root)
        context.set(defaultValueCtx, '')
        context.set(remarkPluginsCtx, [
          { plugin: remarkBreaks, options: {} },
          { plugin: parseHighlightSyntax, options: {} }
        ])
        context.set(katexOptionsCtx.key, { throwOnError: false })
        const stringify = context.get(remarkStringifyOptionsCtx)
        context.set(remarkStringifyOptionsCtx, {
          ...stringify,
          handlers: { ...stringify.handlers, mark: stringifyHighlight } as typeof stringify.handlers
        })
      })
      .use(commonmark)
      .use(gfm)
      .use(columnResizingPlugin)
      .use(highlightMark)
      .use(history)
      .use(clipboard)
      .use(rawHtmlView)
      .use([remarkMathPlugin, katexOptionsCtx, mathInlineSchema, mathBlockSchema].flat())
      .use(mathInteraction)
      .use(taskView)
      .use(writingPlugins)
      .use(headingFolds)
      .use(imageView)
      .use(searchDecorations)
      .create()

    const view = this.editor.action((context) => context.get(editorViewCtx))
    setActiveEditorView(view)
    view.setProps({ dispatchTransaction: (transaction) => this.documents.dispatch(view, transaction, this.onChange) })
    this.bindDomInteractions()
  }

  async destroy(): Promise<void> {
    this.disposers.splice(0).forEach((dispose) => dispose())
    this.documents.retain(new Set())
    setActiveEditorView(null)
    await this.editor?.destroy()
    this.editor = null
  }

  markdown(): string {
    const editor = this.editor
    if (!editor) return ''
    return this.documents.markdown((doc) => editor.action((context) =>
      injectTableColumnWidths(context.get(serializerCtx)(doc), readColumnWidths(doc))
    ))
  }

  activateDocument(id: string, markdown: string): void {
    this.editor?.action((context) => {
      const view = context.get(editorViewCtx)
      const state = this.documents.activate(id, markdown, () => {
        const parsed = stripTableColumnWidths(markdown)
        const doc = writeColumnWidths(context.get(parserCtx)(parsed.markdown), parsed.widths)
        return EditorState.create({ doc, plugins: view.state.plugins })
      })
      context.set(editorStateCtx, state)
      view.updateState(state)
      // Prevent edits separated by a quick trip to another document from merging.
      view.dispatch(closeHistory(view.state.tr).setMeta(searchDecorationsKey, DecorationSet.empty))
    })
  }

  retainDocuments(ids: ReadonlySet<string>): void {
    this.documents.retain(ids)
  }

  finishHistoryGroup(): void {
    const view = this.view()
    if (view) view.dispatch(closeHistory(view.state.tr))
  }

  undo(): boolean {
    const view = this.view()
    return Boolean(view?.editable && undo(view.state, view.dispatch))
  }

  redo(): boolean {
    const view = this.view()
    return Boolean(view?.editable && redo(view.state, view.dispatch))
  }

  view(): EditorView | null {
    return getActiveEditorView()
  }

  flushDOM(): void {
    const pending = this.view() as (EditorView & { domObserver: { flush(): void } }) | null
    pending?.domObserver.flush()
  }

  cursorPosition(): number {
    return this.view()?.state.selection.from ?? 0
  }

  documentSize(): number {
    return this.view()?.state.doc.content.size ?? 0
  }

  restoreCursor(position: number, focus = true): void {
    const view = this.view()
    if (!view) return
    const offset = Math.min(view.state.doc.content.size, Math.max(0, Math.round(position)))
    view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(offset))))
    if (focus) view.focus()
  }

  setLanguage(language: Language): void {
    formulaDialog.setLanguage(language)
    updateCodeLabels(this.root, language)
  }

  setReadOnly(readOnly: boolean): void {
    const view = this.view()
    if (!view || view.editable === !readOnly) return
    view.setProps({ editable: () => !readOnly })
    this.root.classList.toggle('is-read-only', readOnly)
    for (const input of this.root.querySelectorAll<HTMLInputElement>('.task-check')) input.disabled = readOnly
    for (const select of this.root.querySelectorAll<HTMLSelectElement>('.code-controls select')) select.disabled = readOnly
  }

  showMath(): void {
    if (this.view()?.editable) formulaDialog.show()
  }

  insertMarkdown(markdown: string): void {
    this.editor?.action((context) => {
      const view = context.get(editorViewCtx)
      if (!view.editable) return
      const parsed = stripTableColumnWidths(markdown)
      const doc = writeColumnWidths(context.get(parserCtx)(parsed.markdown), parsed.widths)
      const content = doc.childCount === 1 && doc.firstChild?.type.name === 'paragraph' ? doc.firstChild.content : doc.content
      view.dispatch(view.state.tr.replaceSelection(new Slice(content, 0, 0)).scrollIntoView())
    })
  }

  renderReference(markdown: string, element: HTMLElement): void {
    this.editor?.action(context => {
      const doc = context.get(parserCtx)(stripTableColumnWidths(markdown).markdown)
      const serializer = DOMSerializer.fromSchema(doc.type.schema)
      // A reference is a passive snapshot. Omit navigation and never insert raw HTML.
      const passive = new DOMSerializer({
        ...serializer.nodes,
        html: node => ['span', String(node.attrs.value ?? '')]
      }, { ...serializer.marks, link: () => ['a', 0] })
      element.replaceChildren(passive.serializeFragment(doc.content))
    })
  }

  focusHeading(index: number): void {
    const view = this.view()
    const heading = view?.dom.querySelectorAll<HTMLElement>(':scope > :is(h1,h2,h3,h4,h5,h6)')[index]
    if (!view || !heading) return
    const position = view.posAtDOM(heading, 0)
    view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(position))))
    view.focus()
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    heading.scrollIntoView({ behavior: reducedMotion ? 'instant' : 'smooth', block: 'center' })
    if (!reducedMotion) heading.animate({ backgroundColor: ['var(--accent-soft)', 'transparent'] }, { duration: 680, delay: 120 })
  }

  insertImage(source: string, alt: string, layout: Partial<ImageLayout> = {}): void {
    const view = this.view()
    const imageType = view?.state.schema.nodes.image
    if (!view?.editable || !imageType) return
    const title = encodeImageLayout({ width: layout.width ?? null, align: layout.align ?? 'center' })
    view.dispatch(view.state.tr.replaceSelectionWith(imageType.create({ src: source, alt, title })).scrollIntoView())
    view.focus()
  }

  updateImage(position: number, attributes: { src?: string; alt?: string; title?: string | null }): boolean {
    const view = this.view()
    const node = view?.state.doc.nodeAt(position)
    if (!view?.editable || node?.type.name !== 'image') return false
    view.dispatch(view.state.tr.setNodeMarkup(position, undefined, { ...node.attrs, ...attributes }))
    view.focus()
    return true
  }

  private bindDomInteractions(): void {
    this.listen('copy', (event) => applyPortableClipboardStyles(event as ClipboardEvent))
    this.listen('cut', (event) => applyPortableClipboardStyles(event as ClipboardEvent))
    this.listen('click', (event) => this.handleClick(event as MouseEvent))
    this.listen('keydown', (event) => this.handleKeydown(event as KeyboardEvent))
  }

  private listen(type: string, listener: EventListener): void {
    this.root.addEventListener(type, listener)
    this.disposers.push(() => this.root.removeEventListener(type, listener))
  }

  private handleClick(event: MouseEvent): void {
    const target = event.target instanceof HTMLElement ? event.target : null
    const link = target?.closest<HTMLAnchorElement>('a[href]')
    if (link && (event.metaKey || event.ctrlKey || !this.view()?.editable || link.getAttribute('href')?.startsWith('#'))) {
      event.preventDefault()
      this.openExternal(link.getAttribute('href') ?? '')
    }
  }

  private handleKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.isComposing || !(event.metaKey || event.ctrlKey) || event.key !== 'Enter') return
    const view = this.view()
    if (view?.editable && toggleTaskAt(view, view.state.selection.from)) event.preventDefault()
  }
}

function toggleTaskAt(view: EditorView, position: number): boolean {
  const resolved = view.state.doc.resolve(position)
  for (let depth = resolved.depth; depth > 0; depth -= 1) {
    const node = resolved.node(depth)
    if (node.type.name !== 'list_item' || node.attrs.checked == null) continue
    view.dispatch(view.state.tr.setNodeMarkup(resolved.before(depth), undefined, { ...node.attrs, checked: !node.attrs.checked }))
    return true
  }
  return false
}

function readColumnWidths(document: ProseMirrorNode): number[][] {
  const tables: number[][] = []
  document.descendants((table) => {
    if (table.type.spec.tableRole !== 'table') return true
    const widths = Array.from({ length: TableMap.get(table).width }, () => 0)
    let column = 0
    table.firstChild?.forEach((cell) => {
      const span = Number(cell.attrs.colspan) || 1
      const cellWidths = Array.isArray(cell.attrs.colwidth) ? cell.attrs.colwidth as number[] : []
      for (let offset = 0; offset < span; offset += 1) widths[column + offset] = Number(cellWidths[offset]) || 0
      column += span
    })
    tables.push(widths)
    return false
  })
  return tables
}

function writeColumnWidths(doc: ProseMirrorNode, tables: readonly number[][]): ProseMirrorNode {
  if (tables.length === 0) return doc
  let tableIndex = 0
  const transform = new Transform(doc)
  doc.descendants((table, tablePosition) => {
    if (table.type.spec.tableRole !== 'table') return true
    const widths = tables[tableIndex++] ?? []
    if (!widths.length) return false
    table.forEach((row, rowOffset) => {
      let column = 0
      row.forEach((cell, cellOffset) => {
        const span = Number(cell.attrs.colspan) || 1
        const values = widths.slice(column, column + span)
        const colwidth = values.length === span && values.every((width) => width > 0) ? values : null
        if (colwidth) transform.setNodeMarkup(tablePosition + rowOffset + cellOffset + 2, undefined, { ...cell.attrs, colwidth })
        column += span
      })
    })
    return false
  })
  return transform.doc
}

const clipboardStyles: Record<string, string> = {
  h1: 'font-size:1.8em;font-weight:700;margin:1em 0 .5em;',
  h2: 'font-size:1.4em;font-weight:650;margin:1em 0 .5em;',
  p: 'margin:.5em 0;line-height:1.75;',
  strong: 'font-weight:650;',
  a: 'color:#0969da;text-decoration:none;',
  code: 'background:#f1f3f5;padding:2px 6px;border-radius:4px;font-family:monospace;',
  pre: 'background:#f6f8fa;padding:16px;border-radius:8px;overflow:auto;',
  blockquote: 'border-left:4px solid #d0d7de;padding-left:16px;color:#57606a;',
  table: 'border-collapse:collapse;width:100%;',
  th: 'border:1px solid #d0d7de;padding:8px 12px;text-align:left;background:#f6f8fa;',
  td: 'border:1px solid #d0d7de;padding:8px 12px;text-align:left;',
  img: 'max-width:100%;height:auto;'
}

function applyPortableClipboardStyles(event: ClipboardEvent): void {
  const html = event.clipboardData?.getData('text/html')
  if (!html) return
  const document = new DOMParser().parseFromString(html, 'text/html')
  for (const [selector, style] of Object.entries(clipboardStyles)) {
    document.querySelectorAll<HTMLElement>(selector).forEach((element) => element.setAttribute('style', style))
  }
  document.querySelectorAll<HTMLElement>('pre code').forEach((element) => element.setAttribute('style', 'background:none;padding:0;font-family:monospace;'))
  event.clipboardData?.setData('text/html', document.body.innerHTML)
}
