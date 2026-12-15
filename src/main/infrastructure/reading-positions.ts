import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { atomicWrite } from './atomic-file'
import type { ReadingPosition } from '../../shared/contracts'

function keyFor(path: string): string {
  const normalized = resolve(path)
  return createHash('sha256').update(process.platform === 'win32' ? normalized.toLowerCase() : normalized).digest('hex')
}

function validPosition(value?: ReadingPosition): value is ReadingPosition {
  return Boolean(value && [value.cursorRatio, value.scrollRatio].every((n) => Number.isFinite(n) && n >= 0 && n <= 1))
}

export class ReadingPositions {
  enabled = false
  private readonly entries = new Map<string, ReadingPosition>()
  private timer: NodeJS.Timeout | undefined
  private dirty = false
  private writing = Promise.resolve()

  constructor(private readonly path: string, private readonly onError: (error: unknown) => void) {}

  async load(): Promise<void> {
    try {
      const data = JSON.parse(await readFile(this.path, 'utf8'))
      this.enabled = data.enabled === true
      if (!this.enabled || !Array.isArray(data.positions)) return
      for (const [key, value] of data.positions.slice(-200)) {
        if (/^[a-f0-9]{64}$/u.test(key) && validPosition(value)) this.entries.set(key, value)
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.onError(error)
    }
  }

  async setEnabled(enabled: boolean): Promise<void> {
    this.enabled = enabled
    if (!enabled) this.entries.clear()
    this.dirty = true
    await this.flush()
  }

  get(path: string | null): ReadingPosition | undefined {
    return this.enabled && path ? this.entries.get(keyFor(path)) : undefined
  }

  remember(path: string | null, position: ReadingPosition): void {
    if (!this.enabled || !path || !validPosition(position)) return
    const key = keyFor(path)
    this.entries.delete(key)
    this.entries.set(key, { cursorRatio: position.cursorRatio, scrollRatio: position.scrollRatio })
    if (this.entries.size > 200) this.entries.delete(this.entries.keys().next().value!)
    this.dirty = true
    this.timer ??= setTimeout(() => void this.flush().catch(this.onError), 1000)
  }

  async flush(): Promise<void> {
    clearTimeout(this.timer)
    this.timer = undefined
    if (!this.dirty) return this.writing
    this.dirty = false
    const data = JSON.stringify({ enabled: this.enabled, positions: [...this.entries] })
    this.writing = this.writing.catch(() => undefined).then(() => atomicWrite(this.path, data))
    await this.writing
  }
}
