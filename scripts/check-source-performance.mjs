import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function checkSourcePerformance(run, directory) {
  const measurements = []
  await run(() => {
    document.querySelector('#markdown-mode-btn').click()
    document.querySelector('#documents-tab').click()
  })
  for (const count of [100, 1000, 5000, 10000]) {
    const path = join(directory, `source-performance-${count}.md`)
    const lines = Array.from({ length: count }, (_, i) =>
      (i % 10 ? '' : '## ') + i + ' 北页工作区 Markdown 文档录入测试，写下最后一个字，看看效果如何。'
    )
    const original = lines.join('\n')
    await writeFile(path, original)
    assert.ok(await run(path => window.electronAPI.openFilePaths([path]), path))
    const sample = await run(async (count, length, tail) => {
      const get = selector => document.querySelector(selector)
      const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())))
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
      await wait(1300)
      const long = length >= 30_000
      const source = get('#source-editor')
      const root = get('#long-source.cm-editor')
      const editor = long ? root?.querySelector('.cm-content') : source
      const scroller = long ? root?.querySelector('.cm-scroller') : source
      const lastLine = () => [...editor.querySelectorAll('.cm-line')].at(-1)
      if (!editor?.clientHeight || !scroller?.clientHeight) throw Error('Missing visible source surface for ' + count)
      if (long) {
        if (!editor.isContentEditable) throw Error('CodeMirror is read-only')
        // Let the virtual viewport realize the final line before moving the
        // actual DOM selection. The first focus may restore a previous cursor.
        editor.focus({ preventScroll: true })
        await frame()
        for (let attempt = 0; attempt < 4; attempt++) {
          scroller.scrollTop = scroller.scrollHeight
          await frame()
          await frame()
          await frame()
          if (lastLine()?.textContent === tail) break
        }
        const line = lastLine()
        if (line?.textContent !== tail) throw Error('Last source line did not materialize for ' + count)
        const range = document.createRange()
        range.selectNodeContents(line)
        range.collapse(false)
        const selection = getSelection()
        selection.removeAllRanges()
        selection.addRange(range)
        editor.focus({ preventScroll: true })
        await frame()
        await frame()
        if (!lastLine()?.contains(selection.focusNode)) throw Error('CodeMirror cursor was not placed on the last line')
      } else {
        if (source.value.length !== length || !source.value.endsWith(tail)) throw Error('Unexpected textarea content')
        source.focus()
        source.setSelectionRange(source.value.length, source.value.length)
      }
      const durations = []
      for (let i = 0; i < 17; i++) {
        await frame()
        const start = performance.now()
        if (!document.execCommand('insertText', false, 't')) throw Error('input failed')
        const duration = (await frame()) - start
        if (i >= 2) durations.push(duration)
        await frame()
        await wait(35)
        const expected = tail + 't'.repeat(i + 1)
        if (long ? lastLine()?.textContent !== expected : !source.value.endsWith(expected)) {
          throw Error('Input did not append to the last line at iteration ' + (i + 1) + ' for ' + count)
        }
      }
      scroller.scrollTop = scroller.scrollHeight
      await frame()
      await frame()
      const labels = long
        ? [...root.querySelectorAll('.cm-lineNumbers .cm-gutterElement')].filter(el => getComputedStyle(el).visibility !== 'hidden')
        : [...document.querySelectorAll('#source-line-numbers span')]
      durations.sort((a, b) => a - b)
      const result = {
        count, surface: long ? 'CodeMirror' : 'textarea',
        median: Math.round(durations[7]), p95: Math.round(durations[14]),
        labels: labels.length, last: Number(labels.at(-1)?.innerText),
        measurements: get('#source-line-mirror').childElementCount
      }
      get('[data-shortcut-action="save"]').click()
      const deadline = performance.now() + 5000
      while (performance.now() < deadline) {
        const current = await window.electronAPI.getActiveDocument()
        if (!current.dirty && current.content.length === length + 17) return result
        await wait(25)
      }
      throw Error('Source edits were not saved for ' + count)
    }, count, original.length, lines.at(-1))
    assert.equal(await readFile(path, 'utf8'), original + 't'.repeat(17), '磁盘正文必须完整包含 17 次实际输入')
    measurements.push(sample)
  }
  console.table(measurements)
  for (const sample of measurements) {
    assert.equal(sample.last, sample.count)
    assert.ok(sample.labels < 90, '行号只渲染视区附近')
    assert.ok(sample.measurements <= Math.ceil(sample.count / 64) + 2)
  }
}
