import type { DocumentSummary, ElectronAPI, Language } from '../shared/contracts'
import type { WorkspaceElements } from './workspace-view'
import { diffLines, type LineChange } from './editor/line-diff'
import './themes/external-changes.css'

const copy = {
  'zh-CN': {
    updated: '外部更新已同步', changed: '磁盘版本有改动', missing: '原文件不可用',
    compare: '比较外部改动', applied: '更新前 → 更新后', conflict: '我的草稿 → 磁盘版本',
    added: '新增', removed: '删除', modified: '修改', previous: '上一处改动', next: '下一处改动',
    line: '第 {n} 行', jump: '定位到正文', save: '另存副本', close: '关闭比较', dismiss: '清除更新提示',
    unavailable: '暂时无法读取原文件。当前内容仍保留在窗口中，可以另存副本。',
    same: '两个版本内容相同', loading: '正在读取磁盘版本…', retry: '重新读取'
  },
  'zh-TW': {
    updated: '外部更新已同步', changed: '磁碟版本有變更', missing: '原始檔案無法使用',
    compare: '比較外部變更', applied: '更新前 → 更新後', conflict: '我的草稿 → 磁碟版本',
    added: '新增', removed: '刪除', modified: '修改', previous: '上一處變更', next: '下一處變更',
    line: '第 {n} 行', jump: '定位到內文', save: '另存副本', close: '關閉比較', dismiss: '清除更新提示',
    unavailable: '暫時無法讀取原始檔案。目前的內容仍保留在視窗中，可以另存副本。',
    same: '兩個版本內容相同', loading: '正在讀取磁碟版本…', retry: '重新讀取'
  },
  en: {
    updated: 'External changes synced', changed: 'Changed on disk', missing: 'File unavailable',
    compare: 'Compare external changes', applied: 'Before → After', conflict: 'My draft → Disk',
    added: 'Added', removed: 'Deleted', modified: 'Changed', previous: 'Previous change', next: 'Next change',
    line: 'Line {n}', jump: 'Go to this line', save: 'Save a copy', close: 'Close comparison', dismiss: 'Dismiss update',
    unavailable: 'The file is unavailable. Your text is still in this window. Save a copy to keep it.',
    same: 'The versions match', loading: 'Reading from disk…', retry: 'Read again'
  }
}

interface Update {
  before: string
  after: string
}

export class ExternalChanges {
  private readonly updates = new Map<string, Update>()
  private readonly notice = document.createElement('div')
  private readonly panel = document.createElement('section')
  private readonly status = document.createElement('button')
  private readonly dismiss = document.createElement('button')
  private readonly rows = document.createElement('div')
  private readonly title = document.createElement('strong')
  private readonly count = document.createElement('span')
  private readonly back = document.createElement('button')
  private readonly forward = document.createElement('button')
  private readonly jump = document.createElement('button')
  private readonly save = document.createElement('button')
  private readonly retry = document.createElement('button')
  private readonly close = document.createElement('button')
  private doc?: DocumentSummary
  private language: Language = 'zh-CN'
  private changes: LineChange[] = []
  private index = 0
  private lastLine = 1
  private revision = 0
  private timer?: number
  private message?: 'loading' | 'unavailable' | 'same'

