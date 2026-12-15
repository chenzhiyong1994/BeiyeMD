export type ImageAlignment = 'left' | 'center' | 'right'

export interface ImageLayout {
  width: string | null
  align: ImageAlignment
}

const CURRENT_IMAGE_PREFIX = 'beiye:image;'
const LEGACY_IMAGE_PREFIX = 'beiye-image:'
const COLUMN_MARKER = /^<!--\s*beiye:columns=([\d,\s]+)\s*-->\s*$/u
const LEGACY_COLUMN_MARKER = /^<!--\s*beiyemd:table-widths=([\d,\s]+)\s*-->\s*$/u

export function decodeImageLayout(title: string | null | undefined): ImageLayout {
  const legacyPercent = title?.match(/^beiye-width:(50|75|100)$/u)?.[1]
  if (legacyPercent) {
    return { width: legacyPercent === '100' ? null : `${legacyPercent}%`, align: 'center' }
  }

  const payload = title?.startsWith(CURRENT_IMAGE_PREFIX)
    ? title.slice(CURRENT_IMAGE_PREFIX.length)
    : title?.startsWith(LEGACY_IMAGE_PREFIX) ? title.slice(LEGACY_IMAGE_PREFIX.length) : null
  if (!payload) return { width: null, align: 'center' }

  const fields = new Map(payload.split(';').map((field) => field.split('=', 2) as [string, string]))
  const width = fields.get('width')
  const align = fields.get('align')
  return {
    width: width && /^(?:\d+(?:\.\d+)?px|(?:50|75)%)$/u.test(width) ? width : null,
    align: align === 'left' || align === 'right' ? align : 'center'
  }
}

export function encodeImageLayout(layout: ImageLayout): string | null {
  if (!layout.width && layout.align === 'center') return null
  return `${CURRENT_IMAGE_PREFIX}width=${layout.width ?? 'auto'};align=${layout.align}`
}

export function stripTableColumnWidths(markdown: string): { markdown: string; widths: number[][] } {
  if (!markdown.includes('beiye:columns=') && !markdown.includes('beiyemd:table-widths=')) return { markdown, widths: [] }
  const lines = markdown.split('\n')
  const widths: number[][] = []
  const markers = new Set<number>()
  for (const index of tableHeaders(lines)) {
    let previous = index - 1
    while (previous >= 0 && !lines[previous].trim()) previous--
    const line = lines[previous] ?? ''
    const marker = line.match(COLUMN_MARKER) ?? line.match(LEGACY_COLUMN_MARKER)
    if (marker) markers.add(previous)
    // Keep a slot for every unscaled table. Omitting one shifts all later widths.
    widths.push(marker ? parseWidths(marker[1]) : [])
  }
  if (!markers.size) return { markdown, widths: [] }
  return { markdown: lines.filter((_, index) => !markers.has(index)).join('\n'), widths }
}

export function injectTableColumnWidths(markdown: string, tables: readonly number[][]): string {
  if (!tables.some((widths) => widths.some((width) => width > 0))) return markdown
  const lines = markdown.split('\n')
  let tableIndex = 0
  for (const index of tableHeaders(lines)) {
    const widths = tables[tableIndex++] ?? []
    if (widths.some((width) => width > 0)) lines[index] = `<!-- beiye:columns=${widths.join(',')} -->\n${lines[index]}`
  }
  return lines.join('\n')
}

function* tableHeaders(lines: readonly string[]): Generator<number> {
  let fence = ''
  for (let index = 0; index + 1 < lines.length; index++) {
    const marker = lines[index].match(/^\s*(`{3,}|~{3,})(.*)\r?$/u)
    if (marker) {
      if (!fence) fence = marker[1]
      else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = ''
      continue
    }
    if (!fence && lines[index].includes('|') && isTableDelimiter(lines[index + 1])) yield index
  }
}

function parseWidths(value: string): number[] {
  return value
    .split(',')
    .map((part) => Number.parseInt(part.trim(), 10))
    .filter((width) => Number.isFinite(width) && width >= 0)
}

function isTableDelimiter(line: string): boolean {
  if (!line.includes('|')) return false
  const cells = line.trim().replace(/^\||\|$/gu, '').split('|')
  return cells.every((cell) => /^\s*:?-+:?\s*$/u.test(cell))
}
