import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { atomicWrite } from './atomic-file'

interface Draft {
  name: string
  content: string
}

export interface RecoveryEntry extends Draft {
  fileName: string
}

const draftFilePattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.json$/u

// One rotating copy per dirty document. No original path is needed: recovered
// documents always reopen as untitled drafts and cannot overwrite the source.
export class DraftRecovery {
  private readonly draftFiles = new Map<string, string>()
  private readonly pending = new Map<string, { timer: NodeJS.Timeout; draft: Draft }>()
  private readonly writes = new Map<string, Promise<void>>()

  constructor(private readonly directory: string, private readonly onError: (error: unknown) => void) {}

  async list(): Promise<RecoveryEntry[]> {
    const entries: RecoveryEntry[] = []
    const files = await readdir(this.directory).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    for (const fileName of files.filter((name) => draftFilePattern.test(name))) {
      try {
        const draft = JSON.parse(await readFile(join(this.directory, fileName), 'utf8'))
        if (typeof draft.name === 'string' && typeof draft.content === 'string') {
          entries.push({ fileName, name: draft.name, content: draft.content })
        }
      } catch (error) {
        this.onError(error)
      }
    }
    return entries
  }

  attach(id: string, entry: RecoveryEntry): void {
    if (draftFilePattern.test(entry.fileName)) this.draftFiles.set(id, entry.fileName)
  }

  schedule(id: string, draft: Draft): void {
    const fileName = this.draftFiles.get(id) ?? `${randomUUID()}.json`
    this.draftFiles.set(id, fileName)
    // Bound the wait even while typing continuously. Read the latest in-memory
    // draft when the timer fires, not on every keypress.
    const scheduled = this.pending.get(id)
    if (scheduled) scheduled.draft = draft
    else this.pending.set(id, { timer: setTimeout(() => void this.flush(id).catch(this.onError), 800), draft })
  }

  async flush(id: string): Promise<void> {
    const fileName = this.draftFiles.get(id)
    if (!fileName) return
    const pending = this.pending.get(id)
    if (!pending) return this.writes.get(fileName)
    clearTimeout(pending.timer)
    this.pending.delete(id)
    const { name, content } = pending.draft
    await this.queue(fileName, async () => {
      await mkdir(this.directory, { recursive: true, mode: 0o700 })
      await atomicWrite(join(this.directory, fileName), JSON.stringify({ name, content }))
    })
  }

  async clear(id: string): Promise<void> {
    clearTimeout(this.pending.get(id)?.timer)
    this.pending.delete(id)
    const fileName = this.draftFiles.get(id)
    if (!fileName) return
    this.draftFiles.delete(id)
    await this.queue(fileName, () => rm(join(this.directory, fileName), { force: true }))
  }

  async clearAll(): Promise<void> {
    await Promise.all([...this.draftFiles.keys()].map((id) => this.clear(id)))
    await Promise.all(this.writes.values())
    await this.discard(await this.list())
  }

  async discard(entries: RecoveryEntry[]): Promise<void> {
    const active = new Set(this.draftFiles.values())
    for (const { fileName } of entries) {
      if (draftFilePattern.test(fileName) && !active.has(fileName)) {
        await rm(join(this.directory, fileName), { force: true })
      }
    }
  }

  private async queue(fileName: string, operation: () => Promise<void>): Promise<void> {
    const current = (this.writes.get(fileName) ?? Promise.resolve()).catch(() => undefined).then(operation)
    this.writes.set(fileName, current)
    try {
      await current
    } finally {
      if (this.writes.get(fileName) === current) this.writes.delete(fileName)
    }
  }
}
