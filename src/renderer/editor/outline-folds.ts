import type { Node as ProseMirrorNode } from '@milkdown/kit/prose/model'
import { Plugin, PluginKey, TextSelection, type Selection, type Transaction } from '@milkdown/kit/prose/state'
import { ReplaceStep } from '@milkdown/kit/prose/transform'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import './outline.css'

interface Section { heading: number; from: number; to: number }
interface Folds { closed: Section[]; decorations: DecorationSet }
const foldKey = new PluginKey<Folds>('beiye-heading-folds')

function touches(selection: Selection, section: Section): boolean {
  return selection.from < section.to && selection.to >= section.from
}

function label(button: HTMLButtonElement): void {
  const collapsed = button.getAttribute('aria-expanded') === 'false'
  const lang = document.documentElement.lang
  button.title = lang === 'en' ? (collapsed ? 'Expand section' : 'Collapse section')
    : lang === 'zh-TW' ? (collapsed ? '展開章節' : '摺疊章節') : (collapsed ? '展开章节' : '折叠章节')
  button.setAttribute('aria-label', button.title)
}

function toggle(position: number, collapsed: boolean): Decoration {
  return Decoration.widget(position + 1, (view, getPos) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'heading-toggle'
    button.setAttribute('aria-expanded', String(!collapsed))
    label(button)
    button.addEventListener('mousedown', event => event.preventDefault())
    button.addEventListener('click', event => {
      event.preventDefault()
      event.stopPropagation()
      const start = getPos()
      if (start === undefined) return
      const focus = document.activeElement === button ? button.parentElement : null
      const tr = view.state.tr.setMeta(foldKey, start - 1).setMeta('addToHistory', false)
      view.dispatch(tr)
      focus?.querySelector<HTMLButtonElement>('.heading-toggle')?.focus({ preventScroll: true })
    })
    return button
  }, { side: -1, ignoreSelection: true, stopEvent: () => true, key: collapsed ? 'folded' : 'expanded' })
}

// Only decorate top-level blocks. The original nodes remain available for
// serialization, printing, searching and navigating to a nested heading.
function build(doc: ProseMirrorNode, collapsed: Set<number>): Folds {
  const headings: (Section & { level: number })[] = []
  const parents: typeof headings = []
  doc.forEach((node, position) => {
    if (node.type.name !== 'heading') return
    const level = Number(node.attrs.level)
    while (parents.length && parents[parents.length - 1].level >= level) parents.pop()!.to = position
    const section = { heading: position, level, from: position + node.nodeSize, to: doc.content.size }
    headings.push(section)
    parents.push(section)
  })
  const decorations: Decoration[] = []
  const closed: Section[] = []
  for (const section of headings) {
    if (section.from >= section.to) continue
    const folded = collapsed.has(section.heading)
    decorations.push(toggle(section.heading, folded))
    if (folded) closed.push(section)
  }
  if (closed.length) {
    let index = 0
    doc.forEach((node, position) => {
      while (index < closed.length && closed[index].to <= position) index++
      if (index < closed.length && closed[index].from <= position) {
        decorations.push(Decoration.node(position, position + node.nodeSize, { class: 'outline-folded-block' }))
      }
    })
  }
  return { closed, decorations: DecorationSet.create(doc, decorations) }
}

function inlineEdit(tr: Transaction): boolean {
  const step = tr.steps[0]
  if (tr.steps.length !== 1 || !(step instanceof ReplaceStep) || step.slice.openStart || step.slice.openEnd) return false
  const from = tr.before.resolve(step.from)
  return from.parent.isTextblock && from.sameParent(tr.before.resolve(step.to)) &&
    (!step.slice.size || Boolean(step.slice.content.firstChild?.isInline))
}

export const headingFolds = $prose(() => new Plugin<Folds>({
  key: foldKey,
  state: {
    init(_, state) { return build(state.doc, new Set()) },
    apply(tr, previous) {
      const toggleAt: number | undefined = tr.getMeta(foldKey)
      if (toggleAt !== undefined) {
        const collapsed = new Set(previous.closed.map(section => section.heading))
        if (!collapsed.delete(toggleAt)) collapsed.add(toggleAt)
        return build(tr.doc, collapsed)
      }
      if (!tr.docChanged && (!tr.selectionSet || !previous.closed.length)) return previous
      const closed = tr.docChanged ? previous.closed.flatMap(section => {
        const pos = tr.mapping.mapResult(section.heading)
        return pos.deleted ? [] : [{ heading: pos.pos, from: tr.mapping.map(section.from), to: tr.mapping.map(section.to) }]
      }) : previous.closed
      // Searches, direct jumps and keyboard selections can all enter a fold.
      const keep = closed.filter(section => !touches(tr.selection, section))
      if (keep.length === closed.length) {
        if (!tr.docChanged) return previous
        if (inlineEdit(tr)) return { closed, decorations: previous.decorations.map(tr.mapping, tr.doc) }
      }
      const collapsed = new Set(keep.map(section => section.heading))
      const updated = build(tr.doc, collapsed)
      // A structural edit such as splitting a heading may create a new block
      // inside the fold even when its old, mapped boundary lay beyond the cursor.
      const visible = updated.closed.filter(section => !touches(tr.selection, section))
      return visible.length < updated.closed.length ? build(tr.doc, new Set(visible.map(section => section.heading))) : updated
    }
  },
  appendTransaction(transactions, _, state) {
    if (!transactions.some(tr => tr.getMeta(foldKey) !== undefined)) return
    const folded = foldKey.getState(state)?.closed.find(section => touches(state.selection, section))
    if (!folded) return
    return state.tr.setSelection(TextSelection.create(state.doc, folded.heading + 1)).setMeta('addToHistory', false)
  },
  props: {
    decorations: state => foldKey.getState(state)?.decorations,
    handleDOMEvents: {
      keydown(view, event) {
        if (event.isComposing || !view.editable || !view.state.selection.empty) return false
        const { $from } = view.state.selection
        if ($from.depth !== 1) return false
        const forward = event.key === 'Delete' && $from.parentOffset === $from.parent.content.size
        const backward = event.key === 'Backspace' && $from.parentOffset === 0
        if (!forward && !backward) return false
        // The first delete at a folded boundary reveals what would be removed.
        const fold = foldKey.getState(view.state)?.closed.find(section => forward
          ? section.heading === $from.before() : section.to === $from.before())
        if (!fold) return false
        event.preventDefault()
        view.dispatch(view.state.tr.setMeta(foldKey, fold.heading).setMeta('addToHistory', false))
        return true
      }
    }
  },
  view(view) {
    const lang = new MutationObserver(() => view.dom.querySelectorAll<HTMLButtonElement>('.heading-toggle').forEach(label))
    lang.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
    return {
      update(current, previous) {
        if (foldKey.getState(current.state)?.closed.length !== foldKey.getState(previous)?.closed.length) {
          current.dom.dispatchEvent(new Event('outline-fold'))
        }
      },
      destroy: () => lang.disconnect()
    }
  }
}))
