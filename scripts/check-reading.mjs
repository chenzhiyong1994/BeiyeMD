import assert from 'node:assert/strict'

const languages = {
  'zh-CN': ['简体中文', '阅读设置', '排版', '源码', '只读', '纯白 纸白 雾蓝 灰绿 深灰 纯黑'],
  en: ['English', 'Reading settings', 'Preview', 'Source', 'Read only', 'White Paper Mist Sage Graphite Black'],
  'zh-TW': ['繁體中文', '閱讀設定', '排版', '原始碼', '唯讀', '純白 紙白 霧藍 灰綠 深灰 純黑']
}

export async function checkReading(run, target) {
  const { BrowserWindow, Menu } = await import('electron')
  const window = target ?? BrowserWindow.getAllWindows()[0]
  const size = window.getSize()
  const original = await run(() => ({
    language: document.documentElement.lang,
    theme: localStorage.getItem('beiyemd-theme') || 'light'
  }))
  const chooseLanguage = async language => {
    if (await run(() => document.documentElement.lang) === language) return
    const entry = Menu.getApplicationMenu().items.flatMap(item => item.submenu?.items ?? [])
      .find(item => item.label === languages[language][0])
    assert.ok(entry, `Language menu: ${language}`)
    entry.click()
    assert.equal(await run(async lang => {
      for (let i = 0; i < 90 && document.documentElement.lang !== lang; i++) await new Promise(requestAnimationFrame)
      return document.documentElement.lang
    }, language), language)
  }
  try {
    await checkReaderModes(run)
    for (const [width, height] of [[1180, 800], [720, 480]]) {
      window.setSize(width, height)
      for (const [language, [, title, preview, source, read, labels]] of Object.entries(languages)) {
        await chooseLanguage(language)
        const themeTitle = { 'zh-CN': '主题', en: 'Theme', 'zh-TW': '主題' }[language]
        const entries = Menu.getApplicationMenu().items.find(item => item.label === themeTitle)?.submenu?.items
        assert.equal(entries?.length, 6, `${language} · six themes in the native menu`)
        assert.ok(entries.some(item => item.label === labels.split(' ')[1]), `${language} · paper theme in the native menu`)
        const state = await run(async wide => {
          const q = selector => document.querySelector(selector)
          const frame = () => new Promise(requestAnimationFrame)
          for (let i = 0; i < 60 && (innerWidth > 1040) !== wide; i++) await frame()
          await frame()
          await frame()
          q('#reader-options').click()
          const options = [...document.querySelectorAll('.theme-options [data-theme]')]
          const names = options.map(option => option.getAttribute('aria-label')).join(' ')
          q('[data-flag=read]').click()
          const locked = q('#document-state').textContent
          q('[data-flag=read]').click()
          const papers = new Set()
          const failures = []
          const visible = element => {
            const rect = element.getBoundingClientRect()
            return rect.width > 0 && rect.height > 0 && rect.left >= -1 && rect.top >= -1 &&
              rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1 && getComputedStyle(element).visibility === 'visible'
          }
          for (const option of options) {
            const theme = option.dataset.theme
            option.click()
            const style = getComputedStyle(document.body)
            const paper = style.getPropertyValue('--paper').trim()
            papers.add(paper)
            if (!visible(option) || !paper || paper === style.getPropertyValue('--text').trim() ||
                !document.body.classList.contains('theme-' + theme) || localStorage.getItem('beiyemd-theme') !== theme ||
                option.getAttribute('aria-pressed') !== 'true' || document.querySelectorAll('[data-theme][aria-pressed=true]').length !== 1) {
              failures.push(theme)
            }
            for (const selector of ['#document-state', '#preview-mode-btn', '#markdown-mode-btn', '#reader-options',
              '#document-actions', '#editor', '.status-strip', '#document-word-count', '#quality-check-btn']) {
              if (!visible(q(selector))) failures.push(theme + ' ' + selector)
            }
          }
          q('#reader-options').click()
          return {
            wide: innerWidth > 1040, papers: papers.size, failures, locked, names,
            status: !!q('#document-state').textContent && !!q('#document-word-count').textContent,
            controls: ['#reader-options', '#preview-mode-btn', '#markdown-mode-btn'].map(id => q(id).getAttribute('aria-label'))
          }
        }, width > 1040)
        assert.deepEqual(state, {
          wide: width > 1040, papers: 6, failures: [], locked: read, names: labels, status: true, controls: [title, preview, source]
        }, `${language} · ${width}×${height} · ${JSON.stringify(state)}`)
      }
    }
    console.log('All six themes and three languages passed at wide and narrow window sizes')
  } finally {
    window.setSize(...size)
    await chooseLanguage(original.language)
    assert.equal(await run(theme => {
      const button = document.querySelector('#reader-options')
      if (document.querySelector('.reader-panel').hidden) button.click()
      document.querySelector('[data-theme="' + theme + '"]').click()
      button.click()
      return document.body.classList.contains('theme-' + theme)
    }, original.theme), true)
  }
}

async function checkReaderModes(run) {
  const result = await run(async () => {
    const q = selector => document.querySelector(selector)
    const click = selector => q(selector).click()
    const frame = () => new Promise(requestAnimationFrame)
    click('#preview-mode-btn')
    click('#reader-options')
    click('[data-theme=paper]')
    click('[data-flag=read]')
    const read = !q('#editor .ProseMirror').isContentEditable && q('#source-editor').readOnly
    const theme = document.body.classList.contains('theme-paper')
    click('[data-flag=read]')
    click('[data-reset]')
    click('#reader-options')
    click('#focus-mode')
    await frame()
    const focus = q('#file-panel').clientWidth === 0 && q('#editor').clientHeight === innerHeight
    click('.exit-focus')
    await frame()
    return [read, theme, focus, q('#editor .ProseMirror').isContentEditable,
      q('#document-state').clientWidth > 0, q('.status-strip').clientHeight > 0]
  })
  assert.deepEqual(result, [true, true, true, true, true, true])
  console.log('Read only, themes, focus, small-window status and editing restoration passed')
}
