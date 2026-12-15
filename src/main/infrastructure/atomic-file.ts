import { randomUUID } from 'node:crypto'
import { access, link, lstat, open, readFile, realpath, rename, stat, unlink } from 'node:fs/promises'
import { constants } from 'node:fs'
import { dirname, join } from 'node:path'

export class FileChangedError extends Error {
  constructor(readonly current: string | null) {
    super('The destination changed before the write could be committed.')
  }
}

export async function readOptional(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

// Keep the temporary file on the destination volume. Never truncate the original
// or silently replace a symlink, break a hard link, or bypass file permissions.
export async function atomicWrite(path: string, content: string | Uint8Array, expected?: string | null): Promise<void> {
  const entry = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  const target = entry?.isSymbolicLink() ? await realpath(path) : path
  const existing = entry?.isSymbolicLink() ? await stat(target) : entry
  if (existing) {
    if (!existing.isFile() || existing.nlink > 1) throw new Error('Unsupported destination')
    await access(target, constants.W_OK)
  }
  const temporary = join(dirname(target), `.beiye-${randomUUID()}.tmp`)
  const file = await open(temporary, 'wx', 0o600)
  try {
    try {
      await file.writeFile(content, 'utf8')
      if (existing && process.platform !== 'win32') await file.chmod(existing.mode & 0o777)
      await file.sync()
    } finally {
      await file.close()
    }
    if (expected !== undefined) {
      const current = await readOptional(target)
      if (current !== expected) throw new FileChangedError(current)
    }
    if (expected === null) {
      // An exclusive link prevents overwriting a file created after the check.
      await link(temporary, target)
    } else {
      await rename(temporary, target)
    }
  } finally {
    await unlink(temporary).catch(() => undefined)
  }
}
