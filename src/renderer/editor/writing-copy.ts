import type { Language } from '../../shared/contracts'

const labels = {
  'zh-CN': {
    format: '选中文字的格式', strong: '加粗', emphasis: '斜体', strike_through: '删除线', highlight: '高亮', inlineCode: '行内代码',
    link: '链接', unlink: '移除链接', clear: '清除格式', address: '链接地址', confirm: '确定', cancel: '取消', invalid: '请填写网址、相对路径或文内锚点',
    insert: '插入内容', heading: '标题', bullet: '无序列表', ordered: '有序列表', task: '待办事项', quote: '引用', divider: '分割线',
    image: '图片', table: '表格', code: '代码块', formula: '公式', plain: '粘贴为纯文本', markdown: '按 Markdown 粘贴',
    pasteFailed: '无法读取剪贴板，请使用系统粘贴', imageFailed: '图片未能插入', otherDocument: '已切换文档或位置，未插入内容',
    menuHint: '↑ ↓ 选择   Enter 插入   Esc 关闭', shortcuts: '快捷键'
  },
  en: {
    format: 'Text formatting', strong: 'Bold', emphasis: 'Italic', strike_through: 'Strikethrough', highlight: 'Highlight', inlineCode: 'Inline code',
    link: 'Link', unlink: 'Remove link', clear: 'Clear formatting', address: 'Link destination', confirm: 'Apply', cancel: 'Cancel', invalid: 'Enter a URL, relative path or anchor',
    insert: 'Insert', heading: 'Heading', bullet: 'Bullet list', ordered: 'Numbered list', task: 'Task list', quote: 'Quote', divider: 'Divider',
    image: 'Image', table: 'Table', code: 'Code block', formula: 'Formula', plain: 'Paste as plain text', markdown: 'Paste as Markdown',
    pasteFailed: 'Cannot read the clipboard. Use system paste.', imageFailed: 'Could not insert image', otherDocument: 'Document or cursor changed. Nothing inserted.',
    menuHint: '↑ ↓ Choose   Enter Insert   Esc Close', shortcuts: 'Shortcuts'
  },
  'zh-TW': {
    format: '所選文字的格式', strong: '粗體', emphasis: '斜體', strike_through: '刪除線', highlight: '醒目提示', inlineCode: '行內程式碼',
    link: '連結', unlink: '移除連結', clear: '清除格式', address: '連結位址', confirm: '確定', cancel: '取消', invalid: '請填寫網址、相對路徑或文件內錨點',
    insert: '插入內容', heading: '標題', bullet: '項目符號清單', ordered: '編號清單', task: '待辦事項', quote: '引用', divider: '分隔線',
    image: '圖片', table: '表格', code: '程式碼區塊', formula: '公式', plain: '貼上為純文字', markdown: '以 Markdown 貼上',
    pasteFailed: '無法讀取剪貼簿，請使用系統貼上', imageFailed: '無法插入圖片', otherDocument: '已切換文件或位置，未插入內容',
    menuHint: '↑ ↓ 選擇   Enter 插入   Esc 關閉', shortcuts: '快速鍵'
  }
}

export const writingCopy = (language: Language) => labels[language]
