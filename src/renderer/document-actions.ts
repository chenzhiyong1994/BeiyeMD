import type { DocumentSnapshot, DocumentSummary, ElectronAPI, Language, ShareKind } from '../shared/contracts'
import type { WorkspaceElements } from './workspace-view'
import './themes/actions.css'

export const actionText = {
  'zh-CN': {
    options:'文档操作', recent:'最近使用', reopen:'重新打开关闭的文档', none:'没有最近使用的文档', back:'返回', next:'前进',
    pin:'固定', unpin:'取消固定', saved:'已导出', failed:'未能完成此操作', copied:'已复制富文本', missing:'未找到文件或标题',
    actions: ['保存','另存为…','全部保存','导出 PDF','导出 HTML','导出长图','打包文档与图片','复制富文本','打开文件夹…','双文档对照']
  },
  en: {
    options:'Document actions', recent:'Recent', reopen:'Reopen closed document', none:'No recent documents', back:'Back', next:'Forward',
    pin:'Pin', unpin:'Unpin', saved:'Exported', failed:'Could not complete this action', copied:'Rich text copied', missing:'File or heading not found',
    actions:['Save','Save as…','Save all','Export PDF','Export HTML','Export PNG','Bundle with images','Copy rich text','Open folder…','Compare documents']
  },
  'zh-TW': {
    options:'文件操作', recent:'最近使用', reopen:'重新開啟已關閉的文件', none:'沒有最近使用的文件', back:'返回', next:'前進',
    pin:'固定', unpin:'取消固定', saved:'已匯出', failed:'無法完成此操作', copied:'已複製富文字', missing:'找不到檔案或標題',
    actions:['儲存','另存為…','全部儲存','匯出 PDF','匯出 HTML','匯出長圖','打包文件與圖片','複製富文字','開啟資料夾…','雙文件對照']
  }
}
const kinds = ['save','saveAs','saveAll','pdf','html','png','bundle','rich-text','folder','split'] as const
export type DocumentAction = (typeof kinds)[number] | ShareKind
const button = (id: string) => document.getElementById(id) as HTMLButtonElement

export class DocumentActions {
  private readonly menu = document.createElement('div')
  private readonly recent = document.createElement('details')
  private language: Language = 'zh-CN'
  private dragged = ''
  private documents: readonly DocumentSummary[] = []

  constructor(
    private readonly api: ElectronAPI,
    private readonly elements: WorkspaceElements,
    private readonly snapshot: () => DocumentSnapshot | undefined,
    execute: (kind: DocumentAction) => void,
    navigate: (forward: boolean) => void,
    private readonly notify: (message: string) => void
  ) {
    elements.modeSwitch.parentElement!.insertAdjacentHTML('beforeend',
      '<button id="document-actions" type="button" class="bar-icon" aria-expanded="false" aria-haspopup="true">•••</button>')
    const toggle = button('document-actions')
    this.menu.className = 'actions-menu'
    this.menu.hidden = true
    document.body.append(this.menu)
    const hide = () => { this.menu.hidden = true; toggle.setAttribute('aria-expanded', 'false') }
    toggle.onclick = () => {
      if (!this.menu.hidden) return hide()
      this.menu.hidden = false
      toggle.setAttribute('aria-expanded', 'true')
      this.menu.querySelector('button')?.focus()
    }
    this.menu.onclick = event => {
      const key = (event.target as HTMLElement).closest('button')?.dataset.action
      if (!key) return
      hide()
      execute(key as DocumentAction)
    }
    document.addEventListener('pointerdown', event => {
      if (!(event.target as Element).closest('.actions-menu,#document-actions')) hide()
    })
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !this.menu.hidden) { hide(); toggle.focus() }
      if (event.altKey && !event.ctrlKey && !event.metaKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        event.preventDefault()
        navigate(event.key === 'ArrowRight')
      }
    })
    elements.shortcutsToggle.insertAdjacentHTML('afterend', '<button id="go-back" class="bar-icon">‹</button><button id="go-forward" class="bar-icon">›</button>')
    button('go-back').onclick = () => navigate(false)
    button('go-forward').onclick = () => navigate(true)
    this.updateHistory(false, false)
    this.recent.className = 'recent-documents'
    this.recent.innerHTML = '<summary></summary><div></div>'
    elements.documentsView.append(this.recent)
    this.recent.ontoggle = () => { if (this.recent.open) void this.loadRecent() }
    elements.fileList.addEventListener('click', event => {
      const id = (event.target as Element).closest<HTMLElement>('[data-pin]')?.dataset.pin
      const doc = this.documents.find(item => item.id === id)
      if (doc) void api.pinDocument(doc.id, !doc.pinned)
    })
    elements.fileList.addEventListener('dragstart', event => {
      this.dragged = (event.target as Element).closest('.document-row')?.querySelector<HTMLElement>('.document-main')?.dataset.documentId ?? ''
      event.dataTransfer?.setData('application/x-beiye-id', this.dragged)
    })
    elements.fileList.addEventListener('dragover', event => {
      if (!this.dragged) return
      event.preventDefault()
      elements.fileList.querySelector('.drop-before')?.classList.remove('drop-before')
      ;(event.target as Element).closest('.document-row')?.classList.add('drop-before')
    })
    elements.fileList.addEventListener('drop', event => {
      if (!this.dragged) return
      event.preventDefault()
      const before = (event.target as Element).closest('.document-row')?.querySelector<HTMLElement>('.document-main')?.dataset.documentId ?? null
      if (before !== this.dragged) void api.moveDocument(this.dragged, before)
      this.finishDrag()
    })
    elements.fileList.addEventListener('dragend', () => this.finishDrag())
  }

  private finishDrag(): void {
    this.dragged = ''
    this.elements.fileList.querySelector('.drop-before')?.classList.remove('drop-before')
    document.body.classList.remove('drag-active')
  }

  setLanguage(language: Language): void {
    this.language = language
    const text = actionText[language]
    for (const [id, label] of [['document-actions',text.options],['go-back',text.back],['go-forward',text.next]]) {
      button(id).title = label
      button(id).setAttribute('aria-label', label)
    }
    this.menu.innerHTML = kinds.map((key, i) => `<button type="button" data-action="${key}">${text.actions[i]}</button>`).join('')
    this.recent.querySelector('summary')!.textContent = text.recent
    if (this.recent.open) void this.loadRecent()
  }

  updateHistory(back: boolean, forward: boolean): void {
    button('go-back').disabled = !back
    button('go-forward').disabled = !forward
  }

  sync(documents: readonly DocumentSummary[]): void {
    this.documents = documents
    if (this.recent.open) void this.loadRecent()
  }

  private async loadRecent(): Promise<void> {
    const data = await this.api.getCommandPaletteData()
    const list = this.recent.querySelector('div')!
    const copy = actionText[this.language]
    list.replaceChildren()
    const reopen = document.createElement('button')
    reopen.textContent = copy.reopen
    reopen.onclick = async () => {
      if (!await this.api.reopenClosed(this.snapshot())) this.notify(copy.none)
    }
    list.append(reopen)
    for (const item of data?.recentDocuments ?? []) {
      const open = document.createElement('button')
      open.textContent = item.name
      open.title = item.path
      open.onclick = () => void this.api.openRecentDocument(item.path, this.snapshot())
      list.append(open)
    }
  }
}
