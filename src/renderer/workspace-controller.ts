import type {
  DocumentPayload,
  DocumentSnapshot,
  DocumentsPayload,
  DocumentSummary,
  ElectronAPI,
  ImageAssetInput,
  Language
} from '../shared/contracts'
import { markdownContentsEqual } from '../shared/markdown-content'
import { CommandPalette } from './editor/command-palette'
import { FindReplacePanel } from './editor/find-replace-panel'
import { ImageToolbar } from './editor/image-toolbar'
import { makeMarkdownImagePathsPortable, resolveMarkdownImagePaths } from './editor/markdown-paths'
import { MarkdownEditor } from './editor/markdown-editor'
import { encodeImageLayout } from './editor/markdown-presentation'
import type { QualityIssue } from './editor/markdown-quality'
import { extractOutline, OutlinePanel, type OutlineHeading } from './editor/outline-panel'
import { QualityPanel } from './editor/quality-panel'
import { SourceGutter } from './editor/source-gutter'
import { SourceHistory } from './editor/source-history'
import { LongSource, getLongSource } from './editor/long-source'
import { beforePreviewRefresh, beforeSourceRefresh } from './editor/refresh-anchor'
import { TableToolbar } from './editor/table-toolbar'
import {
  captureRelativeViewAnchor,
  restoreRelativeViewAnchor,
  type RelativeViewAnchor
} from './editor/view-anchor'
import { applyTheme, loadSavedTheme } from './themes/theme-manager'
import { copyFor } from './workspace-copy'
import { DocumentMarkdownBuffer, isCompactSidebarWidth, normalizeSidebarWidth } from './workspace-model'
import { WritingTools } from './editor/writing-tools'
import { DocumentActions, actionText, type DocumentAction } from './document-actions'
import { FolderBrowser } from './document-folder'
import { ExternalChanges } from './external-changes'
import { ReferencePane } from './reference-pane'
import { ReadingControls } from './reading-controls'
import { WorkspaceView, type EditorMode, type SidebarView } from './workspace-view'

type Visit = { id: string; anchor: RelativeViewAnchor }

const SIDEBAR_WIDTH_KEY = 'beiyemd-sidebar-width'
const SIDEBAR_HIDDEN_KEY = 'beiyemd-file-panel-hidden'

export class WorkspaceController {
  private readonly api: ElectronAPI
  private readonly view: WorkspaceView
  private readonly actions: DocumentActions
  private readonly folder: FolderBrowser
  private readonly reference: ReferencePane
  private readonly external: ExternalChanges
  private readonly past: Visit[] = []
  private readonly future: Visit[] = []
  private navigation?: { visit: Visit; previous: Visit; forward: boolean }
  private pendingLink?: { id: string; anchor: string }
  private writing?: WritingTools
  private readonly reading: ReadingControls
  private readonly sourceHistory: SourceHistory
  private readonly longSource: LongSource
  private language: Language = 'zh-CN'
  private mode: EditorMode = 'preview'
  private sidebarView: SidebarView = 'documents'
  private documents: DocumentSummary[] = []
  private activeId: string | null = null
  private dirty = false
  private readonly cleanMarkdown = new Map<string, string>()
  private readonly documentAnchors = new Map<string, RelativeViewAnchor>()
  private readonly markdownBuffer = new DocumentMarkdownBuffer()
  private previewChanged = false
  private pendingDomInput = false
  private editTimer?: number
  private checkpointTimer?: number
  private ready = false
  private pendingDocument: DocumentPayload | null = null
  private sidebarHidden = localStorage.getItem(SIDEBAR_HIDDEN_KEY) === '1'
  private sidebarWidth = Number.parseFloat(localStorage.getItem(SIDEBAR_WIDTH_KEY) ?? '') || 286
  private resizePointer: number | null = null
  private resizingWithMouse = false
  private dragDepth = 0
  private readonly gutter: SourceGutter
  private editor: MarkdownEditor | null = null
  private search: FindReplacePanel | null = null
  private palette: CommandPalette | null = null
  private outline: OutlinePanel | null = null
  private quality: QualityPanel | null = null
  private tableTools: TableToolbar | null = null
  private imageTools: ImageToolbar | null = null

  constructor(root: HTMLElement, api: ElectronAPI) {
    this.api = api
    this.view = new WorkspaceView(root, api.platform)
    const { source, sourceLineNumbers, sourceMirror, sourceSearchHighlights } = this.view.elements
    this.sourceHistory = new SourceHistory(source)
    this.longSource = new LongSource(this.view.elements.sourceShell, () => this.onSourceChange())
    this.actions = new DocumentActions(api, this.view.elements, () => this.snapshot(),
      kind => void this.performAction(kind), forward => void this.travel(forward), text => this.view.showToast(text))
    this.reading = new ReadingControls(this.view.elements, () => this.search?.show(), () => {
      if (this.editTimer !== undefined) this.flushEdit()
      this.writing?.hide()
      this.tableTools?.hide()
      this.imageTools?.hide()
      this.search?.hide()
      this.updateHeader()
    })
    this.gutter = new SourceGutter(source, sourceLineNumbers, sourceMirror, sourceSearchHighlights)
    this.folder = new FolderBrowser(this.view.elements, api, () => this.snapshot(), text => this.view.showToast(text))
    this.reference = new ReferencePane(this.view.elements.editor, api, () => this.snapshot(),
      (content, mount) => this.editor?.renderReference(content, mount))
    this.external = new ExternalChanges(this.view.elements, api, () => this.currentMarkdown(),
      line => this.goToIssue({ line, column: 1 }), () => void this.saveAs())
  }

