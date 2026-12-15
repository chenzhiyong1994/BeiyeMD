import type { DocumentSnapshot, ElectronAPI, FolderListing, Language } from '../shared/contracts'
import type { WorkspaceElements } from './workspace-view'
import './themes/folder.css'

const copy = {
  'zh-CN': { refresh: '刷新文件夹', close: '关闭文件夹', empty: '没有子文件夹或 Markdown 文档', error: '无法读取，请刷新文件夹' },
  en: { refresh: 'Refresh folder', close: 'Close folder', empty: 'No folders or Markdown files', error: 'Cannot read. Refresh the folder.' },
  'zh-TW': { refresh: '重新整理資料夾', close: '關閉資料夾', empty: '沒有子資料夾或 Markdown 文件', error: '無法讀取，請重新整理資料夾' }
}

export class FolderBrowser {
  private language: Language = 'zh-CN'
  private readonly root = document.createElement('section')
  private readonly refresh = document.createElement('button')
  private readonly close = document.createElement('button')
  private readonly name = document.createElement('strong')
  private readonly tree = document.createElement('div')
  private path = ''
  private selected: string | null = null
  private revision = 0

  constructor(
    elements: WorkspaceElements,
    private readonly api: ElectronAPI,
    private readonly snapshot: () => DocumentSnapshot | undefined,
    private readonly notify: (message: string) => void
  ) {
    this.root.className = 'folder-list'
    this.root.hidden = true
    const header = document.createElement('header')
    this.refresh.textContent = '↻'
    this.close.textContent = '×'
    header.append(this.name, this.refresh, this.close)
    this.root.append(header, this.tree)
    elements.fileList.after(this.root)
    this.close.onclick = () => {
      this.revision++
      this.root.hidden = true
      this.path = ''
      this.tree.replaceChildren()
    }
    this.refresh.onclick = async () => {
      const revision = ++this.revision
      const listing = await this.api.readFolder(this.path)
      if (revision !== this.revision) return
      if (!listing) return this.notify(copy[this.language].error)
      const expanded = new Set(Array.from(this.tree.querySelectorAll<HTMLDetailsElement>('details[open]'), item => item.title))
      this.populate(this.tree, listing, expanded)
    }
  }

  async choose(): Promise<boolean> {
    const listing = await this.api.chooseFolder()
    if (!listing) return false
    this.revision++
    this.name.title = this.path = listing.path
    this.name.textContent = listing.name
    this.root.hidden = false
    this.populate(this.tree, listing)
    return true
  }

  setLanguage(language: Language): void {
    this.language = language
    const text = copy[language]
    this.refresh.setAttribute('aria-label', this.refresh.title = text.refresh)
    this.close.setAttribute('aria-label', this.close.title = text.close)
    this.tree.querySelectorAll('small').forEach(label => {
      label.textContent = label.dataset.error ? text.error : text.empty
    })
  }

  select(path: string | null): void {
    if (path === this.selected) return
    this.selected = path
    this.tree.querySelectorAll('button').forEach(item => item.setAttribute('aria-current', String(item.title === path)))
  }

  private populate(parent: HTMLElement, listing: FolderListing | null, expanded?: Set<string>): void {
    parent.replaceChildren()
    if (!listing?.entries.length) {
      const label = document.createElement('small')
      if (!listing) label.dataset.error = 'true'
      label.textContent = listing ? copy[this.language].empty : copy[this.language].error
      parent.append(label)
      return
    }
    const fragment = document.createDocumentFragment()
    for (const { name, path, directory } of listing.entries) {
      if (directory) {
        const row = document.createElement('details')
        const title = document.createElement('summary')
        title.textContent = name
        row.title = path
        const children = document.createElement('div')
        row.append(title, children)
        row.ontoggle = async () => {
          if (!row.open || children.hasChildNodes()) return
          const sub = await this.api.readFolder(path)
          if (row.isConnected) this.populate(children, sub, expanded)
        }
        row.open = expanded?.has(path) ?? false
        fragment.append(row)
      } else {
        const button = document.createElement('button')
        button.textContent = name
        button.title = path
        button.setAttribute('aria-current', String(path === this.selected))
        button.onclick = async () => {
          if (!await this.api.openFilePaths([path], this.snapshot())) this.notify(copy[this.language].error)
        }
        fragment.append(button)
      }
    }
    parent.append(fragment)
  }
}
