import { useDeferredValue, useEffect, useState } from 'react'
import Markdown, { defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { Doc } from './documents'
import { dirName, openFile } from './tabs'

const plugins = [remarkGfm]
const resolve = (from: string, link: string): string => decodeURIComponent(new URL(link, `file://${dirName(from)}/`).pathname)
const isLocal = (link: string): boolean => !/^([a-z][a-z\d+.-]*:|#|\/\/)/i.test(link)

export function MarkdownPreview({ doc }: { doc: Doc }): React.JSX.Element {
  const [text, setText] = useState(doc.model.getValue())
  useEffect(() => {
    setText(doc.model.getValue())
    const l = doc.model.onDidChangeContent(() => setText(doc.model.getValue()))
    return () => l.dispose()
  }, [doc.model])
  const shown = useDeferredValue(text) // typing stays smooth in long files

  return (
    <div className="md preview">
      <Markdown
        remarkPlugins={plugins}
        urlTransform={(url, key) => (key === 'src' && isLocal(url) ? `file://${encodeURI(resolve(doc.path, url))}` : defaultUrlTransform(url))}
        components={{
          a: ({ node: _, href = '', ...p }) => (
            <a
              {...p}
              href={href}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => {
                if (href.startsWith('#')) return e.preventDefault()
                if (!isLocal(href)) return // opens in your browser
                e.preventDefault()
                openFile(resolve(doc.path, href))
              }}
            />
          )
        }}
      >
        {shown}
      </Markdown>
    </div>
  )
}
