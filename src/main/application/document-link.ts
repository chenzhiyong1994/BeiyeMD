import { dirname, extname, isAbsolute, resolve } from 'node:path'
import { MARKDOWN_EXTENSIONS } from './document-names'

export interface DocumentLink {
  path: string | null
  anchor: string
}

export function resolveDocumentLink(source: string | null, href: string): DocumentLink | null {
  if (typeof href !== 'string' || !href.trim()) return null
  try {
    const value = href.trim()
    const hash = value.indexOf('#')
    const anchor = hash < 0 ? '' : decodeURIComponent(value.slice(hash + 1))
    if (hash === 0) return { path: source, anchor }
    const target = decodeURIComponent((hash < 0 ? value : value.slice(0, hash)).split('?', 1)[0])
    if (!source || !target || isAbsolute(target) || /^[\\/]/u.test(target) ||
        /[:\u0000-\u001f]/u.test(target) || !MARKDOWN_EXTENSIONS.has(extname(target).toLowerCase())) return null
    return { path: resolve(dirname(source), target), anchor }
  } catch {
    return null
  }
}
