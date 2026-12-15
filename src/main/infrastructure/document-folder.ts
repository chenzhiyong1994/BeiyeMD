import { readdir, realpath } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, relative, sep } from 'node:path'
import { MARKDOWN_EXTENSIONS } from '../application/document-names'
import type { FolderListing } from '../../shared/contracts'

export class DocumentFolder {
  private root: string | undefined
  private readonly collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

  async open(path: string): Promise<FolderListing> {
    const root = await realpath(path)
    const listing = await this.list(root)
    this.root = root
    return listing
  }

  async read(path: string): Promise<FolderListing | null> {
    const root = this.root
    if (!root || typeof path !== 'string') return null
    const folder = await realpath(path)
    const offset = relative(root, folder)
    if (isAbsolute(offset) || offset === '..' || offset.startsWith('..' + sep)) return null
    return this.list(folder)
  }

  private async list(path: string): Promise<FolderListing> {
    // Enumerate exactly one level and skip symlinks. Descendants are listed
    // only when the user expands them; no background crawl or content index.
    const children = await readdir(path, { withFileTypes: true })
    const entries = children
      .filter((entry) => !entry.name.startsWith('.') && entry.name !== 'node_modules' &&
        (entry.isDirectory() || (entry.isFile() && MARKDOWN_EXTENSIONS.has(extname(entry.name).toLowerCase()))))
      .map((entry) => ({ name: entry.name, path: join(path, entry.name), directory: entry.isDirectory() }))
      .sort((a, b) => Number(b.directory) - Number(a.directory) || this.collator.compare(a.name, b.name))
    return { name: basename(path) || path, path, entries }
  }
}
