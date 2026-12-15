import { countMarkdownWords } from './workspace-model'

self.onmessage = ({ data }: MessageEvent<{ markdown: string; revision: number }>) => {
  self.postMessage({ count: countMarkdownWords(data.markdown), revision: data.revision })
}
