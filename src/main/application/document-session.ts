import { markdownContentsEqual } from '../../shared/markdown-content'

/** A document owned by one application window. */
export interface SessionDocument {
  readonly id: string
  name: string
  path: string | null
  content: string
  savedContent: string
  dirty: boolean
  readOnly: boolean
  externalChangePending: boolean
  missing: boolean
  revision: number
  awaitingDraft: boolean
  pinned?: boolean
}

export interface OpenFileInput {
  path: string
  content: string
}

export interface DocumentSessionOptions {
  createId: () => string
  untitledName: () => string
  canonicalizePath: (value: string) => string
}

export type ExternalChangeResult = 'applied' | 'deferred' | 'missing'

function fileName(filePath: string): string {
  const normalized = filePath.replaceAll('\\', '/')
  return normalized.slice(normalized.lastIndexOf('/') + 1) || filePath
}

export class DocumentSession {
  readonly documents: SessionDocument[] = []
  activeDocumentId: string | null = null

  constructor(private readonly options: DocumentSessionOptions) {
    this.createUntitled()
  }

  get activeDocument(): SessionDocument | null {
    return this.documents.find((document) => document.id === this.activeDocumentId) ?? null
  }

  createUntitled(content = ''): SessionDocument {
    const document: SessionDocument = {
      id: this.options.createId(),
      name: this.options.untitledName(),
      path: null,
      content,
      savedContent: '',
      dirty: content.length > 0,
      readOnly: false,
      revision: 0,
      awaitingDraft: false,
      missing: false,
      externalChangePending: false
    }
    this.documents.push(document)
    this.activeDocumentId = document.id
    return document
  }

  loadInitialContent(content: string): void {
    const document = this.activeDocument
    if (!document || this.documents.length !== 1 || document.path !== null) return
    document.content = content
    document.savedContent = content
    document.dirty = false
  }

  loadReferenceContent(name: string, content: string): void {
    const document = this.activeDocument
    if (!document || this.documents.length !== 1 || document.path !== null) return
    document.name = name
    document.content = content
    document.savedContent = content
    document.dirty = false
    document.readOnly = true
  }

  openFiles(files: OpenFileInput[]): void {
    if (files.length === 0) return
    this.removeEmptyPlaceholder()

    const byPath = new Map(this.documents.flatMap((document) =>
      document.path ? [[this.options.canonicalizePath(document.path), document] as const] : []
    ))
    for (const file of files) {
      const canonicalPath = this.options.canonicalizePath(file.path)
      const existing = byPath.get(canonicalPath)
      if (existing) {
        this.activeDocumentId = existing.id
        continue
      }

      const document: SessionDocument = {
        id: this.options.createId(),
        name: fileName(file.path),
        path: file.path,
        content: file.content,
        savedContent: file.content,
        dirty: false,
        readOnly: false,
        revision: 0,
        awaitingDraft: false,
        missing: false,
        externalChangePending: false
      }
      byPath.set(canonicalPath, document)
      this.documents.push(document)
      this.activeDocumentId = document.id
    }

    if (this.documents.length === 0) this.createUntitled()
  }

  activate(documentId: string): boolean {
    if (!this.documents.some((document) => document.id === documentId)) return false
    this.activeDocumentId = documentId
    return true
  }

  pin(documentId: string, pinned: boolean): boolean {
    const document = this.find(documentId)
    if (!document || typeof pinned !== 'boolean') return false
    if (Boolean(document.pinned) === pinned) return true
    this.documents.splice(this.documents.indexOf(document), 1)
    document.pinned = pinned
    const boundary = this.documents.findIndex((item) => !item.pinned)
    this.documents.splice(boundary < 0 ? this.documents.length : boundary, 0, document)
    return true
  }

  move(documentId: string, beforeId: string | null): boolean {
    const document = this.find(documentId)
    if (!document) return false
    if (documentId === beforeId) return true
    const before = beforeId === null ? undefined : this.find(beforeId)
    if (beforeId !== null && (!before || Boolean(document.pinned) !== Boolean(before.pinned))) return false
    this.documents.splice(this.documents.indexOf(document), 1)
    const next = before ?? (document.pinned ? this.documents.find((item) => !item.pinned) : undefined)
    this.documents.splice(next ? this.documents.indexOf(next) : this.documents.length, 0, document)
    return true
  }

  markDirty(documentId: string): boolean {
    const document = this.find(documentId)
    if (!document || document.readOnly) return false
    document.revision++
    document.dirty = true
    document.awaitingDraft = true
    return true
  }

  updateDraft(documentId: string, content: string, _dirty?: boolean): boolean {
    const document = this.find(documentId)
    if (!document || document.readOnly) return false
    const contentChanged = !markdownContentsEqual(content, document.savedContent)
    if (content !== document.content || document.awaitingDraft) document.revision++
    document.awaitingDraft = false
    // A saved notification may cross an edit in flight. The renderer's dirty
    // flag is relative to its last acknowledged baseline, not necessarily ours.
    document.dirty = contentChanged
    document.content = document.dirty ? content : document.savedContent
    return true
  }

  renameDisplayName(documentId: string, name: string): boolean {
    const document = this.find(documentId)
    const normalized = name.trim()
    if (!document || document.readOnly || normalized.length === 0) return false
    document.name = normalized
    return true
  }

  relocate(documentId: string, path: string): boolean {
    const document = this.find(documentId)
    if (!document || document.readOnly) return false
    document.path = path
    document.name = fileName(path)
    return true
  }

  get(documentId: string): SessionDocument | null {
    return this.find(documentId) ?? null
  }

  close(documentId: string): boolean {
    if (this.documents.length <= 1) return false
    const index = this.documents.findIndex((document) => document.id === documentId)
    if (index < 0) return false

    const wasActive = this.activeDocumentId === documentId
    this.documents.splice(index, 1)
    if (wasActive) {
      this.activeDocumentId = this.documents[Math.min(index, this.documents.length - 1)]?.id ?? null
    }
    return true
  }

  markSaved(documentId: string, path: string, content: string, revision?: number): boolean {
    const document = this.find(documentId)
    if (!document || document.readOnly) return false
    document.path = path
    document.name = fileName(path)
    document.savedContent = content
    if (revision === undefined || revision === document.revision) {
      document.content = content
      document.awaitingDraft = false
    }
    document.dirty = document.awaitingDraft || !markdownContentsEqual(document.content, content)
    document.missing = false
    document.externalChangePending = false
    return true
  }

  applyExternalChange(documentId: string, content: string | null): ExternalChangeResult {
    const document = this.find(documentId)
    if (!document) return 'missing'
    document.missing = content === null
    if (content === null) {
      document.externalChangePending = true
      return 'missing'
    }
    if (content === document.savedContent) {
      document.externalChangePending = false
      return document.dirty ? 'deferred' : 'applied'
    }
    if (document.dirty) {
      document.externalChangePending = true
      return 'deferred'
    }

    document.content = content
    document.savedContent = content
    document.externalChangePending = false
    return 'applied'
  }

  private find(documentId: string): SessionDocument | undefined {
    return this.documents.find((document) => document.id === documentId)
  }

  private removeEmptyPlaceholder(): void {
    if (this.documents.length !== 1) return
    const [document] = this.documents
    if (document.path === null && document.content.length === 0 && !document.dirty && !document.pinned) {
      this.documents.splice(0, 1)
      this.activeDocumentId = null
    }
  }
}
