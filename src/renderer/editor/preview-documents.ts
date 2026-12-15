import type { Node as ProseMirrorNode } from '@milkdown/kit/prose/model'
import type { EditorState, Transaction } from '@milkdown/kit/prose/state'
import type { EditorView } from '@milkdown/kit/prose/view'

interface PreviewDocument {
  state: EditorState
  original: { doc: ProseMirrorNode; markdown: string }
  markdown?: string
  edited?: boolean
}

// The editor DOM is shared. Undo, redo, selection and serialized text belong to
// the individual document, and loading a document is never an editing action.
export class PreviewDocuments {
  private readonly entries = new Map<string, PreviewDocument>()
  private active?: PreviewDocument

  activate(id: string, markdown: string, create: () => EditorState): EditorState {
    let entry = this.entries.get(id)
    if (!entry || entry.markdown !== markdown) {
      const state = create()
      entry = { state, original: { doc: state.doc, markdown }, markdown }
    }
    // Only evict reparsable views. Keep the undo/redo history of edited
    // documents until the document is closed or its source is replaced.
    this.entries.delete(id)
    this.entries.set(id, entry)
    if (this.entries.size > 1) {
      let remaining = 4_000_000
      let views = 8
      for (const [key, item] of [...this.entries].reverse()) {
        if (item.edited) continue
        remaining -= item.original.markdown.length
        if ((--views < 0 || remaining < 0) && key !== id) this.entries.delete(key)
      }
    }
    this.active = entry
    return entry.state
  }

  retain(ids: ReadonlySet<string>): void {
    for (const [id, entry] of this.entries) {
      if (ids.has(id)) continue
      if (this.active === entry) this.active = undefined
      this.entries.delete(id)
    }
  }

  dispatch(view: EditorView, transaction: Transaction, onChange?: () => void): void {
    // Heading IDs are assigned by Milkdown during view.updateState, including on first load.
    const metadata = transaction.getMeta('addToHistory') === false
    if (transaction.docChanged && !metadata && !view.editable) return
    const previous = view.state
    const state = previous.apply(transaction)
    const changed = previous.doc !== state.doc
    const entry = this.active
    if (entry) {
      entry.state = state
      if (changed && !metadata) {
        entry.edited = true
        entry.markdown = undefined
      }
      if (metadata && entry.original.doc === previous.doc) entry.original.doc = state.doc
    }
    view.updateState(state)
    if (changed && !metadata && entry && this.active === entry) onChange?.()
  }

  markdown(serialize: (doc: ProseMirrorNode) => string): string {
    const entry = this.active
    if (!entry) return ''
    if (entry.markdown !== undefined) return entry.markdown
    // Milkdown normalizes e.g. bullet markers. Undoing all edits should
    // return the actual source including its whitespace and punctuation.
    const { doc } = entry.state
    entry.markdown = doc.content.size === entry.original.doc.content.size && entry.original.doc.eq(doc)
      ? entry.original.markdown : serialize(doc)
    return entry.markdown
  }
}