  async start(): Promise<void> {
    this.subscribeToHost()
    this.language = await this.api.getLanguage()
    this.view.setLanguage(this.language)
    this.reading.setLanguage(this.language)
    this.actions.setLanguage(this.language)
    this.folder.setLanguage(this.language)
    this.reference.setLanguage(this.language)
    this.external.setLanguage(this.language)
    this.applySidebarWidth(this.sidebarWidth)
    this.view.setSidebarVisible(!this.sidebarHidden)
    this.view.setSidebarView(this.sidebarView)
    applyTheme(loadSavedTheme())

    this.search = new FindReplacePanel(this.language, {
      editor: this.view.elements.source,
      highlights: this.view.elements.sourceSearchHighlights
    })
    this.outline = new OutlinePanel(this.view.elements.outlineList, this.language, (heading) => { this.recordVisit(); this.goToHeading(heading) }, getLongSource)
    this.quality = new QualityPanel(
      this.view.elements.qualityCheck,
      this.language,
      () => this.activeId,
      () => this.currentMarkdown(),
      (documentId, sources) => this.api.checkLocalAssets(documentId, sources),
      (issue) => this.goToIssue(issue)
    )
    this.palette = new CommandPalette(
      this.language,
      async () => {
        if (this.editTimer !== undefined) this.flushEdit()
        return this.api.getCommandPaletteData()
      },
      () => this.snapshot(),
      (documentId, snapshot) => this.api.activateDocument(documentId, snapshot),
      (path, snapshot) => this.api.openRecentDocument(path, snapshot),
      (query: string, occurrence = 0) => this.search?.show(query, false, occurrence)
    )
    this.editor = new MarkdownEditor({
      root: this.view.elements.editor,
      openExternal: (url) => void this.followLink(url),
      onChange: () => this.onPreviewChange()
    })
    await this.editor.create()
    this.tableTools = new TableToolbar(this.view.elements.editor, this.language)
    this.imageTools = new ImageToolbar(
      this.view.elements.editor,
      this.language,
      () => this.activeId ? this.api.chooseImageAsset(this.activeId, this.snapshot()) : Promise.resolve(null),
      (source) => this.activeId ? this.api.revealImageAsset(this.activeId, source) : Promise.resolve(false)
    )
    this.writing = new WritingTools({
      root: this.view.elements.editor, editor: this.editor, language: this.language,
      chooseImage: () => this.activeId ? this.api.chooseImageAsset(this.activeId, this.snapshot()) : Promise.resolve(null),
      notify: message => this.view.showToast(message), documentPath: () => this.activeDocument()?.path ?? null
    })
    this.ready = true
    this.bindInterface()
    this.updatePlaceholder()

    if (this.pendingDocument) {
      const pending = this.pendingDocument
      this.pendingDocument = null
      this.openDocument(pending)
    }
    const [initial, active] = await Promise.all([this.api.getDocuments(), this.api.getActiveDocument()])
    if (initial) this.updateDocuments(initial)
    if (active) this.openDocument(active)
  }

