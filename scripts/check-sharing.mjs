import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function checkSharing(run, directory, dialog, clipboard) {
  const path = join(directory, 'deliver.md')
  const image = '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><circle cx="25" cy="25" r="20" fill="#de5935"/></svg>'
  await writeFile(join(directory, 'test.svg'), image)
  await writeFile(path, '# 交付\n\n![测试](test.svg)\n\n' + '段落 mixed paragraph\n\n'.repeat(50) + 'END-OF-ARTICLE')
  await run(async path => {
    document.querySelector('#preview-mode-btn').click()
    await window.electronAPI.openFilePaths([path])
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
  }, path)
  const save = dialog.showSaveDialog
  const choose = dialog.showOpenDialog
  const write = clipboard.write
  const writes = []
  try {
    // Inspect Electron's real ClipboardItem without replacing the user's clipboard.
    clipboard.write = async items => { writes.push(items) }
    dialog.showSaveDialog = async (_, { defaultPath }) => ({ canceled: false, filePath: join(directory, defaultPath) })
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] })
    for (const kind of ['html', 'png', 'bundle', 'rich-text']) {
      assert.equal(await run(kind => window.electronAPI.shareDocument(kind), kind), 'success', kind)
    }
    assert.equal(writes.length, 1)
    assert.equal(writes[0].length, 1)
    const [item] = writes[0]
    const text = await (await item.getType('text/plain')).text()
    const richHtml = await (await item.getType('text/html')).text()
    assert.ok(text.includes('END-OF-ARTICLE') && richHtml.includes('<h1'))
    assert.ok(richHtml.includes('data:image/svg+xml;base64,'))
    const html = await readFile(join(directory, 'deliver.html'), 'utf8')
    assert.ok(html.includes('END-OF-ARTICLE') && html.includes('data:image/svg+xml;base64,'))
    assert.doesNotMatch(html, /beiye-asset:\/\/local|find-replace-panel|<script/iu)
    const png = await readFile(join(directory, 'deliver.png'))
    assert.ok(png.readUInt32BE(20) > 1800)
    assert.ok((await readFile(join(directory, 'deliver', 'deliver.md'), 'utf8')).includes('assets/image-1.svg'))
    assert.equal(await readFile(join(directory, 'deliver', 'assets', 'image-1.svg'), 'utf8'), image)
  } finally {
    dialog.showOpenDialog = choose
    dialog.showSaveDialog = save
    clipboard.write = write
  }
  console.log('HTML, PNG, portable Markdown bundle and rich text payload passed')
}
