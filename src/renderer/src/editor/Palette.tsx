import { useEffect, useMemo, useRef, useState } from 'react'
import type { SearchHit } from '../../../shared/editor'
import { api, showPalette, toast, type PaletteState } from '../store'
import { baseName, dirName, openFile } from './tabs'

const MAX_SHOWN = 200

/** Letters must appear in order. Higher is better: file name matches, starts of words and runs count for more. */
function score(path: string, query: string): number {
  const lower = path.toLowerCase()
  const nameAt = path.lastIndexOf('/') + 1
  const inName = lower.indexOf(query, nameAt)
  if (inName >= 0) return 1000 - (inName - nameAt) * 5 - path.length / 10
  let total = 0
  let at = -1
  for (const c of query) {
    const next = lower.indexOf(c, at + 1)
    if (next < 0) return -Infinity
    total += next === at + 1 ? 6 : /[/_.\- ]/.test(path[next - 1] ?? '/') ? 5 : 0
    if (next >= nameAt) total += 2
    at = next
  }
  return total - path.length / 10
}

export function Palette({ mode, dir }: PaletteState): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [files, setFiles] = useState<string[]>()
  const [hits, setHits] = useState<SearchHit[]>()
  const [selected, setSelected] = useState(0)
  const dialog = useRef<HTMLDialogElement>(null)
  const list = useRef<HTMLUListElement>(null)

  useEffect(() => dialog.current?.showModal(), [])
  useEffect(() => {
    if (mode === 'files') api.findFiles(dir).then(setFiles, (e) => (setFiles([]), toast(String(e.message ?? e))))
  }, [mode, dir])
  useEffect(() => {
    if (mode !== 'text') return
    setHits(undefined)
    if (query.length < 2) return
    let stale = false
    const timer = setTimeout(() => {
      api.searchText(dir, query).then(
        (h) => !stale && setHits(h),
        () => !stale && (setHits([]), toast('The search took too long. Try a smaller folder.'))
      )
    }, 200)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [mode, dir, query])

  const results = useMemo((): SearchHit[] => {
    if (mode === 'text') return hits ?? []
    const q = query.toLowerCase().replaceAll(' ', '')
    const relative = (files ?? []).map((path) => ({ path, score: q ? score(path.slice(dir.length + 1), q) : -path.length }))
    return relative.filter((f) => f.score > -Infinity).sort((a, b) => b.score - a.score).slice(0, MAX_SHOWN).map(({ path }) => ({ path, line: 0, column: 0, text: '' }))
  }, [mode, files, hits, query, dir])

  useEffect(() => setSelected(0), [results])
  useEffect(() => list.current?.children[selected]?.scrollIntoView({ block: 'nearest' }), [selected])

  const choose = (h: SearchHit | undefined, beside: boolean): void => {
    if (!h) return
    showPalette()
    openFile(h.path, { beside, at: h.line ? h : undefined })
  }
  const where = (p: string): string => dirName(p).slice(dir.length + 1)
  const waiting = mode === 'files' ? !files : query.length > 1 && !hits

  return (
    <dialog ref={dialog} className="palette" aria-label={mode === 'files' ? 'Open a file' : 'Search in files'} onClose={() => showPalette()} onClick={(e) => e.target === dialog.current && showPalette()}>
      <input
        autoFocus
        value={query}
        placeholder={mode === 'files' ? `Open a file in ${baseName(dir)}` : `Search for text in ${baseName(dir)}`}
        aria-label={mode === 'files' ? 'File name' : 'Text to find'}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setSelected((s) => Math.min(s + 1, results.length - 1))
          else if (e.key === 'ArrowUp') setSelected((s) => Math.max(s - 1, 0))
          else if (e.key === 'Enter') choose(results[selected], e.ctrlKey)
          else return
          e.preventDefault()
        }}
      />
      <ul ref={list}>
        {results.map((h, i) => (
          <li key={`${h.path}:${h.line}:${i}`}>
            <button tabIndex={-1} className={i === selected ? 'selected' : ''} title={h.path} onClick={(e) => choose(h, e.ctrlKey)}>
              {h.line ? <code>{h.text.trim()}</code> : <span>{baseName(h.path)}</span>}
              <span className="muted">{h.line ? `${h.path.slice(dir.length + 1)}:${h.line}` : where(h.path)}</span>
            </button>
          </li>
        ))}
      </ul>
      {!results.length && (waiting || query.length > 1) && <p className="muted pad">{waiting ? 'Looking…' : 'Nothing found.'}</p>}
    </dialog>
  )
}
