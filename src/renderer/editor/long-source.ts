import { defaultKeymap, history, historyKeymap, redo, redoDepth, undo, undoDepth } from '@codemirror/commands'
import { Compartment, EditorSelection, EditorState, StateEffect, StateField, type Text } from '@codemirror/state'
import { Decoration, EditorView, keymap, lineNumbers, type DecorationSet } from '@codemirror/view'
import './long-source.css'

const matches = StateEffect.define<DecorationSet>()
const highlights = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    for (const effect of transaction.effects) if (effect.is(matches)) return effect.value
    return transaction.docChanged ? Decoration.none : value
  },
  provide: field => EditorView.decorations.from(field)
})

let visible: LongSource | null = null
export function getLongSource(): LongSource | null { return visible }

// One viewport per renderer. Edited documents retain their immutable history,
// never an offscreen DOM. Native textareas remain available for short notes.
export class LongSource {
  private readonly histories = new Map<string, EditorState>()
  private readonly access = new Compartment()
  private view?: EditorView
  private id = ''
  private locked = false
  private cached?: { doc: Text; text: string }
  constructor(private readonly shell: HTMLElement, private readonly onChange: () => void) {}

  activate(id: string, markdown: string, readOnly: boolean): boolean {
    this.hide()
    const previous = this.histories.get(id)
    if (!previous && markdown.length < 30_000) return false
    const text = markdown.replace(/\r\n?/gu, '\n')
    const reuse = previous?.doc.toString() === text
    this.histories.delete(id)
    this.id = id
    this.locked = readOnly
    const state = reuse ? previous.update({ effects: [
      this.access.reconfigure(this.permissions()), matches.of(Decoration.none)
    ] }).state : EditorState.create({
      doc: text,
      extensions: [
        lineNumbers(), EditorView.lineWrapping, history(), highlights,
        this.access.of(this.permissions()), EditorState.tabSize.of(2),
        keymap.of([...historyKeymap, ...defaultKeymap]),
        EditorView.contentAttributes.of({ spellcheck: 'false', 'aria-label': 'Markdown' }),
        EditorView.updateListener.of(update => {
          if (update.docChanged) this.onChange()
        })
      ]
    })
    this.cached = { doc: state.doc, text }
    this.shell.classList.add('virtual-source')
    this.view = new EditorView({ state, parent: this.shell })
    this.view.dom.id = 'long-source'
    visible = this
    return true
  }

  hide(): void {
    if (!this.view) return
    const { state } = this.view
    if (this.id && (undoDepth(state) || redoDepth(state))) this.histories.set(this.id, state)
    this.view.destroy()
    this.view = undefined
    this.cached = undefined
    this.shell.classList.remove('virtual-source')
    visible = null
  }

  retain(ids: ReadonlySet<string>): void {
    for (const id of this.histories.keys()) if (!ids.has(id)) this.histories.delete(id)
    if (!ids.has(this.id)) this.id = ''
  }

  private permissions() {
    return [EditorState.readOnly.of(this.locked), EditorView.editable.of(!this.locked)]
  }
  get readOnly(): boolean { return this.locked }
  set readOnly(value: boolean) {
    if (this.locked === value) return
    this.locked = value
    this.view?.dispatch({ effects: this.access.reconfigure(this.permissions()) })
  }

  get value(): string {
    const doc = this.view!.state.doc
    if (this.cached?.doc !== doc) this.cached = { doc, text: doc.toString() }
    return this.cached.text
  }
  get selectionStart(): number { return this.view!.state.selection.main.from }
  get selectionEnd(): number { return this.view!.state.selection.main.to }
  get hasFocus(): boolean { return !!this.view?.hasFocus }
  get scrollDOM(): HTMLElement { return this.view!.scrollDOM }
  get length(): number { return this.view!.state.doc.length }
  flushDOM(): void {
    // The pinned editor exposes this hook internally. Use it only at a
    // synchronous read boundary before its mutation observer has run.
    const pending = this.view as (EditorView & { observer: { forceFlush(): void } }) | undefined
    pending?.observer.forceFlush()
  }
  focus(_options?: FocusOptions): void { this.view?.focus() }
  travel(again: boolean): void {
    if (this.view && !this.locked && !this.view.composing) (again ? redo : undo)(this.view)
  }
  setSelectionRange(from: number, to: number): void {
    this.view?.dispatch({ selection: { anchor: from, head: to } })
  }
  reveal(from: number, to: number): void {
    this.view?.dispatch({
      selection: { anchor: from, head: to },
      effects: EditorView.scrollIntoView(EditorSelection.range(from, to), { y: 'center' })
    })
  }
  replace(from: number, to: number, text: string): void {
    if (!this.view || this.locked) return
    const insert = this.view.state.toText(text)
    this.view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + insert.length },
      scrollIntoView: true, userEvent: 'input.replace'
    })
  }
  highlight(ranges: readonly {from:number; to:number}[], activeIndex: number): void {
    const decorations = ranges.flatMap(({from, to}, i) => from === to ? [] : [
      Decoration.mark({ class: i === activeIndex ? 'source-search-match-current' : 'source-search-match' }).range(from, to)
    ])
    this.view?.dispatch({ effects: matches.of(Decoration.set(decorations, true)) })
  }
  lineAtHeight(clientY: number): number {
    const view = this.view!
    const block = view.lineBlockAtHeight(clientY - view.documentTop)
    return view.state.doc.lineAt(block.from).number
  }

  // Measured heights are populated after the virtual viewport is mounted.
  restore(cursorOffset: number, ratio: number, focus: boolean): void {
    const view = this.view!
    this.setSelectionRange(cursorOffset, cursorOffset)
    if (focus) this.focus()
    const move = () => {
      const scroller = view.scrollDOM
      scroller.scrollTop = ratio * Math.max(0, scroller.scrollHeight - scroller.clientHeight)
    }
    move()
    const original = view.state
    view.requestMeasure({ read: () => view.state === original, write: same => {
      if (same && view === this.view) move()
    } })
  }

  beforeRefresh(): () => void {
    const view = this.view!
    const rect = view.scrollDOM.getBoundingClientRect()
    const line = view.state.doc.line(this.lineAtHeight(rect.top + rect.height / 3))
    const top = view.lineBlockAt(line.from).top + view.documentTop - rect.top
    const cursor = this.selectionStart
    const at = view.state.doc.lineAt(cursor)
    const text = this.value
    const hasScrolled = view.scrollDOM.scrollTop > 1
    return () => {
      if (!this.view) return
      const find = (value: string) => {
        if (!value || text.indexOf(value) !== text.lastIndexOf(value)) return -1
        const offset = this.value.indexOf(value)
        return this.value.lastIndexOf(value) === offset ? offset : -1
      }
      const start = find(at.text)
      const pos = find(line.text)
      const anchor = start < 0 ? this.selectionStart : start + cursor - at.from
      this.view.dispatch({ selection: { anchor },
        effects: hasScrolled && pos >= 0 ? EditorView.scrollIntoView(pos, { y: 'start', yMargin: Math.max(0, top) }) : [] })
    }
  }
}
