import { analyzeMarkdown } from './markdown-quality'

self.onmessage = ({ data }) => {
  self.postMessage({ version: data.version, issues: analyzeMarkdown(data.markdown, data.language, data.assetStatus) })
}