  constructor(
    elements: WorkspaceElements,
    private readonly api: ElectronAPI,
    private readonly source: () => string,
    private readonly navigate: (line: number) => void,
    private readonly saveAs: () => void
  ) {
    const progress = elements.appShell.querySelector('#reading-progress')!
    this.notice.className = 'external-notice'
    this.notice.hidden = this.panel.hidden = true
    this.notice.setAttribute('aria-live', 'polite')
    this.status.id = 'external-changes'
    this.panel.id = 'external-comparison'
    this.status.setAttribute('aria-controls', this.panel.id)
    this.notice.append(this.status, this.dismiss)
    progress.before(this.notice)
    const tools = document.createElement('header')
    this.rows.className = 'comparison-rows'
    this.rows.tabIndex = 0
    this.count.setAttribute('aria-live', 'polite')
    this.dismiss.textContent = this.close.textContent = '×'
    this.back.textContent = '↑'
    this.forward.textContent = '↓'
    this.back.dataset.change = 'previous'
    this.forward.dataset.change = 'next'
    this.jump.dataset.change = 'jump'
    this.save.dataset.change = 'save-as'
    this.close.dataset.change = 'close'
    this.dismiss.dataset.change = 'dismiss'
    tools.append(this.title, this.count, this.back, this.forward, this.jump, this.retry, this.save, this.close)
    this.panel.append(tools, this.rows)
    this.notice.closest('.status-strip')!.before(this.panel)
    this.status.onclick = () => {
      if (!this.panel.hidden) return this.hide()
      this.status.setAttribute('aria-expanded', 'true')
      this.panel.hidden = false
      void this.compare()
    }
    this.dismiss.onclick = () => {
      if (this.doc) this.updates.delete(this.doc.id)
      this.sync(this.doc)
    }
    this.close.onclick = () => { this.hide(); this.status.focus() }
    this.retry.onclick = () => void this.compare()
    this.save.onclick = () => this.saveAs()
    this.back.onclick = () => this.move(-1)
    this.forward.onclick = () => this.move(1)
    this.jump.onclick = () => this.move(0)
    this.panel.onkeydown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        this.close.click()
      }
    }
    this.setLanguage(this.language)
  }

  setLanguage(language: Language): void {
    this.language = language
    const text = copy[language]
    const label = (element: HTMLElement, value: string) => {
      element.setAttribute('aria-label', value)
      element.title = value
    }
    label(this.panel, text.compare)
    label(this.close, text.close)
    label(this.dismiss, text.dismiss)
    label(this.back, text.previous)
    label(this.forward, text.next)
    label(this.jump, text.jump)
    this.save.textContent = text.save
    this.retry.textContent = text.retry
    this.status.title = text.compare
    this.renderNotice()
    if (!this.panel.hidden) this.render()
  }

  changed(id: string, previousContent: string, content: string): void {
    // Keep the original comparison point across a burst of saves, but don't
    // include the user's own intervening save in an external update.
    const last = this.updates.get(id)
    const before = last?.after === previousContent ? last.before : previousContent
    if (before === content) this.updates.delete(id)
    else this.updates.set(id, { before, after: content })
    if (id === this.doc?.id) this.sync(this.doc)
  }

  sync(doc: DocumentSummary | undefined): void {
    const switched = doc?.id !== this.doc?.id
    if (doc?.externalChange && (switched || !this.doc?.externalChange)) this.updates.delete(doc.id)
    this.doc = doc
    this.renderNotice()
    if (switched || this.notice.hidden) this.hide()
    if (!this.panel.hidden) {
      this.revision++
      window.clearTimeout(this.timer)
      this.timer = window.setTimeout(() => void this.compare(), 120)
    }
  }

  retain(ids: ReadonlySet<string>): void {
    for (const id of this.updates.keys()) if (!ids.has(id)) this.updates.delete(id)
    if (this.doc && !ids.has(this.doc.id)) this.sync(undefined)
  }

  private renderNotice(): void {
    const doc = this.doc
    this.notice.hidden = !doc || (!doc.externalChange && !this.updates.has(doc.id))
    if (this.notice.hidden) return
    const state = doc?.externalChange
    this.dismiss.hidden = Boolean(state)
    this.notice.classList.toggle('external-conflict', Boolean(state))
    const label = copy[this.language][state ?? 'updated']
    if (this.status.textContent !== label) this.status.textContent = label
    this.status.setAttribute('aria-expanded', String(!this.panel.hidden))
  }

  private hide(): void {
    this.revision++
    window.clearTimeout(this.timer)
    this.status.setAttribute('aria-expanded', 'false')
    this.panel.hidden = true
    this.changes = []
    this.index = 0
    this.rows.replaceChildren()
  }

  private async compare(): Promise<void> {
    const doc = this.doc
    if (!doc || this.panel.hidden) return
    const revision = ++this.revision
    const update = this.updates.get(doc.id)
    if (doc.externalChange) {
      if (!this.changes.length) {
        this.message = 'loading'
        this.render()
      }
      const disk = await this.api.readDiskVersion(doc.id).catch(() => null)
      if (revision !== this.revision) return
      const draft = this.source()
      this.lastLine = draft.split('\n').length
      this.changes = disk === null ? [] : diffLines(draft, disk)
      this.message = disk === null ? 'unavailable' : 'same'
    } else if (update) {
      this.lastLine = update.after.split('\n').length
      this.changes = diffLines(update.before, update.after)
      this.message = 'same'
    } else return this.hide()
    this.index = Math.max(0, Math.min(this.index, this.changes.length - 1))
    this.render()
  }

  private line(change: LineChange): number {
    return Math.min(this.lastLine, this.doc?.externalChange ? change.beforeLine : change.afterLine)
  }

  private move(delta: number): void {
    const count = this.changes.length
    if (!count) return
    this.index = (this.index + count + delta) % count
    this.render()
    this.navigate(this.line(this.changes[this.index]))
  }

  private render(): void {
    const text = copy[this.language]
    const conflict = Boolean(this.doc?.externalChange)
    const change = this.changes[this.index]
    this.title.textContent = conflict ? text.conflict : text.applied
    this.save.hidden = !conflict
    this.retry.hidden = !conflict || this.message !== 'unavailable'
    this.back.hidden = this.forward.hidden = this.changes.length < 2
    this.jump.hidden = !change
    this.count.textContent = change ? `${text[change.kind]} · ${this.index + 1} / ${this.changes.length}` : ''
    this.rows.replaceChildren()
    this.rows.scrollTop = 0
    if (!change) {
      this.rows.textContent = text[this.message ?? 'same']
      return
    }
    this.jump.textContent = text.line.replace('{n}', String(this.line(change)))
    const append = (sign: string, start: number, lines: string[]) => {
      if (!lines.length) return
      const row = document.createElement('div')
      row.className = sign === '+' ? 'line-added' : 'line-removed'
      const number = document.createElement('span')
      const end = lines.length > 1 ? '–' + (start + lines.length - 1) : ''
      number.textContent = sign + ' ' + start + end
      const content = document.createElement('pre')
      content.textContent = lines.join('\n') + (lines.at(-1) === '' ? '\u200b' : '')
      row.append(number, content)
      this.rows.append(row)
    }
    append('−', change.beforeLine, change.before)
    append('+', change.afterLine, change.after)
  }
}
