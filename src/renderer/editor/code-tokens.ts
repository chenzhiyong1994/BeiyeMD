export const languages = {
  javascript: 'JavaScript', typescript: 'TypeScript', json: 'JSON', python: 'Python', sql: 'SQL', bash: 'Bash',
  html: 'HTML', css: 'CSS', go: 'Go', rust: 'Rust', java: 'Java', cpp: 'C++', yaml: 'YAML'
} as const

const aliases: Record<string, string> = {
  js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', sh: 'bash', shell: 'bash',
  py: 'python', yml: 'yaml', rs: 'rust', xml: 'html', 'c++': 'cpp', c: 'cpp'
}

const keywords = new Set((
  'as async await break case catch class const continue default defer def del do elif else enum except export extends false finally ' +
  'fn for from func function if implements import in instanceof interface let match mut new none null of package pass private ' +
  'protected pub public raise return self static struct super switch this throw true try type typeof undefined var void while with yield ' +
  'select update delete insert into values where order by group having distinct count sum and or not like is join on inner outer left ' +
  'right asc desc limit union create table set primary key use cast alter index then end fi echo done local'
).split(' '))

export interface CodeToken {
  start: number
  end: number
  type: 'keyword' | 'string' | 'number' | 'comment' | 'name'
}

// Only add inline decorations. Highlighting must never mutate the code or run
// embedded markup. Fall back to plain text for large blocks and unknown modes.
export function codeTokens(code: string, language: string): CodeToken[] {
  const supplied = language.toLowerCase()
  const mode = Object.hasOwn(aliases, supplied) ? aliases[supplied] : supplied
  if (!Object.hasOwn(languages, mode) || code.length > 48_000) return []
  const tokens: CodeToken[] = []
  const lineComment = ['python', 'bash', 'yaml'].includes(mode) ? '#' : mode === 'sql' ? '--' : '//'
  const token = /[A-Za-z_$][\w$]*|\b(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?(?:[Ee][-+]?\d+)?)|["'`]|\/\*|<!--|--|\/\/|#/gu
  let match: RegExpExecArray | null
  while ((match = token.exec(code))) {
    if (tokens.length >= 3200) return []
    const word = match[0]
    const start = match.index
    let type: CodeToken['type']
    if (word === lineComment && mode !== 'json' && mode !== 'html') {
      const end = code.indexOf('\n', token.lastIndex)
      token.lastIndex = end < 0 ? code.length : end
      type = 'comment'
    } else if ((word === '/*' && lineComment === '//') || (word === '<!--' && mode === 'html')) {
      const close = word === '/*' ? '*/' : '-->'
      const end = code.indexOf(close, token.lastIndex)
      token.lastIndex = end < 0 ? code.length : end + close.length
      type = 'comment'
    } else if (word === '"' || word === "'" || word === '`') {
      while (token.lastIndex < code.length) {
        const ch = code[token.lastIndex++]
        if (ch === '\\' && token.lastIndex < code.length) token.lastIndex++
        else if (ch === word || (ch === '\n' && word !== '`')) break
      }
      type = /^\s*:/u.test(code.slice(token.lastIndex, token.lastIndex + 12)) ? 'name' : 'string'
    } else if (/^\d/u.test(word)) type = 'number'
    else if (keywords.has(word.toLowerCase())) type = 'keyword'
    else if (code[token.lastIndex] === '(' || code[token.lastIndex] === ':' ||
      (mode === 'html' && (code[start - 1] === '<' || code[start - 1] === '/'))) type = 'name'
    else continue
    tokens.push({ start, end: token.lastIndex, type })
  }
  return tokens
}
