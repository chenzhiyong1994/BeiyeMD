import { copyFile, lstat, mkdir, readFile, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { basename, extname, isAbsolute, join } from 'node:path'
import { transformMarkdownImages } from '../../shared/markdown-images'
import { normalizeMarkdownFileName } from '../application/document-names'
import { AssetFiles, imageMimeType, pathFromAssetUrl } from './asset-files'
import { atomicWrite } from './atomic-file'

export class MissingImageError extends Error {}

async function assertImage(path: string): Promise<void> {
  if (!imageMimeType(path) || !(await stat(path).catch(() => null))?.isFile()) throw new MissingImageError(path)
}

// The input is the allowlisted print tree. Only its canonical <img src="…">
// elements participate, never code samples, links, alt text, or remote URLs.
export async function embedLocalImages(html: string): Promise<string> {
  const pattern = /<img src="(beiye-asset:\/\/local\/[^"]+)"/gu
  const sources = new Map<string, string>()
  for (const [, url] of html.matchAll(pattern)) {
    if (sources.has(url)) continue
    const path = pathFromAssetUrl(url)
    if (!path) throw new MissingImageError(url)
    await assertImage(path)
    const bytes = await readFile(path)
    sources.set(url, `data:${imageMimeType(path)};base64,${bytes.toString('base64')}`)
  }
  return html.replace(pattern, (_, url: string) => `<img src="${sources.get(url)}"`)
}

async function newFolder(parent: string, stem: string): Promise<string> {
  for (let n = 1; ; n++) {
    const path = join(parent, n === 1 ? stem : `${stem} (${n})`)
    try {
      await mkdir(path)
      return path
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
}

// The original Markdown stays byte-for-byte intact outside local image paths.
// Repeated references share a copy, while identical basenames cannot collide.
export async function writeMarkdownBundle(parent: string, name: string, markdown: string, path: string | null): Promise<string> {
  const file = normalizeMarkdownFileName(basename(name)) ?? 'document.md'
  const stem = basename(file, extname(file)).replace(/[. ]+$/gu, '') || 'document'
  const resolver = new AssetFiles()
  const images = new Map<string, string>()
  const text = transformMarkdownImages(markdown, (url) => {
    if (/^(?:https?:|data:|blob:|\/\/|#)/iu.test(url)) return url
    if (!path && !isAbsolute(url) && !/^(?:file:|beiye-asset:)/iu.test(url)) throw new MissingImageError(url)
    const source = resolver.resolve(path ?? file, url.replace(/%(?![\da-f]{2})/giu, '%25'))
    if (!source) throw new MissingImageError(url)
    const image = images.get(source) ?? `image-${images.size + 1}${extname(source).toLowerCase()}`
    images.set(source, image)
    const suffix = url.search(/[?#]/u)
    return `assets/${image}${suffix === -1 ? '' : url.slice(suffix)}`
  })
  for (const image of images.keys()) await assertImage(image)
  const directory = await newFolder(parent, stem)
  const assets = join(directory, 'assets')
  const copied: string[] = []
  try {
    if (images.size) await mkdir(assets)
    for (const [source, image] of images) {
      const target = join(assets, image)
      await copyFile(source, target, constants.COPYFILE_EXCL)
      copied.push(target)
    }
    await writeFile(join(directory, file), text, { flag: 'wx' })
    return directory
  } catch (error) {
    for (const target of copied) await unlink(target).catch(() => undefined)
    await rmdir(assets).catch(() => undefined)
    await rmdir(directory).catch(() => undefined)
    throw error
  }
}

// Only honor the exact file the save dialog confirmed. In particular, don't
// overwrite Markdown typed in a PDF dialog or follow aliases to another file.
export async function exportTarget(path: string, extension: 'html' | 'png' | 'pdf'): Promise<(data: Uint8Array | string) => Promise<void>> {
  if (extname(path).toLowerCase() !== '.' + extension) throw new Error('Unexpected export extension')
  const inspect = () => lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  const before = await inspect()
  if (before && (!before.isFile() || before.nlink > 1)) throw new Error('Unsupported export target')
  return async (data) => {
    const current = await inspect()
    if (before?.ino !== current?.ino || before?.ctimeMs !== current?.ctimeMs || before?.size !== current?.size) {
      throw new Error('The export target changed')
    }
    await atomicWrite(path, data, before ? undefined : null)
  }
}
