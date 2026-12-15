import { existsSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { BrowserWindow, dialog, shell } from 'electron'

import type {
  CommandPalettePayload,
  DocumentPayload,
  DocumentSnapshot,
  DocumentsPayload,
  FolderListing,
  ImageAssetInput,
  ImageAssetResult,
  Language,
  ShareKind,
  ShareResult
} from '../../shared/contracts'
import { channels } from '../../shared/contracts'
import { normalizeMarkdownFileName } from '../application/document-names'
import { canonicalDocumentPath } from '../application/document-paths'
import { resolveDocumentLink } from '../application/document-link'
import { DocumentSession, type SessionDocument } from '../application/document-session'
import { AssetFiles, imageMimeType } from '../infrastructure/asset-files'
import { DocumentWatch } from '../infrastructure/document-watch'
import { DocumentFolder } from '../infrastructure/document-folder'
import type { ReadingPositions } from '../infrastructure/reading-positions'
import { MarkdownFileRepository } from '../infrastructure/markdown-file-repository'
import { SettingsStore } from '../infrastructure/settings-store'
import { FileChangedError } from '../infrastructure/atomic-file'
import type { DraftRecovery, RecoveryEntry } from '../infrastructure/draft-recovery'
import { exportPdf } from './print-document'
import { shareDocument } from './share-document'

export interface WorkspaceCopy {
  untitled: string
  markdownDocuments: string
  allFiles: string
  saveDocument: string
  unsavedDocumentTitle: string
  unsavedDocumentDetail: string
  unsavedWindowTitle: string
  unsavedWindowDetail: string
  saveAndClose: string
  discard: string
  cancel: string
  saveAll: string
  saveCopy: string
  changed: string
  missing: string
  overwrite: string
  recreate: string
  failed: string
  openFailed: string
  flushFailed: string
}

export interface WindowWorkspaceOptions {
  window: BrowserWindow
  files: MarkdownFileRepository
  assets: AssetFiles
  settings: SettingsStore
  recovery: DraftRecovery
  positions: ReadingPositions
  onStorageError: (error: unknown) => void
  copy: () => WorkspaceCopy
  createDocumentId: () => string
}

export class WindowWorkspace {
  readonly window: BrowserWindow
  readonly session: DocumentSession
  private readonly files: MarkdownFileRepository
  private readonly assets: AssetFiles
  private readonly settings: SettingsStore
  private readonly copy: () => WorkspaceCopy
  private readonly watcher = new DocumentWatch()
  private flushSequence = 0
  private readonly flushRequests = new Map<number, (ok: boolean) => void>()
  private readonly saving = new Map<string, Promise<boolean>>()
  private readonly recovery: DraftRecovery
  private readonly positions: ReadingPositions
  private readonly folder = new DocumentFolder()
  private readonly recentlyClosed: string[] = []
  private readonly onStorageError: (error: unknown) => void

  constructor(options: WindowWorkspaceOptions) {
    this.window = options.window
    this.files = options.files
    this.assets = options.assets
    this.settings = options.settings
    this.recovery = options.recovery
    this.positions = options.positions
    this.onStorageError = options.onStorageError
    this.copy = options.copy
    this.session = new DocumentSession({
      createId: options.createDocumentId,
      untitledName: () => this.copy().untitled,
      canonicalizePath: canonicalDocumentPath
    })
  }

  get activeDocument(): SessionDocument | null {
    return this.session.activeDocument
  }

  get language(): Language {
    return this.settings.language
  }

  documentAt(path: string): SessionDocument | undefined {
    const target = canonicalDocumentPath(path)
    return this.session.documents.find((document) => document.path && canonicalDocumentPath(document.path) === target)
  }

  restoreDrafts(entries: RecoveryEntry[]): void {
    for (const entry of entries) {
      const document = this.session.createUntitled(entry.content)
      document.name = entry.name
      this.recovery.attach(document.id, entry)
    }
    this.publish()
  }

  refreshRecovery(): void {
    for (const document of this.session.documents) this.syncRecovery(document)
  }

  private syncRecovery(document: SessionDocument): void {
    if (this.settings.recovery && document.dirty) this.recovery.schedule(document.id, document)
    else void this.recovery.clear(document.id).catch(this.onStorageError)
  }

  async flushDraft(): Promise<boolean> {
    if (this.window.isDestroyed()) return false
    const request = ++this.flushSequence
    const ok = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => this.finishFlush(request, false), 5000)
      this.flushRequests.set(request, (success) => {
        clearTimeout(timer)
        resolve(success)
      })
      this.window.webContents.send(channels.flushDraft, request)
    })
    if (!ok && !this.window.isDestroyed()) this.warn(this.copy().flushFailed)
    return ok
  }

  finishFlush(request: number, ok: boolean, snapshot?: DocumentSnapshot): void {
    const resolve = this.flushRequests.get(request)
    if (!resolve) return
    this.flushRequests.delete(request)
    if (!ok || (snapshot && !this.isSnapshot(snapshot))) return resolve(false)
    if (snapshot) this.applySnapshot(snapshot)
    resolve(!this.session.documents.some((document) => document.awaitingDraft))
  }

  loadInitialContent(content: string): void {
    this.session.loadInitialContent(content)
  }

  loadReferenceContent(name: string, content: string): void {
    this.session.loadReferenceContent(name, content)
  }

  documentsPayload(): DocumentsPayload {
    return {
      documents: this.session.documents.map(({ id, name, path, dirty, readOnly, pinned, externalChangePending, missing }) => ({
        id, name, path, dirty, readOnly, pinned, externalChange: externalChangePending ? (missing ? 'missing' : 'changed') : undefined
      })),
      activeDocumentId: this.session.activeDocumentId
    }
  }

  activePayload(): DocumentPayload | null {
    const document = this.activeDocument
    return document
      ? { id: document.id, path: document.path, content: document.content, dirty: document.dirty, readOnly: document.readOnly,
          savedContent: document.dirty ? document.savedContent : undefined, position: this.positions.get(document.path) }
      : null
  }

  publish(options: { active?: boolean } = { active: true }): void {
    if (this.window.isDestroyed()) return
    this.window.webContents.send(channels.documentsChanged, this.documentsPayload())
    if (options.active !== false) {
      const active = this.activePayload()
      if (active) this.window.webContents.send(channels.documentOpened, active)
    }
    this.updateWindowTitle()
  }

  createDocument(snapshot?: DocumentSnapshot): boolean {
    this.applySnapshot(snapshot)
    this.session.createUntitled()
    this.publish()
    return true
  }

  async chooseAndOpen(snapshot?: DocumentSnapshot): Promise<boolean> {
    this.applySnapshot(snapshot)
    const paths = await this.chooseMarkdownFiles()
    return paths.length > 0 && this.openPaths(paths)
  }

  async chooseFolder(): Promise<FolderListing | null> {
    const result = await dialog.showOpenDialog(this.window, { properties: ['openDirectory'] })
    if (result.canceled || !result.filePaths.length) return null
    return this.folder.open(result.filePaths[0]).catch(() => {
      this.warn(this.copy().openFailed, result.filePaths[0])
      return null
    })
  }

  readFolder(path: string): Promise<FolderListing | null> {
    return this.folder.read(path).catch(() => null)
  }

  async openDocumentLink(href: string, snapshot?: DocumentSnapshot): Promise<{ id: string; anchor: string } | null> {
    const source = this.activeDocument
    if (!source || (snapshot && source.id !== snapshot.id)) return null
    const target = resolveDocumentLink(source.path, href)
    if (!target) return null
    const { path, anchor } = target
    if (!path || path === source.path) return { id: source.id, anchor }
    const existing = this.documentAt(path)
    if (existing) {
      this.activate(existing.id, snapshot)
      return { id: existing.id, anchor }
    }
    if (!await this.openPaths([path], snapshot)) return null
    const opened = this.documentAt(path)
    return opened ? { id: opened.id, anchor } : null
  }

  async reopenClosed(snapshot?: DocumentSnapshot): Promise<boolean> {
    if (!this.recentlyClosed.length) return false
    if (snapshot) this.applySnapshot(snapshot)
    else if (!await this.flushDraft()) return false
    while (this.recentlyClosed.length) {
      const path = this.recentlyClosed.pop()!
      if (this.documentAt(path) || !await this.files.exists(path)) continue
      return this.openPaths([path])
    }
    return false
  }

  pinDocument(documentId: string, pinned: boolean): boolean {
    if (!this.session.pin(documentId, pinned)) return false
    this.publish({ active: false })
    return true
  }

  moveDocument(documentId: string, beforeId: string | null): boolean {
    if (!this.session.move(documentId, beforeId)) return false
    this.publish({ active: false })
    return true
  }

  async openPaths(paths: readonly string[], snapshot?: DocumentSnapshot): Promise<boolean> {
    this.applySnapshot(snapshot)
    const supported = paths.filter((path) => typeof path === 'string' && this.files.supports(path))
    if (supported.length === 0) return false
    const { loaded, failed } = await this.files.loadBatch(supported)
    if (failed.length) this.warn(this.copy().openFailed, failed.join('\n'))
    if (loaded.length === 0) {
      this.publish()
      return false
    }
    if (this.activeDocument?.awaitingDraft && !await this.flushDraft()) return false
    const previous = new Set(this.session.documents.map(({ id }) => id))
    this.session.openFiles(loaded)
    for (const document of this.session.documents) {
      if (document.path && !previous.has(document.id)) this.watch(document)
    }
    this.publish()
    void this.settings.rememberDocuments(loaded.map((file) => file.path)).catch(this.onStorageError)
    return true
  }

  activate(documentId: string, snapshot?: DocumentSnapshot): boolean {
    this.applySnapshot(snapshot)
    if (!this.session.activate(documentId)) return false
    this.publish()
    return true
  }

  updateDraft(snapshot: DocumentSnapshot): boolean {
    if (!this.isSnapshot(snapshot)) return false
    const before = this.session.get(snapshot.id)?.dirty
    if (!this.applySnapshot(snapshot)) return false
    if (before !== this.session.get(snapshot.id)?.dirty) this.publish({ active: false })
    return true
  }

  async closeDocument(documentId: string, snapshot?: DocumentSnapshot): Promise<boolean> {
    this.applySnapshot(snapshot)
    const document = this.session.get(documentId)
    if (!document || this.session.documents.length <= 1) return false
    if (this.saving.has(documentId) && !await this.saving.get(documentId)) return false
    if (document.dirty && !(await this.confirmDiscardOrSave(document))) return false
    const wasActive = document === this.activeDocument
    this.watcher.stop(document.id)
    if (!this.session.close(document.id)) return false
    if (document.path) {
      // Keep paths only. Reopening a discarded document reads today's disk
      // contents and can never resurrect the discarded draft.
      this.recentlyClosed.push(document.path)
      if (this.recentlyClosed.length > 20) this.recentlyClosed.shift()
    }
    this.publish({ active: wasActive })
    await this.recovery.clear(document.id).catch(this.onStorageError)
    return true
  }

  async renameDocument(documentId: string, input: string, snapshot?: DocumentSnapshot): Promise<boolean> {
    this.applySnapshot(snapshot)
    const document = this.session.get(documentId)
    const name = normalizeMarkdownFileName(input)
    if (!document || !name || this.saving.has(documentId)) return false

    if (!document.path) {
      const renamed = this.session.renameDisplayName(document.id, name)
      if (renamed) this.syncRecovery(document)
      if (renamed) this.publish({ active: false })
      return renamed
    }

    const previousPath = document.path
    const nextPath = join(dirname(previousPath), name)
    if (previousPath === nextPath) return true
    if (canonicalDocumentPath(previousPath) !== canonicalDocumentPath(nextPath) && await this.files.exists(nextPath)) return false

    this.watcher.stop(document.id)
    try {
      await this.files.rename(previousPath, nextPath)
      this.session.relocate(document.id, nextPath)
      this.syncRecovery(document)
      void this.settings.replaceRecentPath(previousPath, nextPath).catch(this.onStorageError)
      this.watch(document)
      this.publish({ active: false })
      return true
    } catch {
      this.watch(document)
      return false
    }
  }

  async save(documentId: string, content: string): Promise<boolean> {
    return this.queueSave(documentId, content, false)
  }

  async saveAs(documentId: string, content: string): Promise<boolean> {
    return this.queueSave(documentId, content, true)
  }

  async saveAll(snapshot?: DocumentSnapshot): Promise<boolean> {
    if (snapshot) this.applySnapshot(snapshot)
    else if (!await this.flushDraft()) return false
    for (const document of this.session.documents) {
      const saving = this.saving.get(document.id)
      if (saving && !await saving) return false
      if (document.awaitingDraft && !await this.flushDraft()) return false
      if (document.dirty && !await this.save(document.id, document.content)) return false
    }
    return this.session.documents.every((document) => !document.dirty)
  }

  readOpenDocument(documentId: string): string | null {
    return this.session.get(documentId)?.content ?? null
  }

  async readDiskVersion(documentId: string): Promise<string | null> {
    const path = this.session.get(documentId)?.path
    return path ? this.files.read(path).catch(() => null) : null
  }

  async paletteData(): Promise<CommandPalettePayload> {
    const openDocuments = this.session.documents.map(({ id, name, path, dirty, readOnly, content }) => ({ id, name, path, dirty, readOnly, content }))
    const openPaths = new Set(openDocuments.flatMap((document) => document.path ? [canonicalDocumentPath(document.path)] : []))
    const recentDocuments: CommandPalettePayload['recentDocuments'] = []
    for (const path of this.settings.recentDocumentPaths) {
      if (!openPaths.has(canonicalDocumentPath(path)) && await this.files.exists(path)) {
        recentDocuments.push({ name: basename(path), path })
      }
    }
    return { openDocuments, recentDocuments }
  }

  async openRecent(path: string, snapshot?: DocumentSnapshot): Promise<boolean> {
    if (typeof path !== 'string' || !await this.files.exists(path)) return false
    return this.openPaths([path], snapshot)
  }

  async saveImages(documentId: string, images: ImageAssetInput[], snapshot?: DocumentSnapshot): Promise<ImageAssetResult[]> {
    this.applySnapshot(snapshot)
    const document = this.session.get(documentId)
    if (!document || !Array.isArray(images)) return []
    if (!document.path && !await this.save(document.id, document.content)) return []
    return document.path ? this.assets.store(document.path, images) : []
  }

  async chooseImage(documentId: string, snapshot?: DocumentSnapshot): Promise<ImageAssetResult | null> {
    this.applySnapshot(snapshot)
    const document = this.session.get(documentId)
    if (!document) return null
    const result = await dialog.showOpenDialog(this.window, {
      title: 'Image',
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'] }],
      properties: ['openFile']
    })
    const path = result.filePaths[0]
    if (result.canceled || !path) return null
    const type = imageMimeType(path)
    if (!type) return null
    const data = await this.assets.read(path)
    return (await this.saveImages(document.id, [{ name: basename(path), type, data }]))[0] ?? null
  }

  revealImage(documentId: string, source: string): boolean {
    const document = this.session.get(documentId)
    const path = document?.path ? this.assets.resolve(document.path, source) : null
    if (!path || !existsSync(path)) return false
    shell.showItemInFolder(path)
    return true
  }

  checkImages(documentId: string, sources: readonly string[]): Record<string, boolean> {
    const document = this.session.get(documentId)
    const result: Record<string, boolean> = {}
    if (!document?.path || !Array.isArray(sources)) return result
    for (const source of sources) {
      const path = this.assets.resolve(document.path, source)
      result[source] = Boolean(path && existsSync(path))
    }
    return result
  }

  async exportPdf(): Promise<boolean> {
    const document = this.activeDocument
    if (!document) return false
    return exportPdf(this.window, document.name)
  }

  async share(kind: ShareKind, snapshot?: DocumentSnapshot): Promise<ShareResult> {
    const document = this.activeDocument
    if (!document || (snapshot && snapshot.id !== document.id) || !['html', 'png', 'bundle', 'rich-text'].includes(kind)) return 'failed'
    if (snapshot) this.applySnapshot(snapshot)
    else if (!await this.flushDraft() || this.activeDocument !== document) return 'failed'
    return shareDocument(this.window, kind, document.name, document.content, document.path, this.language)
  }

  async confirmWindowClose(): Promise<boolean> {
    if (!await this.flushDraft()) return false
    if ((await Promise.all(this.saving.values())).some((ok) => !ok)) return false
    if (this.session.documents.some((document) => document.awaitingDraft) && !await this.flushDraft()) return false
    const dirty = this.session.documents.filter((document) => document.dirty)
    if (!dirty.length) return true
    const text = this.copy()
    const result = await dialog.showMessageBox(this.window, {
      type: 'warning',
      title: text.unsavedWindowTitle,
      message: text.unsavedWindowTitle,
      detail: [text.unsavedWindowDetail, ...dirty.map(({ name }) => name)].join('\n'),
      buttons: [text.saveAll, text.discard, text.cancel],
      defaultId: 0,
      cancelId: 2
    })
    if (result.response === 2) return false
    if (result.response === 0 && !await this.saveAll()) return false
    const revisions = new Map(this.session.documents.map(({ id, revision }) => [id, revision]))
    await Promise.all(this.session.documents.map((document) => this.recovery.clear(document.id))).catch(this.onStorageError)
    if (this.session.documents.some(({ id, revision }) => revisions.get(id) !== revision)) {
      this.refreshRecovery()
      return false
    }
    return true
  }

  dispose(): void {
    this.watcher.dispose()
    for (const request of this.flushRequests.keys()) this.finishFlush(request, false)
  }

  private async chooseMarkdownFiles(): Promise<string[]> {
    const text = this.copy()
    const result = await dialog.showOpenDialog(this.window, {
      filters: [
        { name: text.markdownDocuments, extensions: ['md', 'markdown', 'mdown', 'mkd'] },
        { name: text.allFiles, extensions: ['*'] }
      ],
      properties: ['openFile', 'multiSelections']
    })
    return result.canceled ? [] : result.filePaths
  }

  private applySnapshot(snapshot?: DocumentSnapshot): boolean {
    if (!this.isSnapshot(snapshot)) return false
    const document = this.session.get(snapshot.id)
    if (!document || document.readOnly) return false
    const wasDirty = document.dirty
    this.session.updateDraft(snapshot.id, snapshot.content, snapshot.dirty)
    if (document.dirty || wasDirty) this.syncRecovery(document)
    if (wasDirty && !document.dirty && document.externalChangePending && !document.missing) {
      void this.onExternalChange(snapshot.id)
    }
    return true
  }

  private isSnapshot(snapshot: DocumentSnapshot | undefined): snapshot is DocumentSnapshot {
    return Boolean(snapshot && typeof snapshot.id === 'string' && typeof snapshot.content === 'string' && typeof snapshot.dirty === 'boolean')
  }

  private async queueSave(documentId: string, content: string, forceDialog: boolean): Promise<boolean> {
    const document = this.session.get(documentId)
    if (!document || document.readOnly || typeof content !== 'string') return false
    this.session.updateDraft(documentId, content)
    const revision = document.revision
    const previous = this.saving.get(documentId) ?? Promise.resolve(true)
    const next = previous.then((ok) => ok && this.writeDocument(document, content, revision, forceDialog))
    this.saving.set(documentId, next)
    try {
      return await next
    } finally {
      if (this.saving.get(documentId) === next) this.saving.delete(documentId)
    }
  }

  private async writeDocument(document: SessionDocument, content: string, revision: number, forceDialog: boolean): Promise<boolean> {
    const text = this.copy()
    try {
      let path = !forceDialog && document.path ? document.path : await this.chooseSavePath(document, content)
      if (!path) return false
      const occupant = this.documentAt(path)
      if (occupant && occupant !== document) throw new Error('Already open in this window')
      let expected = occupant ? document.savedContent : await this.files.read(path)
      try {
        await this.files.save(path, content, expected)
      } catch (error) {
        if (!(error instanceof FileChangedError)) throw error
        if (occupant) {
          document.externalChangePending = true
          document.missing = error.current === null
          this.publish({ active: false })
        }
        const answer = await dialog.showMessageBox(this.window, {
          type: 'warning', message: error.current === null ? text.missing : text.changed,
          detail: path, buttons: [text.saveCopy, error.current === null ? text.recreate : text.overwrite, text.cancel],
          defaultId: 0, cancelId: 2
        })
        if (answer.response === 2) return false
        if (answer.response === 0) {
          const copy = await this.chooseSavePath(document, content, true)
          if (!copy) return false
          if (this.documentAt(copy) || canonicalDocumentPath(copy) === canonicalDocumentPath(path)) throw new Error('Not a separate copy')
          path = copy
          expected = await this.files.read(path)
        } else expected = error.current
        await this.files.save(path, content, expected)
      }
      const moved = path !== document.path
      this.session.markSaved(document.id, path, content, revision)
      this.syncRecovery(document)
      if (moved) this.watch(document)
      void this.settings.rememberDocument(path).catch(this.onStorageError)
      this.window.webContents.send(channels.documentSaved, { id: document.id, path, content })
      this.publish({ active: false })
      return true
    } catch {
      this.syncRecovery(document)
      this.warn(text.failed, document.name)
      return false
    }
  }

  private warn(message: string, detail?: string): void {
    if (!this.window.isDestroyed()) void dialog.showMessageBox(this.window, { type: 'warning', message, detail })
  }

  private async chooseSavePath(document: SessionDocument, content: string, copy = false): Promise<string | null> {
    const suggestion = this.suggestFileName(document, content)
    const selected = await dialog.showSaveDialog(this.window, {
      title: this.copy().saveDocument,
      defaultPath: copy ? join(dirname(suggestion), `${basename(suggestion, extname(suggestion))} (2).md`) : suggestion,
      filters: [{ name: this.copy().markdownDocuments, extensions: ['md', 'markdown'] }]
    })
    if (selected.canceled || !selected.filePath) return null
    return extname(selected.filePath) ? selected.filePath : `${selected.filePath}.md`
  }

  private suggestFileName(document: SessionDocument, content: string): string {
    if (document.path) return document.path
    if (document.name && document.name !== this.copy().untitled) return document.name
    const heading = content.match(/^#\s+(.+)$/mu)?.[1]?.trim()
    const safeHeading = heading?.replace(/[<>:"/\\|?*\u0000-\u001f]/gu, '').slice(0, 80)
    return `${safeHeading || this.copy().untitled}.md`
  }

  private async confirmDiscardOrSave(document: SessionDocument): Promise<boolean> {
    const text = this.copy()
    const result = await dialog.showMessageBox(this.window, {
      type: 'warning',
      title: text.unsavedDocumentTitle,
      message: document.name,
      detail: text.unsavedDocumentDetail,
      buttons: [text.saveAndClose, text.discard, text.cancel],
      defaultId: 0,
      cancelId: 2
    })
    if (result.response === 2) return false
    if (result.response === 1) return true
    return await this.save(document.id, document.content) && !document.dirty
  }

  private watch(document: SessionDocument): void {
    if (!document.path) return
    this.watcher.start(document.id, document.path, () => void this.onExternalChange(document.id))
  }

  private async onExternalChange(documentId: string): Promise<void> {
    const document = this.session.get(documentId)
    if (!document?.path || this.window.isDestroyed()) return
    try {
      const saving = this.saving.get(documentId)
      if (saving) await saving
      const path = document.path
      const previousContent = document.savedContent
      const content = await this.files.read(path)
      if (content === previousContent && !document.externalChangePending) return
      if (document === this.activeDocument && !document.dirty && !await this.flushDraft()) return
      if (this.window.isDestroyed() || this.saving.has(document.id) ||
          document.path !== path || document.savedContent !== previousContent) return
      const result = this.session.applyExternalChange(document.id, content)
      if (result === 'applied' && previousContent !== content) {
        this.window.webContents.send(channels.documentChanged, { id: document.id, content, previousContent })
      }
      this.publish({ active: false })
    } catch {
      // A transient replacement save can make the file unavailable for one watch event.
    }
  }

  private updateWindowTitle(): void {
    this.window.setTitle(this.activeDocument?.name ?? 'BeiyeMD')
  }
}
