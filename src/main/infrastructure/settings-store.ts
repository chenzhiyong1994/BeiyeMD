import { readFile } from 'node:fs/promises'
import { atomicWrite } from './atomic-file'

import type { Language } from '../../shared/contracts'

interface SettingsData {
  language: Language
  recentDocumentPaths: string[]
  recovery: boolean
}

const defaults: SettingsData = { language: 'zh-CN', recentDocumentPaths: [], recovery: true }

function isLanguage(value: unknown): value is Language {
  return value === 'zh-CN' || value === 'en' || value === 'zh-TW'
}

export class SettingsStore {
  private data: SettingsData = { ...defaults }
  private writing = Promise.resolve()

  constructor(private readonly path: string) {}

  get language(): Language {
    return this.data.language
  }

  get recovery(): boolean {
    return this.data.recovery
  }

  async setRecovery(enabled: boolean): Promise<void> {
    this.data.recovery = enabled
    try {
      await this.persist()
    } catch (error) {
      this.data.recovery = !enabled
      throw error
    }
  }

  get recentDocumentPaths(): readonly string[] {
    return this.data.recentDocumentPaths
  }

  async load(): Promise<void> {
    try {
      const parsed = JSON.parse(await readFile(this.path, 'utf8')) as Record<string, unknown>
      this.data = {
        language: isLanguage(parsed.language) ? parsed.language : defaults.language,
        recovery: parsed.recovery !== false,
        recentDocumentPaths: Array.isArray(parsed.recentDocumentPaths)
          ? parsed.recentDocumentPaths.filter((item): item is string => typeof item === 'string').slice(0, 20)
          : Array.isArray(parsed.recentFilePaths)
            ? parsed.recentFilePaths.filter((item): item is string => typeof item === 'string').slice(0, 20)
            : []
      }
    } catch {
      this.data = { ...defaults }
    }
  }

  async setLanguage(language: Language): Promise<void> {
    this.data.language = language
    await this.persist()
  }

  async rememberDocument(path: string): Promise<void> {
    return this.rememberDocuments([path])
  }

  async rememberDocuments(paths: readonly string[]): Promise<void> {
    const seen = new Set<string>()
    this.data.recentDocumentPaths = [...paths].reverse().concat(this.data.recentDocumentPaths).filter((item) => {
      const key = process.platform === 'win32' ? item.toLowerCase() : item
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }).slice(0, 20)
    await this.persist()
  }

  async replaceRecentPath(previousPath: string, nextPath: string): Promise<void> {
    this.data.recentDocumentPaths = this.data.recentDocumentPaths.filter((item) =>
      process.platform === 'win32' ? item.toLowerCase() !== previousPath.toLowerCase() : item !== previousPath
    )
    await this.rememberDocument(nextPath)
  }

  private persist(): Promise<void> {
    this.writing = this.writing.catch(() => undefined).then(() =>
      atomicWrite(this.path, `${JSON.stringify(this.data, null, 2)}\n`))
    return this.writing
  }
}
