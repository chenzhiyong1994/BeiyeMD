interface Change {
  start: number
  removed: string
  inserted: string
  time: number
}

interface History {
  text: string
  done: Change[]
  undone: Change[]
}

export class SourceHistory {
  private readonly histories = new Map<string, History>()
  private active?: History
  private applying = false
  private composing = false

  constructor(private readonly source: HTMLTextAreaElement) {
    source.addEventListener('compositionstart', () => { this.composing = true })
    source.addEventListener('compositionend', () => {
      this.composing = false
      this.record()
    })
    source.addEventListener('input', event => this.record((event as InputEvent).inputType === 'insertReplacementText'))
    source.addEventListener('beforeinput', (event) => {
      if (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo') return
      event.preventDefault()
      this.travel(event.inputType === 'historyRedo')
    })
    source.addEventListener('keydown', (event) => {
      if (!(event.metaKey || event.ctrlKey) || event.isComposing || event.altKey) return
      const key = event.key.toLowerCase()
      if (key !== 'z' && key !== 'y') return
      event.preventDefault()
      this.travel(event.shiftKey || key === 'y')
    })
  }

  activate(id: string): void {
    this.composing = false
    const text = this.source.value
    let history = this.histories.get(id)
    if (!history || history.text !== text) {
      history = { text, done: [], undone: [] }
      this.histories.set(id, history)
    }
    this.active = history
    const last = history.done.at(-1)
    if (last) last.time = 0
  }

  retain(ids: ReadonlySet<string>): void {
    for (const id of this.histories.keys()) if (!ids.has(id)) this.histories.delete(id)
  }

  private record(separate = false): void {
    const history = this.active
    if (!history || this.composing || this.applying || this.source.readOnly) return
    const previous = history.text
    const text = this.source.value
    if (text === previous) return
    // Use a native string comparison for normal insertions, including long lines.
    const end = this.source.selectionEnd
    const delta = text.length - previous.length
    let start = Math.max(0, end - Math.max(0, delta))
    if (text.slice(0, start) !== previous.slice(0, start) || text.slice(end) !== previous.slice(end - delta)) {
      start = 0
      while (start < previous.length && previous[start] === text[start]) start++
    }
    let tail = text.length - end
    if (tail > Math.min(text.length, previous.length) - start || text.slice(end) !== previous.slice(end - delta)) {
      tail = 0
      while (tail < Math.min(text.length, previous.length) - start && text.at(-1 - tail) === previous.at(-1 - tail)) tail++
    }
    const removed = previous.slice(start, previous.length - tail)
    const inserted = text.slice(start, text.length - tail)
    const last = history.done.at(-1)
    const time = separate ? 0 : Date.now()
    if (!separate && last && !last.removed && !removed && inserted.length === 1 &&
        inserted !== '\n' && time - last.time < 500 && last.start + last.inserted.length === start) {
      last.inserted += inserted
      last.time = time
    } else history.done.push({ start, removed, inserted, time })
    history.undone = []
    history.text = text
    // Bound both large paste / replace operations and long typing sessions.
    let units = 0
    for (let i = history.done.length - 1; i >= 0; i--) {
      units += history.done[i].inserted.length + history.done[i].removed.length
      if ((units > 4_000_000 || history.done.length - i > 150) && i !== history.done.length - 1) {
        history.done.splice(0, i + 1)
        break
      }
    }
  }

  travel(redo: boolean): void {
    const history = this.active
    if (!history || this.source.readOnly || this.composing) return
    const step = (redo ? history.undone : history.done).pop()
    if (!step) return
    const drop = redo ? step.removed : step.inserted
    const put = redo ? step.inserted : step.removed
    this.applying = true
    try {
      this.source.setRangeText(put, step.start, step.start + drop.length, 'end')
      history.text = this.source.value
      step.time = 0
      ;(redo ? history.done : history.undone).push(step)
      this.source.dispatchEvent(new Event('input', { bubbles: true }))
    } finally {
      this.applying = false
    }
  }
}
