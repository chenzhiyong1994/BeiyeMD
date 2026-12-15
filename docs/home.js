(() => {
  const defaultLanguage = 'zh'
  const storageKey = 'beiyemd-home-language'
  const supportedLanguages = new Set(['en', 'zh'])
  const languageDetails = {
    en: {
      htmlLanguage: 'en',
      title: 'BeiyeMD · Open Markdown. Start writing.',
      description: 'Write on the formatted page or switch to Markdown source. Compare local files and recover drafts. Free and open source for Windows and macOS.'
    },
    zh: {
      htmlLanguage: 'zh-CN',
      title: '北页 BeiyeMD · Markdown，打开就能写。',
      description: '直接在排版好的页面上写 Markdown，随时切回源码。对照两份文档，找回未保存的草稿。支持 Windows 和 macOS，免费开源。'
    }
  }

  const readStoredLanguage = () => {
    try {
      return window.localStorage.getItem(storageKey)
    } catch {
      return null
    }
  }

  const writeStoredLanguage = (language) => {
    try {
      window.localStorage.setItem(storageKey, language)
    } catch {
      // The language switch still works when storage is unavailable.
    }
  }

  const requestedLanguage = new URLSearchParams(window.location.search).get('lang')
  const storedLanguage = readStoredLanguage()
  const initialLanguage = supportedLanguages.has(requestedLanguage)
    ? requestedLanguage
    : supportedLanguages.has(storedLanguage)
      ? storedLanguage
      : defaultLanguage

  const setLanguage = (language, { persist = true, updateUrl = true } = {}) => {
    if (!supportedLanguages.has(language)) return

    const details = languageDetails[language]
    document.documentElement.dataset.language = language
    document.documentElement.lang = details.htmlLanguage
    document.title = details.title
    document.querySelector('meta[name="description"]')?.setAttribute('content', details.description)
    document.querySelector('meta[property="og:title"]')?.setAttribute('content', details.title)
    document.querySelector('meta[property="og:description"]')?.setAttribute('content', details.description)

    for (const element of document.querySelectorAll('[data-label-en]')) {
      element.setAttribute('aria-label', element.getAttribute(`data-label-${language}`))
    }
    for (const element of document.querySelectorAll('[data-alt-en]')) {
      element.setAttribute('alt', element.getAttribute(`data-alt-${language}`))
    }

    for (const button of document.querySelectorAll('[data-language-option]')) {
      const active = button.dataset.languageOption === language
      button.setAttribute('aria-pressed', String(active))
    }

    if (persist) writeStoredLanguage(language)

    if (updateUrl) {
      const url = new URL(window.location.href)
      url.searchParams.set('lang', language)
      window.history.replaceState({}, '', url)
    }
  }

  for (const button of document.querySelectorAll('[data-language-option]')) {
    button.addEventListener('click', () => setLanguage(button.dataset.languageOption))
  }

  const demoModes = Array.from(document.querySelectorAll('[data-mode]'))
  const task = document.getElementById('trail-task')
  task.addEventListener('change', () => {
    for (const mark of document.querySelectorAll('[data-task-mark]')) {
      mark.textContent = task.checked ? 'x' : ' '
    }
  })
  const showDemo = (selected) => {
    for (const button of demoModes) {
      const active = selected === button
      button.setAttribute('aria-pressed', String(active))
      document.getElementById(button.getAttribute('aria-controls')).hidden = !active
    }
  }
  for (const [index, button] of demoModes.entries()) {
    button.addEventListener('click', () => showDemo(button))
    button.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
      event.preventDefault()
      const offset = event.key === 'ArrowLeft' ? -1 : 1
      const next = demoModes[(index + offset + demoModes.length) % demoModes.length]
      showDemo(next)
      next.focus()
    })
  }

  setLanguage(initialLanguage, { persist: false, updateUrl: false })
})()
