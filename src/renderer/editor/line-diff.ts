export interface LineChange {
  kind: 'added' | 'removed' | 'modified'
  beforeLine: number
  afterLine: number
  before: string[]
  after: string[]
}

type Match = [number, number]

// A bounded LCS handles repeated Markdown lines. For large gaps, find lines
// unique in both documents and keep the longest ordered set as anchors.
function anchors(a: string[], b: string[], start: number, aEnd: number, bEnd: number): Match[] {
  const unique = (lines: string[], end: number) => {
    const map = new Map<string, number>()
    for (let i = start; i < end; i++) map.set(lines[i], map.has(lines[i]) ? -1 : i)
    return map
  }
  const left = unique(a, aEnd)
  const right = unique(b, bEnd)
  const tails: Match[] = []
  const previous = new Map<Match, Match | undefined>()
  for (const [line, i] of left) {
    const j = right.get(line)
    if (i < 0 || j == null || j < 0) continue
    let low = 0
    let high = tails.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if (tails[middle][1] < j) low = middle + 1
      else high = middle
    }
    const pair: Match = [i, j]
    previous.set(pair, tails[low - 1])
    tails[low] = pair
  }
  const result: Match[] = []
  for (let pair = tails.at(-1); pair; pair = previous.get(pair)) result.push(pair)
  return result.reverse()
}

export function diffLines(previous: string, current: string): LineChange[] {
  if (previous === current) return []
  const split = (value: string) => value ? value.split(/\r\n?|\n/u) : []
  const a = split(previous)
  const b = split(current)
  const changes: LineChange[] = []
  let start = 0
  let aEnd = a.length
  let bEnd = b.length
  while (start < aEnd && a[start] === b[start]) start++
  while (aEnd > start && bEnd > start && a[aEnd - 1] === b[bEnd - 1]) { aEnd--; bEnd-- }

  function add(i: number, j: number, x: number, y: number): void {
    if (i === x && j === y) return
    changes.push({
      kind: i === x ? 'added' : j === y ? 'removed' : 'modified',
      beforeLine: i + 1, afterLine: j + 1,
      before: a.slice(i, x), after: b.slice(j, y)
    })
  }

  // If a completely different or highly repetitive file exhausts this budget,
  // show the remaining changed block intact rather than allocating a huge matrix.
  let budget = 500_000
  function compare(i: number, j: number, x: number, y: number): void {
    while (i < x && j < y && a[i] === b[j]) { i++; j++ }
    while (i < x && j < y && a[x - 1] === b[y - 1]) { x--; y-- }
    const width = y - j + 1
    const cells = (x - i + 1) * width
    if (i === x || j === y || cells > budget) return add(i, j, x, y)
    budget -= cells
    const matrix = new Uint16Array(cells)
    const at = (row: number, column: number) => (row - i) * width + column - j
    for (let row = x - 1; row >= i; row--) {
      for (let column = y - 1; column >= j; column--) {
        const index = at(row, column)
        matrix[index] = a[row] === b[column] ? matrix[index + width + 1] + 1
          : Math.max(matrix[index + width], matrix[index + 1])
      }
    }
    let from = i
    let to = j
    let row = i
    let column = j
    while (row < x && column < y) {
      const index = at(row, column)
      if (a[row] === b[column]) {
        add(from, to, row, column)
        from = ++row
        to = ++column
      } else if (matrix[index + width] >= matrix[index + 1]) row++
      else column++
    }
    add(from, to, x, y)
  }
  let i = start
  let j = start
  if (aEnd > start && bEnd > start && (aEnd - start + 1) * (bEnd - start + 1) > budget) {
    for (const [x, y] of anchors(a, b, start, aEnd, bEnd)) {
      compare(i, j, x, y)
      i = x + 1
      j = y + 1
    }
  }
  compare(i, j, aEnd, bEnd)
  return changes
}
