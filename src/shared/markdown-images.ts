export function transformMarkdownImages(markdown: string, transform: (source: string, wrapped: boolean) => string): string {
  if (!markdown.includes('![')) return markdown
  let fence = ''
  return markdown.split('\n').map((line) => {
    const marker = line.match(/^\s*(`{3,}|~{3,})(.*)\r?$/u)
    if (marker) {
      if (!fence) fence = marker[1]
      else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = ''
      return line
    }
    if (fence || !line.includes('![')) return line
    const token = /(?<!\\)(`+|!\[(?:\\.|[^\]\\])*\]\()/gu
    let output = ''
    let cursor = 0
    let match: RegExpExecArray | null
    while ((match = token.exec(line))) {
      if (match[0].startsWith('`')) {
        const close = line.indexOf(match[0], token.lastIndex)
        if (close >= 0) token.lastIndex = close + match[0].length
        continue
      }
      const wrapped = line[token.lastIndex] === '<'
      const start = token.lastIndex + Number(wrapped)
      let end = start
      let depth = 0
      for (; end < line.length; end++) {
        const char = line[end]
        if (wrapped) {
          if (char === '>') break
        } else if (char === '(') depth++
        else if (char === ')' && depth > 0) depth--
        else if (char === ')' || /\s/u.test(char)) break
      }
      if (end === start || end === line.length || !line.includes(')', end)) continue
      output += line.slice(cursor, start) + transform(line.slice(start, end), wrapped)
      cursor = token.lastIndex = end
    }
    return output + line.slice(cursor)
  }).join('\n')
}
