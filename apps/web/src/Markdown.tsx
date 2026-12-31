import { isValidElement, memo, useState } from 'react'
import type { ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Check, Copy } from 'lucide-react'

function Code({ children }: { children?: ReactNode }) {
  const [expanded, setExpanded] = useState(false)
  const [copied, setCopied] = useState<boolean>()
  if (!isValidElement<{ className?: string; children?: string }>(children)) return <pre>{children}</pre>
  const language = children.props.className?.match(/language-(\S+)/)?.[1]
  const text = String(children.props.children ?? '').replace(/\n$/, '')
  const long = text.split('\n').length > 25
  return <div className="code-card">
    <div className="row justify-between gap-2">
      <span>{language || 'text'}</span>
      <button onClick={async () => {
        try { await navigator.clipboard.writeText(text); setCopied(true) }
        catch { setCopied(false) }
      }}>{copied ? <Check size={13}/> : <Copy size={13}/>}{copied ? '已复制' : copied === false ? '复制失败' : '复制'}</button>
    </div>
    <pre className={long && !expanded ? 'short-code' : ''}>{children}</pre>
    {long && <button onClick={() => setExpanded(!expanded)}>{expanded ? '收起代码' : '展开代码'}</button>}
  </div>
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const [raw, setRaw] = useState(false)
  return <div className="markdown">
    {raw ? <pre className="raw">{text}</pre> :
      <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={{
        pre: Code,
        table: ({ children }) => <div className="table-scroll"><table>{children}</table></div>,
        // A local transcript must not beacon to remote image URLs.
        img: ({ alt }) => <span>{alt}</span>,
        a: ({ href, children }) => href && /^https?:\/\//i.test(href)
          ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>
      }}>{text}</ReactMarkdown>}
    <button className="raw-toggle" onClick={() => setRaw(!raw)}>{raw ? 'Markdown' : '原始文本'}</button>
  </div>
})
