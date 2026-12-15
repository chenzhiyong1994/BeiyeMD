import type { SourceGutter } from './source-gutter'

// Prefer what the reader can actually see. Fall back to the controller's
// proportional position when a paragraph disappeared or is ambiguous.
function uniqueIndex<T>(items: T[], value: T): number {
  const index = items.indexOf(value)
  return index < 0 || items.indexOf(value, index + 1) >= 0 ? -1 : index
}

export function beforeSourceRefresh(source: HTMLTextAreaElement, gutter: SourceGutter): () => void {
  const top = source.getBoundingClientRect().top
  const lines = source.value.split('\n')
  const y = top + source.clientHeight * .32
  const labels = [...document.querySelectorAll<HTMLElement>('.source-gutter-rail span')]
  const anchor = labels.map(label => ({ i: Number(label.textContent) - 1, top: label.getBoundingClientRect().top }))
    .sort((a, b) => Math.abs(a.top - y) - Math.abs(b.top - y))
    .find(({ i }) => lines[i]?.trim() && uniqueIndex(lines, lines[i]) >= 0)
  const scrolled = source.scrollTop > 1
  const cursor = source.selectionStart
  const start = source.value.lastIndexOf('\n', cursor - 1) + 1
  const line = lines[source.value.slice(0, start).split('\n').length - 1]
  return () => {
    const next = source.value.split('\n')
    if (line && uniqueIndex(lines, line) >= 0) {
      const index = uniqueIndex(next, line)
      if (index >= 0) {
        const position = next.slice(0, index).reduce((sum, item) => sum + item.length + 1, 0) + cursor - start
        source.setSelectionRange(position, position)
      }
    }
    if (!anchor || !scrolled) return
    const index = uniqueIndex(next, lines[anchor.i])
    if (index >= 0) gutter.reveal(index, anchor.top - top)
  }
}

export function beforePreviewRefresh(editor: HTMLElement): () => void {
  const blocks = () => [...editor.querySelectorAll<HTMLElement>('.ProseMirror > *')]
  const viewport = editor.getBoundingClientRect()
  const x = viewport.left + viewport.width / 2
  const anchors = new Map<string, number>()
  if (editor.scrollTop > 1) {
    for (const y of [.32, .15, .54, .75, .9]) {
      const block = document.elementsFromPoint(x, viewport.top + viewport.height * y)
        .map(element => element.closest('#editor .ProseMirror > *')).find(Boolean)
      if (block?.textContent) anchors.set(block.textContent, block.getBoundingClientRect().top)
    }
  }
  const before = blocks().map(block => block.textContent)
  const existing = new Set(before)
  return () => {
    const nodes = blocks()
    const after = nodes.map(node => node.textContent)
    for (const [key, top] of anchors) {
      const index = uniqueIndex(after, key)
      if (index < 0 || uniqueIndex(before, key) < 0) continue
      editor.scrollTop += nodes[index].getBoundingClientRect().top - top
      break
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let count = 0
    for (const [index, text] of after.entries()) {
      if (!text || existing.has(text)) continue
      const rect = nodes[index].getBoundingClientRect()
      if (rect.top >= viewport.bottom) break
      if (rect.bottom <= viewport.top || !rect.height) continue
      nodes[index].animate({ backgroundColor: ['var(--accent-soft)', 'transparent'] }, 800)
      if (++count >= 10) break
    }
  }
}
