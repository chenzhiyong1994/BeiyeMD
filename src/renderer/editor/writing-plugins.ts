import type { Node as ProseMirrorNode } from '@milkdown/kit/prose/model'
import { Plugin, PluginKey } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import type { Language } from '../../shared/contracts'
import { codeTokens, languages } from './code-tokens'

const labels = {
  'zh-CN': { plain: '纯文本', language: '代码语言', copy: '复制代码', copied: '已复制', failed: '复制失败' },
  'zh-TW': { plain: '純文字', language: '程式語言', copy: '複製程式碼', copied: '已複製', failed: '複製失敗' },
  en: { plain: 'Plain text', language: 'Code language', copy: 'Copy code', copied: 'Copied', failed: 'Copy failed' }
}

function localize(bar: HTMLElement, language: Language): void {
  const text = labels[language]
  const select = bar.querySelector('select')!
  select.setAttribute('aria-label', text.language)
  select.options[0].textContent = text.plain
  bar.querySelector('button')!.textContent = text.copy
}

export function updateCodeLabels(root: HTMLElement, language: Language): void {
  for (const bar of root.querySelectorAll<HTMLElement>('.code-controls')) localize(bar, language)
}

const syntaxKey = new PluginKey<DecorationSet>('beiye-syntax')

function visitCode(doc: ProseMirrorNode, from: number, to: number, visit: (node: ProseMirrorNode, pos: number) => void): void {
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === 'code_block') visit(node, pos)
    return !node.isTextblock
  })
}

function tokens(doc: ProseMirrorNode, from = 0, to = doc.content.size): Decoration[] {
  const result: Decoration[] = []
  visitCode(doc, from, to, (node, pos) => {
    for (const token of codeTokens(node.textContent, String(node.attrs.language ?? ''))) {
      result.push(Decoration.inline(pos + 1 + token.start, pos + 1 + token.end, { class: 'syntax-' + token.type }))
    }
  })
  return result
}

export const writingPlugins = $prose(() => new Plugin({
  key: syntaxKey,
  state: {
    init(_, state) { return DecorationSet.create(state.doc, tokens(state.doc)) },
    apply(transaction, previous) {
      if (!transaction.docChanged) return previous
      const { doc, before, mapping } = transaction
      if (mapping.maps.length !== 1) return DecorationSet.create(doc, tokens(doc))
      // Repaint only the code block(s) touched by a normal keystroke.
      const removed = new Set<Decoration>()
      const added = new Set<number>()
      const next: Decoration[] = []
      mapping.maps[0].forEach((oldFrom, oldTo, newFrom, newTo) => {
        visitCode(before, oldFrom, oldTo, (node, pos) => {
          for (const decoration of previous.find(pos, pos + node.nodeSize)) removed.add(decoration)
        })
        visitCode(doc, newFrom, newTo, (node, pos) => {
          if (added.has(pos)) return
          added.add(pos)
          next.push(...tokens(doc, pos, pos + node.nodeSize))
        })
      })
      return previous.remove([...removed]).map(mapping, doc).add(doc, next)
    }
  },
  props: {
    decorations: (state) => syntaxKey.getState(state),
    nodeViews: {
      code_block(initial, view, getPos) {
        const dom = document.createElement('div')
        dom.className = 'code-block'
        const controls = document.createElement('div')
        controls.className = 'code-controls'
        controls.contentEditable = 'false'
        const language = document.createElement('select')
        language.disabled = !view.editable
        language.add(new Option('', ''))
        for (const [value, label] of Object.entries(languages)) language.add(new Option(label, value))
        const copy = document.createElement('button')
        copy.type = 'button'
        copy.setAttribute('aria-live', 'polite')
        controls.append(language, copy)
        const currentLanguage = () => (document.documentElement.lang || 'zh-CN') as Language
        localize(controls, currentLanguage())
        const pre = document.createElement('pre')
        const contentDOM = document.createElement('code')
        pre.append(contentDOM)
        dom.append(controls, pre)
        let node = initial
        const update = (next: ProseMirrorNode) => {
          if (next.type !== initial.type) return false
          node = next
          const value = String(next.attrs.language ?? '')
          if (pre.dataset.language !== value) {
            pre.dataset.language = value
            if (value && !Array.from(language.options).some((item) => item.value === value)) {
              language.add(new Option(value, value))
            }
            language.value = value
          }
          return true
        }
        update(node)
        language.addEventListener('change', () => {
          const pos = getPos()
          if (pos == null || !view.editable) return
          view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, language: language.value }))
          view.focus()
        })
        let copiedTimer: number | undefined
        copy.addEventListener('click', async () => {
          const text = labels[currentLanguage()]
          try {
            await navigator.clipboard.writeText(node.textContent)
            copy.textContent = text.copied
          } catch {
            copy.textContent = text.failed
          }
          window.clearTimeout(copiedTimer)
          copiedTimer = window.setTimeout(() => localize(controls, currentLanguage()), 1500)
        })
        return {
          dom, contentDOM, update,
          destroy: () => window.clearTimeout(copiedTimer),
          stopEvent: (event) => controls.contains(event.target as Node),
          ignoreMutation: (mutation) => controls.contains(mutation.target) ||
            (mutation.type === 'attributes' && mutation.target === pre)
        }
      }
    }
  }
}))
