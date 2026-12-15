import { access, readFile, rename, writeFile } from 'node:fs/promises'
import { extname } from 'node:path'

import { MARKDOWN_EXTENSIONS } from '../application/document-names'
import type { OpenFileInput } from '../application/document-session'
import { canonicalDocumentPath } from '../application/document-paths'
import { atomicWrite, readOptional } from './atomic-file'

export class MarkdownFileRepository {
  private readonly writes = new Map<string, Promise<void>>()

  supports(filePath: string): boolean {
    return MARKDOWN_EXTENSIONS.has(extname(filePath).toLocaleLowerCase('en-US'))
  }

  async loadMany(paths: readonly string[]): Promise<OpenFileInput[]> {
    const { loaded, failed } = await this.loadBatch(paths)
    if (failed.length) throw new Error(`Failed to open: ${failed.join(', ')}`)
    return loaded
  }

  async loadBatch(paths: readonly string[]): Promise<{ loaded: OpenFileInput[]; failed: string[] }> {
    const files = paths.filter((path) => this.supports(path))
    const results: (OpenFileInput | null)[] = []
    let cursor = 0
    const worker = async () => {
      while (cursor < files.length) {
        const index = cursor++
        const path = files[index]
        try {
          results[index] = { path, content: await readFile(path, 'utf8') }
        } catch {
          results[index] = null
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(6, files.length) }, worker))
    return {
      loaded: results.filter((file): file is OpenFileInput => file !== null),
      failed: files.filter((_, index) => results[index] === null)
    }
  }

  read(path: string): Promise<string | null> {
    return readOptional(path)
  }

  async save(path: string, content: string, expected?: string | null): Promise<void> {
    const key = canonicalDocumentPath(path)
    const previous = this.writes.get(key) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(() => atomicWrite(path, content, expected))
    this.writes.set(key, next)
    try {
      await next
    } finally {
      if (this.writes.get(key) === next) this.writes.delete(key)
    }
  }

  saveBytes(path: string, content: Uint8Array): Promise<void> {
    return writeFile(path, content)
  }

  rename(previousPath: string, nextPath: string): Promise<void> {
    return rename(previousPath, nextPath)
  }

  async exists(path: string): Promise<boolean> {
    try {
      await access(path)
      return true
    } catch {
      return false
    }
  }
}
