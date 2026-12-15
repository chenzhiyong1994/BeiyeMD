import './gutter.css'

// Each offscreen block is ONE text node. Its native wrapping gives us an exact
// height for jumping anywhere, without creating or measuring every line.
const blockSize = 64

interface LineBlock {
  rows: string[]
  element: HTMLDivElement
  first: number
  top: number
  offsets?: number[]
}

export class SourceGutter {
  private readonly observer: ResizeObserver
  private readonly rail = document.createElement('div')
  private readonly labels: HTMLSpanElement[] = []
  private blocks: LineBlock[] = []
  private frame = 0
  private metrics = ''
  private padding = 0
  private viewport = 0
  private ratio = 1

  constructor(
    private readonly source: HTMLTextAreaElement,
    private readonly numbers: HTMLElement,
    private readonly mirror: HTMLElement,
    private readonly highlights: HTMLElement
  ) {
    this.rail.className = 'source-gutter-rail'
    this.numbers.replaceChildren(this.rail)
    this.observer = new ResizeObserver(() => this.update())
    this.observer.observe(source)
    document.fonts.addEventListener('loadingdone', this.invalidateFonts)
  }

  update(): void {
    // Apply metrics before the controller restores the cursor/scroll position.
    // Keep a gap between thresholds so editing at the boundary never flaps.
    const shell = this.source.parentElement
    const length = this.source.value.length
    if (length >= 100_000 || length < 80_000) shell?.classList.toggle('long-source', length >= 100_000)
    if (this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.layout()
    })
  }

  syncScroll(): void {
    const top = this.source.scrollTop
    this.numbers.scrollTop = top
    this.highlights.style.transform = `translateY(${-top}px)`
    if (this.frame || !this.blocks.length || !this.viewport) return

    const from = (top - this.padding - 80) / this.ratio
    const to = (top + this.viewport - this.padding + 80) / this.ratio
    let start = 0
    let end = this.blocks.length
    while (end - start > 1) {
      const middle = (start + end) >>> 1
      if (this.blocks[middle].top <= from) start = middle
      else end = middle
    }
    let count = 0
    for (let i = start; i < this.blocks.length && this.blocks[i].top <= to; i++) {
      const block = this.blocks[i]
      const offsets = block.offsets ??= this.measure(block)
      for (let j = 0; j < offsets.length; j++) {
        const y = block.top + offsets[j]
        if (y < from || y > to) continue
        let label = this.labels[count++]
        if (!label) {
          label = document.createElement('span')
          this.rail.append(label)
          this.labels.push(label)
        }
        const number = String(block.first + j + 1)
        if (label.textContent !== number) label.textContent = number
        label.style.top = `${this.padding + y * this.ratio}px`
      }
    }
    while (this.labels.length > count) this.labels.pop()?.remove()
  }

  reveal(line: number, offset = this.source.clientHeight * .32): void {
    if (this.frame || !this.blocks.length) {
      cancelAnimationFrame(this.frame)
      this.frame = 0
      this.layout()
    }
    const block = this.blocks.find(item => item.first <= line && item.first + item.rows.length > line)
    if (!block) return
    const offsets = block.offsets ??= this.measure(block)
    this.source.scrollTop = this.padding + (block.top + offsets[line - block.first]) * this.ratio - offset
    this.syncScroll()
  }

  destroy(): void {
    this.observer.disconnect()
    document.fonts.removeEventListener('loadingdone', this.invalidateFonts)
    cancelAnimationFrame(this.frame)
    this.mirror.replaceChildren()
    this.rail.remove()
    this.blocks = []
    this.labels.length = 0
  }

  private readonly invalidateFonts = (): void => {
    this.metrics = ''
    this.update()
  }

  private layout(): void {
    const { source, mirror } = this
    this.viewport = source.clientHeight
    if (!this.viewport || !source.clientWidth) return
    const style = getComputedStyle(source)
    const width = source.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    const height = source.scrollHeight
    this.padding = parseFloat(style.paddingTop)
    const bottom = parseFloat(style.paddingBottom)
    const font = {
      fontFamily: style.fontFamily, fontSize: style.fontSize, fontWeight: style.fontWeight,
      lineHeight: style.lineHeight, letterSpacing: style.letterSpacing, tabSize: style.tabSize,
      wordBreak: style.wordBreak, overflowWrap: style.overflowWrap, whiteSpace: style.whiteSpace
    }
    const metrics = JSON.stringify([width, font])
    if (metrics !== this.metrics) {
      this.metrics = metrics
      Object.assign(mirror.style, font, { width: `${width}px` })
      this.rail.style.lineHeight = style.lineHeight
      for (const block of this.blocks) block.offsets = undefined
    }
    this.highlights.style.width = `${source.clientWidth}px`
    this.rail.style.height = `${height}px`
    this.reconcile(source.value.split('\n'))
    const bounds = mirror.getBoundingClientRect()
    // The textarea scroll range is rounded to CSS pixels. Anchor both ends
    // even with fractional line heights or a non-integer display scale.
    this.ratio = height > this.viewport && bounds.height ? (height - this.padding - bottom) / bounds.height : 1
    let first = 0
    for (const block of this.blocks) {
      block.first = first
      first += block.rows.length
      block.top = block.element.getBoundingClientRect().top - bounds.top
    }
    this.syncScroll()
  }

  private reconcile(rows: string[]): void {
    // Compare whole blocks at both ends. Inserting a newline must not invalidate
    // every cached wrap below it.
    const blocks = this.blocks
    let left = 0
    let right = blocks.length
    let from = 0
    let to = rows.length
    while (left < right && blocks[left].rows.every((row, i) => rows[from + i] === row)) {
      from += blocks[left++].rows.length
    }
    while (right > left) {
      const tail = blocks[right - 1].rows
      if (to - tail.length < from || !tail.every((row, i) => rows[to - tail.length + i] === row)) break
      to -= tail.length
      right--
    }
    if (from === to && left === right) return
    if (left && blocks[left - 1].rows.length < blockSize / 2) from -= blocks[--left].rows.length
    if (right < blocks.length && blocks[right].rows.length < blockSize / 2) to += blocks[right++].rows.length
    for (let i = left; i < right; i++) blocks[i].element.remove()
    const fragment = document.createDocumentFragment()
    const added: LineBlock[] = []
    for (let i = from; i < to; i += blockSize) {
      const lines = rows.slice(i, Math.min(to, i + blockSize))
      const element = document.createElement('div')
      element.textContent = lines.join('\n') + (lines.at(-1) === '' ? '\u200b' : '')
      fragment.append(element)
      added.push({ element, rows: lines, first: i, top: 0 })
    }
    this.mirror.insertBefore(fragment, blocks[right]?.element ?? null)
    this.blocks = blocks.slice(0, left).concat(added, blocks.slice(right))
  }

  private measure(block: LineBlock): number[] {
    const probe = document.createElement('div')
    probe.className = 'source-gutter-probe'
    const rows = block.rows.map((text) => {
      const row = document.createElement('div')
      row.textContent = text || '\u200b'
      probe.append(row)
      return row
    })
    this.mirror.append(probe)
    const top = probe.getBoundingClientRect().top
    const offsets = rows.map((row) => row.getBoundingClientRect().top - top)
    probe.remove()
    return offsets
  }
}