  private subscribeToHost(): void {
    this.api.onHistory((redo) => {
      const target = document.activeElement
      if (target === this.view.elements.source) this.sourceHistory.travel(redo)
      else if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
        document.execCommand(redo ? 'redo' : 'undo')
      } else if (!this.isReadOnly() && this.mode === 'markdown') (getLongSource() ?? this.sourceHistory).travel(redo)
      else if (!this.isReadOnly()) redo ? this.editor?.redo() : this.editor?.undo()
    })
    this.api.onFlushDraft(() => this.snapshot())
    this.api.onDocumentOpened((payload) => this.openDocument(payload))
    this.api.onDocumentsChanged((payload) => this.updateDocuments(payload))
    this.api.onDocumentChanged(({ id, content, previousContent }) => {
      this.external.changed(id, previousContent, content)
      this.reference.changed(id)
      this.cleanMarkdown.set(id, content)
      if (id !== this.activeId) return
      const current = this.currentMarkdown()
      // A keystroke may race the file watcher's read. Do not replace an intervening edit.
      if (this.dirty && current !== previousContent) {
        void this.api.updateDocumentDraft({ id, content: current, dirty: true })
        return
      }
      const anchor = this.captureModeAnchor()
      const { editor, source } = this.view.elements
      const restore = this.mode === 'preview' ? beforePreviewRefresh(editor)
        : getLongSource()?.beforeRefresh() ?? beforeSourceRefresh(source, this.gutter)
      this.clearEditTimers()
      this.markdownBuffer.load(id, content)
      this.dirty = false
      this.applyMarkdown(content)
      this.restoreModeAnchor(this.mode, anchor, false)
      restore()
      this.search?.refresh()
    })
    this.api.onDocumentSaved(({ id, content }) => {
      this.reference.changed(id)
      this.cleanMarkdown.set(id, content)
      if (id !== this.activeId) return
      if (this.mode === 'preview') this.editor?.finishHistoryGroup()
      else if (!getLongSource()) this.sourceHistory.activate(id)
      const latest = this.currentMarkdown()
      const changed = !markdownContentsEqual(latest, content)
      this.setDirty(changed)
      if (changed) void this.api.updateDocumentDraft({ id, content: latest, dirty: true })
      this.updateHeader(latest)
    })
    this.api.onSetLanguage((language) => this.setLanguage(language))
    this.api.onSetTheme((theme) => applyTheme(theme))
    this.api.onSearch(() => this.search?.show())
    this.api.onQuickOpen(() => void this.palette?.show())
    this.api.onMathModal(() => { if (!this.isReadOnly()) this.editor?.showMath() })
    this.api.onToggleFilePanel(() => this.toggleSidebar())
    this.api.onMenuCloseDocument(() => {
      if (this.activeId) void this.closeDocument(this.activeId)
    })
    this.api.onMenuSave(() => void this.save())
    this.api.onMenuSaveAs(() => void this.saveAs())
    this.api.onMenuExportPDF(() => void this.exportPdf())
  }

  private bindInterface(): void {
    const element = this.view.elements
    element.appShell.addEventListener('input', event => {
      if (!(event.target as Element).closest('.ProseMirror, .cm-content')) return
      this.pendingDomInput = true
      queueMicrotask(() => { this.pendingDomInput = false })
    }, true)
    element.previewMode.addEventListener('click', () => this.setMode('preview'))
    element.markdownMode.addEventListener('click', () => this.setMode('markdown'))
    element.source.addEventListener('input', () => this.onSourceChange())
    element.source.addEventListener('scroll', () => this.gutter.syncScroll(), { passive: true })

    element.documentsTab.addEventListener('click', () => this.setSidebarView('documents'))
    element.outlineTab.addEventListener('click', () => this.setSidebarView('outline'))
    new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width
      if (width) this.view.setCompact(isCompactSidebarWidth(width))
    }).observe(element.sidebar)

    element.newDocument.addEventListener('click', () => void this.api.newDocument(this.snapshot()))
    element.openDocument.addEventListener('click', () => void this.api.openDocuments(this.snapshot()))
    element.edgeToggle.addEventListener('click', () => this.toggleSidebar())
    element.filter.addEventListener('input', () => this.renderDocuments())
    element.filter.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return
      element.filter.value = ''
      this.renderDocuments()
      element.filter.blur()
    })
    element.clearFilter.addEventListener('click', () => {
      element.filter.value = ''
      this.renderDocuments()
      element.filter.focus()
    })
    element.fileList.addEventListener('click', (event) => void this.handleDocumentListClick(event))
    element.fileList.addEventListener('auxclick', (event) => {
      if (event.button !== 1) return
      const id = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-document-id]')?.dataset.documentId
      if (id) {
        event.preventDefault()
        void this.closeDocument(id)
      }
    })

    element.documentName.addEventListener('click', () => this.beginRename())
    element.documentNameInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault()
        void this.commitRename()
      } else if (event.key === 'Escape') {
        event.preventDefault()
        this.cancelRename()
      }
    })
    element.documentNameInput.addEventListener('blur', () => this.cancelRename())

    element.shortcutsToggle.addEventListener('click', () => this.view.setShortcutsOpen(element.shortcutsPanel.hidden))
    element.shortcutsClose.addEventListener('click', () => this.view.setShortcutsOpen(false))
    element.shortcutsPanel.addEventListener('click', (event) => this.runShortcut(event))
    document.addEventListener('pointerdown', (event) => {
      const target = event.target as HTMLElement
      if (!element.shortcutsPanel.hidden && !target.closest('#shortcuts-panel, #shortcuts-toggle')) this.view.setShortcutsOpen(false)
    })
    document.addEventListener('keydown', (event) => {
      if (event.isComposing || event.defaultPrevented) return
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'h' && !this.isReadOnly()) {
        event.preventDefault()
        this.search?.show(undefined, true)
        return
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLocaleLowerCase() === 'p') {
        event.preventDefault()
        void this.palette?.show()
      }
    })

    element.resizeHandle.addEventListener('pointerdown', (event) => this.beginPointerResize(event))
    element.resizeHandle.addEventListener('mousedown', (event) => this.beginMouseResize(event))
    element.resizeHandle.addEventListener('keydown', (event) => this.resizeWithKeyboard(event))
    window.addEventListener('pointermove', (event) => this.resizeWithPointer(event))
    window.addEventListener('pointerup', (event) => this.endPointerResize(event))
    window.addEventListener('pointercancel', (event) => this.endPointerResize(event))
    window.addEventListener('mousemove', (event) => this.resizeWithMouse(event))
    window.addEventListener('mouseup', () => this.endMouseResize())
    window.addEventListener('resize', () => this.applySidebarWidth(this.sidebarWidth))

    document.addEventListener('paste', (event) => this.handlePaste(event), true)
    document.addEventListener('dragenter', (event) => this.handleDragEnter(event))
    document.addEventListener('dragover', (event) => event.preventDefault())
    document.addEventListener('dragleave', () => this.handleDragLeave())
    document.addEventListener('drop', (event) => this.handleDrop(event), true)
  }

  private activeDocument(): DocumentSummary | undefined {
    return this.documents.find((document) => document.id === this.activeId)
  }

  // Native input may be followed by a save or switch in the very same task,
  // before the editor has converted the DOM mutation into a transaction.
  private flushPendingInput(): void {
    if (!this.pendingDomInput) return
    this.pendingDomInput = false
    if (this.mode === 'preview') this.editor?.flushDOM()
    else getLongSource()?.flushDOM()
  }

  private currentMarkdown(): string {
    this.flushPendingInput()
    if (this.mode === 'markdown') return getLongSource()?.value ?? this.view.elements.source.value
    if (this.previewChanged && this.activeId && this.editor) {
      const markdown = makeMarkdownImagePathsPortable(this.editor.markdown(), this.activeDocument()?.path)
      this.markdownBuffer.updateFromPreview(this.activeId, markdown)
      this.previewChanged = false
    }
    return this.markdownBuffer.forSourceMode(this.activeId, '')
  }

  private isReadOnly(): boolean {
    return this.reading.locked || Boolean(this.activeDocument()?.readOnly)
  }

  private snapshot(): DocumentSnapshot | undefined {
    if (!this.activeId || !this.ready) return undefined
    this.api.rememberPosition(this.activeId, this.captureModeAnchor())
    const content = this.currentMarkdown()
    return { id: this.activeId, content, dirty: !markdownContentsEqual(content, this.cleanMarkdown.get(this.activeId) ?? '') }
  }

  private replaceEditorMarkdown(markdown: string): void {
    this.previewChanged = false
    if (this.activeId) this.editor?.activateDocument(this.activeId, markdown)
  }

  private updateDocuments(payload: DocumentsPayload): void {
    this.documents = payload.documents
    this.actions.sync(this.documents)
    const documentIds = new Set(payload.documents.map((document) => document.id))
    for (const id of this.cleanMarkdown.keys()) {
      if (!documentIds.has(id)) this.cleanMarkdown.delete(id)
    }
    for (const id of this.documentAnchors.keys()) {
      if (!documentIds.has(id)) this.documentAnchors.delete(id)
    }
    this.markdownBuffer.retain(documentIds)
    this.editor?.retainDocuments(documentIds)
    this.sourceHistory.retain(documentIds)
    this.longSource.retain(documentIds)
    this.external.retain(documentIds)
    this.syncReaders()
    // The list arrives before the content. Keep activeId tied to the displayed
    // document until openDocument can capture its position and replace it.
    if (this.editTimer === undefined) this.dirty = this.activeDocument()?.dirty ?? this.dirty
    this.renderDocuments()
    this.updateHeader()
  }

  private syncReaders(): void {
    const active = this.activeDocument()
    this.folder.select(active?.path ?? null)
    this.reference.sync(this.documents, this.activeId)
    this.external.sync(active)
  }

  private openDocument(payload: DocumentPayload): void {
    if (!this.ready) {
      this.pendingDocument = payload
      return
    }
    this.writing?.hide()
    if (this.activeId && this.activeDocument()) {
      this.documentAnchors.set(this.activeId, this.captureModeAnchor())
      if (payload.id !== this.activeId && !this.navigation) this.recordVisit()
    }
    const anchor = this.documentAnchors.get(payload.id) ?? payload.position ?? { cursorRatio: 0, scrollRatio: 0 }
    this.clearEditTimers()
    this.previewChanged = false
    this.activeId = payload.id
    this.dirty = payload.dirty
    this.markdownBuffer.load(payload.id, payload.content)
    this.cleanMarkdown.set(payload.id, payload.savedContent ?? (payload.dirty ? '' : payload.content))
    this.tableTools?.hide()
    this.imageTools?.hide()
    if (payload.content.length > 1_500_000 && this.mode === 'preview') {
      this.mode = 'markdown'
      this.view.setMode(this.mode)
      this.view.showToast(copyFor(this.language).largeFile)
    }
    this.applyMarkdown(payload.content, payload.path)
    this.syncReaders()
    this.renderDocuments()
    this.search?.refresh()
    this.restoreModeAnchor(this.mode, anchor, false)
    if (this.navigation?.visit.id === payload.id) this.finishNavigation()
    if (this.pendingLink) {
      const link = this.pendingLink
      this.pendingLink = undefined
      if (link.id === payload.id) this.followAnchor(link.anchor)
    }
  }

  private applyMarkdown(markdown: string, path = this.activeDocument()?.path): void {
    this.view.elements.editor.classList.toggle('is-empty-document', markdown.trim().length === 0)
    if (this.mode === 'markdown') {
      this.loadSource(markdown)
    } else {
      this.replaceEditorMarkdown(resolveMarkdownImagePaths(markdown, path))
    }
    if (this.sidebarView === 'outline') this.outline?.setContent(markdown, this.activeId)
    this.quality?.schedule()
    this.updateHeader(markdown)
    requestAnimationFrame(() => this.updatePlaceholder())
  }

  private loadSource(text: string): void {
    if (!this.activeId) return
    const source = this.view.elements.source
    if (this.longSource.activate(this.activeId, text, this.isReadOnly())) {
      source.value = ''
      return
    }
    source.value = text
    this.sourceHistory.activate(this.activeId)
    this.updateLineNumbers()
  }

  private onPreviewChange(): void {
    if (!this.activeId || this.mode !== 'preview' || this.isReadOnly()) return
    this.previewChanged = true
    this.queueEdit()
  }

  private onSourceChange(): void {
    if (!this.activeId || this.mode !== 'markdown' || this.isReadOnly()) return
    if (!getLongSource()) this.updateLineNumbers()
    this.queueEdit()
  }

  private queueEdit(): void {
    if (!this.activeId) return
    if (this.editTimer === undefined) this.api.markDocumentDirty(this.activeId)
    this.setDirty(true)
    if (this.mode === 'preview') this.view.elements.editor.classList.remove('is-empty-document')
    window.clearTimeout(this.editTimer)
    this.editTimer = window.setTimeout(() => this.flushEdit(), 140)
    // Bound recovery lag even during continuous typing. Saving and switching read the live state directly.
    this.checkpointTimer ??= window.setTimeout(() => this.flushEdit(), 1300)
  }

  private clearEditTimers(): void {
    window.clearTimeout(this.editTimer)
    window.clearTimeout(this.checkpointTimer)
    this.editTimer = this.checkpointTimer = undefined
  }

  private flushEdit(): void {
    this.clearEditTimers()
    const snapshot = this.snapshot()
    if (!snapshot || this.isReadOnly()) return
    this.setDirty(snapshot.dirty)
    this.view.elements.editor.classList.toggle('is-empty-document', !snapshot.content.trim())
    this.updateHeader(snapshot.content)
    if (this.activeDocument()?.externalChange) this.external.sync(this.activeDocument())
    if (this.sidebarView === 'outline') this.outline?.setContent(snapshot.content, this.activeId)
    this.quality?.schedule()
    this.search?.refresh()
    void this.api.updateDocumentDraft(snapshot)
  }

  private setDirty(dirty: boolean): void {
    const active = this.activeDocument()
    if (dirty === this.dirty && active?.dirty === dirty) return
    this.dirty = dirty
    if (active) active.dirty = dirty
    this.renderDocuments()
    this.view.setState(active, dirty)
  }

  private updateHeader(markdown = this.currentMarkdown()): void {
    this.view.setHeader(this.activeDocument(), this.dirty, markdown)
    this.view.elements.source.readOnly = this.isReadOnly()
    this.longSource.readOnly = this.isReadOnly()
    this.editor?.setReadOnly(this.isReadOnly())
    this.view.elements.documentName.disabled = this.isReadOnly()
    if (this.reading.locked) this.view.elements.documentState.textContent = copyFor(this.language).locked
    requestAnimationFrame(() => this.reading.progress())
  }

  private renderDocuments(): void {
    this.view.renderDocuments(this.documents, this.activeId)
  }

  private setLanguage(language: Language): void {
    this.language = language
    this.view.setLanguage(language)
    this.reading.setLanguage(language)
    this.actions.setLanguage(language)
    this.folder.setLanguage(language)
    this.reference.setLanguage(language)
    this.external.setLanguage(language)
    this.writing?.setLanguage(language)
    this.renderDocuments()
    this.updateHeader()
    this.updatePlaceholder()
    this.search?.setLanguage(language)
    this.palette?.setLanguage(language)
    this.outline?.setLanguage(language)
    this.quality?.setLanguage(language)
    this.tableTools?.setLanguage(language)
    this.imageTools?.setLanguage(language)
    this.editor?.setLanguage(language)
  }

  private setMode(mode: EditorMode): void {
    if (mode === this.mode) return
    this.writing?.hide()
    const anchor = this.captureModeAnchor()
    if (this.editTimer !== undefined) this.flushEdit()
    if (mode === 'markdown') {
      this.tableTools?.hide()
      this.imageTools?.hide()
      const text = this.currentMarkdown()
      this.view.setMode('markdown')
      this.loadSource(text)
    } else {
      const path = this.activeDocument()?.path
      const text = this.currentMarkdown()
      if (this.activeId) this.markdownBuffer.updateFromSource(this.activeId, text)
      this.longSource.hide()
      this.replaceEditorMarkdown(resolveMarkdownImagePaths(text, path))
      this.view.setMode('preview')
    }
    this.mode = mode
    this.updateHeader()
    this.search?.refresh()
    // Restore before another document/mode change can capture this viewport.
    this.restoreModeAnchor(mode, anchor)
    requestAnimationFrame(() => {
      this.updatePlaceholder()
      this.tableTools?.update()
    })
  }

  private captureModeAnchor(): RelativeViewAnchor {
    this.flushPendingInput()
    const { editor, source } = this.view.elements
    if (this.mode === 'markdown') {
      const long = getLongSource()
      const viewport = long?.scrollDOM ?? source
      return captureRelativeViewAnchor({
        cursorOffset: long?.selectionStart ?? source.selectionStart,
        contentLength: long?.length ?? source.value.length,
        scrollTop: viewport.scrollTop,
        scrollHeight: viewport.scrollHeight,
        viewportHeight: viewport.clientHeight
      })
    }
    return captureRelativeViewAnchor({
      cursorOffset: this.editor?.cursorPosition() ?? 0,
      contentLength: this.editor?.documentSize() ?? 0,
      scrollTop: editor.scrollTop,
      scrollHeight: editor.scrollHeight,
      viewportHeight: editor.clientHeight
    })
  }

  private restoreModeAnchor(mode: EditorMode, anchor: RelativeViewAnchor, focus = true): void {
    const { editor, source } = this.view.elements
    if (mode === 'markdown') {
      const long = getLongSource()
      if (long) return long.restore(Math.round(anchor.cursorRatio * long.length), anchor.scrollRatio, focus)
      const position = restoreRelativeViewAnchor(anchor, {
        contentLength: source.value.length,
        scrollHeight: source.scrollHeight,
        viewportHeight: source.clientHeight
      })
      source.setSelectionRange(position.cursorOffset, position.cursorOffset)
      if (focus) source.focus({ preventScroll: true })
      source.scrollTop = position.scrollTop
      this.gutter.syncScroll()
      return
    }
    const position = restoreRelativeViewAnchor(anchor, {
      contentLength: this.editor?.documentSize() ?? 0,
      scrollHeight: editor.scrollHeight,
      viewportHeight: editor.clientHeight
    })
    this.editor?.restoreCursor(position.cursorOffset, focus)
    editor.scrollTop = position.scrollTop
  }

  private setSidebarView(view: SidebarView): void {
    this.sidebarView = view
    this.view.setSidebarView(view)
    if (view === 'outline') this.outline?.setContent(this.currentMarkdown(), this.activeId)
  }

  private toggleSidebar(): void {
    this.sidebarHidden = !this.sidebarHidden
    localStorage.setItem(SIDEBAR_HIDDEN_KEY, this.sidebarHidden ? '1' : '0')
    this.view.setSidebarVisible(!this.sidebarHidden)
  }

  private applySidebarWidth(width: number, persist = false): void {
    this.sidebarWidth = normalizeSidebarWidth(width, window.innerWidth)
    this.view.setSidebarWidth(this.sidebarWidth)
    if (persist) localStorage.setItem(SIDEBAR_WIDTH_KEY, String(this.sidebarWidth))
  }

  private beginPointerResize(event: PointerEvent): void {
    if (!event.isPrimary || event.button !== 0) return
    this.resizePointer = event.pointerId
    document.body.classList.add('is-resizing-sidebar')
    event.preventDefault()
  }

  private resizeWithPointer(event: PointerEvent): void {
    if (this.resizePointer !== event.pointerId) return
    this.applySidebarWidth(event.clientX)
  }

  private endPointerResize(event: PointerEvent): void {
    if (this.resizePointer !== event.pointerId) return
    this.resizePointer = null
    document.body.classList.remove('is-resizing-sidebar')
    this.applySidebarWidth(this.sidebarWidth, true)
  }

  private beginMouseResize(event: MouseEvent): void {
    if (this.resizePointer !== null || event.button !== 0) return
    this.resizingWithMouse = true
    document.body.classList.add('is-resizing-sidebar')
    event.preventDefault()
  }

  private resizeWithMouse(event: MouseEvent): void {
    if (this.resizingWithMouse) this.applySidebarWidth(event.clientX)
  }

  private endMouseResize(): void {
    if (!this.resizingWithMouse) return
    this.resizingWithMouse = false
    document.body.classList.remove('is-resizing-sidebar')
    this.applySidebarWidth(this.sidebarWidth, true)
  }

  private resizeWithKeyboard(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    this.applySidebarWidth(this.sidebarWidth + (event.key === 'ArrowRight' ? 16 : -16), true)
  }

  private async handleDocumentListClick(event: Event): Promise<void> {
    const target = event.target as HTMLElement
    const closeId = target.closest<HTMLButtonElement>('[data-close-document-id]')?.dataset.closeDocumentId
    if (closeId) {
      event.stopPropagation()
      await this.closeDocument(closeId)
      return
    }
    const id = target.closest<HTMLButtonElement>('[data-document-id]')?.dataset.documentId
    if (id && id !== this.activeId) await this.api.activateDocument(id, this.snapshot())
  }

  private async closeDocument(id: string): Promise<void> {
    await this.api.closeDocument(id, this.snapshot())
  }

  private beginRename(): void {
    const document = this.activeDocument()
    if (!document || document.readOnly) return
    const input = this.view.elements.documentNameInput
    this.view.elements.documentName.hidden = true
    input.hidden = false
    input.value = document.name
    input.focus()
    const extension = input.value.lastIndexOf('.')
    input.setSelectionRange(0, extension > 0 ? extension : input.value.length)
  }

  private cancelRename(): void {
    this.view.elements.documentNameInput.hidden = true
    this.view.elements.documentName.hidden = false
  }

  private async commitRename(): Promise<void> {
    const name = this.view.elements.documentNameInput.value.trim()
    if (!this.activeId || !name) {
      this.cancelRename()
      return
    }
    const renamed = await this.api.renameDocument(this.activeId, name, this.snapshot())
    this.cancelRename()
    if (!renamed) this.view.showToast(copyFor(this.language).renameFailed)
  }

  private async save(): Promise<void> {
    if (!this.activeDocument()?.readOnly && this.activeId) await this.api.saveFile(this.activeId, this.currentMarkdown())
  }

  private async saveAs(): Promise<void> {
    if (!this.activeDocument()?.readOnly && this.activeId) await this.api.saveFileAs(this.activeId, this.currentMarkdown())
  }

  private async performAction(kind: DocumentAction): Promise<void> {
    this.reading.hide()
    if (kind === 'split') return this.reference.toggle()
    if (kind === 'folder') {
      if (await this.folder.choose()) {
        if (this.sidebarHidden) this.toggleSidebar()
        this.setSidebarView('documents')
      }
      return
    }
    if (kind === 'save') return this.save()
    if (kind === 'saveAs') return this.saveAs()
    if (kind === 'saveAll') { await this.api.saveAll(this.snapshot()); return }
    if (kind === 'pdf') return this.exportPdf()
    const mode = this.mode
    const id = this.activeId
    const text = actionText[this.language]
    if (kind !== 'bundle') this.setMode('preview')
    try {
      const result = await this.api.shareDocument(kind, this.snapshot())
      if (result === 'success') this.view.showToast(kind === 'rich-text' ? text.copied : text.saved)
      if (result === 'failed') this.view.showToast(text.failed)
    } finally {
      if (id === this.activeId && this.mode === 'preview') this.setMode(mode)
    }
  }

  private recordVisit(): void {
    if (!this.activeId || this.navigation) return
    this.past.push({ id: this.activeId, anchor: this.captureModeAnchor() })
    if (this.past.length > 100) this.past.shift()
    this.future.length = 0
    this.actions.updateHistory(true, false)
  }

  private async travel(forward: boolean): Promise<void> {
    if (!this.activeId || this.navigation) return
    const stack = forward ? this.future : this.past
    let visit = stack.pop()
    while (visit && !this.documents.some(doc => doc.id === visit!.id)) visit = stack.pop()
    if (!visit) { this.actions.updateHistory(!!this.past.length, !!this.future.length); return }
    const previous = { id: this.activeId, anchor: this.captureModeAnchor() }
    const step = this.navigation = { visit, previous, forward }
    if (this.activeId === visit.id) return this.finishNavigation()
    // Renderer notifications and invoke replies use independent IPC paths.
    // Apply the visit exactly when the destination has replaced the editor.
    if (!await this.api.activateDocument(visit.id, this.snapshot()) && this.navigation === step) {
      this.navigation = undefined
      this.actions.updateHistory(!!this.past.length, !!this.future.length)
    }
  }

  private finishNavigation(): void {
    if (!this.navigation) return
    const { visit, previous, forward } = this.navigation
    this.navigation = undefined
    const history = forward ? this.past : this.future
    history.push(previous)
    this.restoreModeAnchor(this.mode, visit.anchor)
    this.actions.updateHistory(!!this.past.length, !!this.future.length)
  }

  private async followLink(href: string): Promise<void> {
    if (/^https?:\/\//iu.test(href)) return this.api.openExternal(href)
    const same = this.activeId
    const result = await this.api.openDocumentLink(href, this.snapshot())
    if (!result) return this.view.showToast(actionText[this.language].missing)
    if (!result.anchor) return
    if (this.activeId !== result.id) {
      if (same === this.activeId) this.pendingLink = result
      return
    }
    if (same === result.id) this.recordVisit()
    this.followAnchor(result.anchor)
  }

  private followAnchor(anchor: string): void {
    const slug = (text: string) => text.normalize('NFKC').toLowerCase().trim().replace(/[^\p{L}\p{N}_\s-]/gu, '').replace(/\s+/gu, '-')
    const headings = extractOutline(this.currentMarkdown())
    const heading = headings.find(h => slug(h.text) === slug(anchor))
    if (!heading) return this.view.showToast(actionText[this.language].missing)
    this.goToHeading(heading)
  }

  private async exportPdf(): Promise<void> {
    const mode = this.mode
    const id = this.activeId
    this.setMode('preview')
    try {
      if (await this.api.exportPDF()) this.view.showToast(copyFor(this.language).pdfSaved)
    } finally {
      if (id === this.activeId && this.mode === 'preview') this.setMode(mode)
    }
  }

  private runShortcut(event: Event): void {
    const action = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-shortcut-action]')?.dataset.shortcutAction
    if (!action) return
    this.view.setShortcutsOpen(false)
    if (action === 'quick-open') void this.palette?.show()
    else if (action === 'search') this.search?.show()
    else if (action === 'save') void this.save()
    else if (action === 'formula' && !this.isReadOnly()) this.editor?.showMath()
  }

  private goToHeading(heading: OutlineHeading): void {
    if (this.mode === 'preview') {
      this.editor?.focusHeading(heading.index)
      return
    }
    const source = getLongSource() ?? this.view.elements.source
    const end = source.value.indexOf('\n', heading.offset)
    source.focus()
    if (source instanceof LongSource) return source.reveal(heading.offset, end < 0 ? source.length : end)
    source.setSelectionRange(heading.offset, end < 0 ? source.value.length : end)
    this.gutter.reveal(heading.line - 1)
  }

  private goToIssue(issue: Pick<QualityIssue, 'line' | 'column'>): void {
    this.recordVisit()
    const id = this.activeId
    this.setMode('markdown')
    requestAnimationFrame(() => {
      if (this.activeId !== id || this.mode !== 'markdown') return
      const source = getLongSource() ?? this.view.elements.source
      const lines = source.value.split('\n')
      const offset = lines.slice(0, Math.max(0, issue.line - 1)).reduce((total, line) => total + line.length + 1, 0)
      const start = Math.min(source.value.length, offset + Math.max(0, issue.column - 1))
      const end = Math.min(source.value.length, offset + (lines[issue.line - 1]?.length ?? 0))
      source.focus()
      if (source instanceof LongSource) return source.reveal(start, Math.max(start, end))
      source.setSelectionRange(start, Math.max(start, end))
      this.gutter.reveal(issue.line - 1)
    })
  }

  private updatePlaceholder(): void {
    this.view.elements.editor.querySelector<HTMLElement>('.ProseMirror')?.setAttribute('data-placeholder', copyFor(this.language).placeholder)
  }

  private updateLineNumbers(): void {
    this.gutter.update()
  }

  private handlePaste(event: ClipboardEvent): void {
    const target = event.target instanceof Element ? event.target : null
    if (!target?.closest('#content-shell')) return
    const images = [...(event.clipboardData?.items ?? [])]
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file))
    if (images.length === 0) return
    event.preventDefault()
    void this.saveImages(images)
  }

  private handleDragEnter(event: DragEvent): void {
    event.preventDefault()
    this.dragDepth += 1
    document.body.classList.add('drag-active')
    const image = [...(event.dataTransfer?.items ?? [])].some((item) => item.kind === 'file' && item.type.startsWith('image/'))
    document.body.classList.toggle('dragging-image', image)
  }

  private handleDragLeave(): void {
    this.dragDepth = Math.max(0, this.dragDepth - 1)
    if (this.dragDepth === 0) document.body.classList.remove('drag-active', 'dragging-image')
  }

  private handleDrop(event: DragEvent): void {
    event.preventDefault()
    this.dragDepth = 0
    document.body.classList.remove('drag-active', 'dragging-image')
    const files = [...(event.dataTransfer?.files ?? [])]
    const images = files.filter((file) => file.type.startsWith('image/'))
    if (images.length > 0 && (event.target as Element | null)?.closest('#content-shell')) {
      void this.saveImages(images)
      return
    }
    const paths = files.map((file) => this.api.getPathForFile(file)).filter(Boolean)
    if (paths.length > 0) void this.api.openFilePaths(paths, this.snapshot())
  }

  private async saveImages(files: File[]): Promise<void> {
    const id = this.activeId
    if (!id || this.isReadOnly() || files.length === 0) return
    const inputs: ImageAssetInput[] = await Promise.all(files.map(async (file, index) => {
      let width: number | undefined
      let height: number | undefined
      try {
        const bitmap = await createImageBitmap(file)
        width = bitmap.width
        height = bitmap.height
        bitmap.close()
      } catch { /* dimensions remain optional */ }
      return { name: file.name || `clipboard-image-${index + 1}.png`, type: file.type || 'image/png', data: await file.arrayBuffer(), width, height }
    }))
    if (id !== this.activeId) return
    const results = await this.api.saveImageAssets(id, inputs, this.snapshot())
    if (id !== this.activeId) return
    const copy = copyFor(this.language)
    if (results.length === 0) {
      this.view.showToast(copy.imageCancelled)
      return
    }
    const active = this.activeDocument()
    if (active && !active.path) {
      active.path = results[0].documentPath
      active.name = results[0].documentPath.split(/[\\/]/u).pop() ?? active.name
    }
    if (this.mode === 'markdown') {
      const markdown = results.map((result) => {
        const title = encodeImageLayout({ width: result.width ? `${result.width}px` : null, align: 'center' })
        return `![${result.name}](${result.relativePath}${title ? ` "${title}"` : ''})`
      }).join('\n\n')
      this.insertIntoSource(markdown)
    } else {
      for (const result of results) {
        this.editor?.insertImage(result.fileUrl, result.name, { width: result.width ? `${result.width}px` : null, align: 'center' })
      }
    }
    this.view.showToast(copy.imagesAdded.replace('{count}', String(results.length)))
  }

  private insertIntoSource(markdown: string): void {
    const source = getLongSource() ?? this.view.elements.source
    const prefix = source.selectionStart > 0 && source.value[source.selectionStart - 1] !== '\n' ? '\n' : ''
    if (source instanceof LongSource) {
      source.replace(source.selectionStart, source.selectionEnd, prefix + markdown)
      source.focus()
      return
    }
    source.setRangeText(`${prefix}${markdown}`, source.selectionStart, source.selectionEnd, 'end')
    source.dispatchEvent(new Event('input', { bubbles: true }))
    source.focus()
  }
}
