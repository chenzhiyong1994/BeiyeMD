import { transformMarkdownImages } from '../../shared/markdown-images'

function splitPath(value: string): string[] {
  return value.replace(/\\/g, '/').split('/').filter(Boolean)
}

function documentDirectory(documentPath: string): string {
  const normalized = documentPath.replace(/\\/g, '/')
  return normalized.slice(0, Math.max(0, normalized.lastIndexOf('/')))
}

function relativePath(fromDirectory: string, targetPath: string): string {
  const from = splitPath(fromDirectory)
  const target = splitPath(targetPath)
  const insensitive = /^[A-Za-z]:/.test(from[0] ?? '') && /^[A-Za-z]:/.test(target[0] ?? '')
  let common = 0
  while (common < from.length && common < target.length) {
    const left = insensitive ? from[common].toLocaleLowerCase() : from[common]
    const right = insensitive ? target[common].toLocaleLowerCase() : target[common]
    if (left !== right) break
    common += 1
  }
  if (common === 0 && insensitive) return targetPath.replace(/\\/g, '/')
  const result = [...Array.from({ length: from.length - common }, () => '..'), ...target.slice(common)].join('/')
  return result || '.'
}

function assetUrlFromPath(path: string): string {
  const encoded = encodeURIComponent(path.replace(/\\/g, '/')).replaceAll('(', '%28').replaceAll(')', '%29')
  return `beiye-asset://local/${encoded}`
}

function decodePath(path: string): string {
  try {
    return decodeURIComponent(path.replace(/%(?![\da-f]{2})/giu, '%25'))
  } catch {
    // A literal percent in a filename must not prevent opening the document.
    return path
  }
}

function pathFromLocalUrl(source: string): string | null {
  try {
    const url = new URL(source)
    if (url.protocol === 'beiye-asset:') return decodeURIComponent(url.pathname.slice(1))
    if (url.protocol !== 'file:') return null
    let pathname = decodeURIComponent(url.pathname)
    if (/^\/[A-Za-z]:/.test(pathname)) pathname = pathname.slice(1)
    return pathname
  } catch {
    return null
  }
}

export function resolveMarkdownImagePaths(markdown: string, documentPath: string | null | undefined): string {
  if (!documentPath) return markdown
  const directory = documentDirectory(documentPath)
  return transformMarkdownImages(markdown, (source) => {
    if (/^(?:https?:|data:|blob:|file:|beiye-asset:|\/\/|#)/i.test(source)) return source
    const pathPart = source.split(/[?#]/u, 1)[0]
    const path = decodePath(pathPart)
    const absolute = /^(?:[a-z]:[\\/]|\/)/iu.test(path) ? path : directory + '/' + path
    return assetUrlFromPath(absolute) + source.slice(pathPart.length)
  })
}

export function makeMarkdownImagePathsPortable(markdown: string, documentPath: string | null | undefined): string {
  if (!documentPath) return markdown
  const directory = documentDirectory(documentPath)
  return transformMarkdownImages(markdown, (source, wrapped) => {
    if (!/^(?:file:|beiye-asset:)/i.test(source)) return source
    const filePath = pathFromLocalUrl(source)
    if (!filePath) return source
    const suffixIndex = source.search(/[?#]/u)
    const suffix = suffixIndex < 0 ? '' : source.slice(suffixIndex)
    const path = relativePath(directory, filePath)
      .replace(wrapped ? /[%?#<>]/gu : /[%?#<>\s]/gu, (char) => encodeURIComponent(char))
    return path + suffix
  })
}

export function extractLocalImageSources(markdown: string): string[] {
  const sources: string[] = []
  transformMarkdownImages(markdown, (source) => {
    if (!/^(?:https?:|data:|blob:)/i.test(source)) sources.push(source)
    return source
  })
  return [...new Set(sources)]
}
