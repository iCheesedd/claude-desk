import { useEffect, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { Divider } from '../Divider'
import { PaneBar } from '../PaneBar'
import { NORMAL_WIDTHS, setWidths, SMALLEST, useWidths } from '../panels'
import { agentOf, api, attempt, useStore, type EditorTab, type Pane, type TabView } from '../store'
import { CodeView, type Cursor } from './CodeView'
import { DiffView } from './DiffView'
import { getDoc, keepMine, openDoc, save, takeDisk, useDocuments, type Doc } from './documents'
import { connect, onServerStatus, serverStatus } from './lsp'
import { MarkdownPreview } from './MarkdownPreview'
import { monaco } from './monaco'
import { baseName, closeAllEditors, closeTabs, openFile, selectTab, setView } from './tabs'
import './editor.css'

type EditorPaneState = Extract<Pane, { kind: 'editor' }>

export default function EditorPane({ pane, focused }: { pane: EditorPaneState; focused: boolean }): React.JSX.Element {
  useDocuments()
  const tab = pane.tabs.find((t) => t.id === pane.active) ?? pane.tabs[0]
  const close = (id: string): void => void attempt(() => closeTabs(pane.id, [id]))

  return (
    <div
      className="editor-pane"
      onKeyDown={(e) => {
        if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return
        if (e.key === 's') void attempt(() => save(tab.path))
        else if (e.key === 'w') close(tab.id)
        else return
        e.preventDefault()
      }}
    >
      <PaneBar id={pane.id} className="tab-row">
        <div className="tabs" role="tablist">
          {pane.tabs.map((t) => {
            const doc = t.view === 'edit' ? undefined : getDoc(t.path)
            return (
              <div key={t.id} className={`tab ${t.id === tab.id ? 'active' : ''} ${doc?.dirty ? 'dirty' : ''}`} onAuxClick={(e) => e.button === 1 && close(t.id)}>
                <button role="tab" aria-selected={t.id === tab.id} title={t.path} onClick={() => selectTab(pane.id, t.id)}>
                  {baseName(t.path)}
                  {t.view === 'edit' && <span className="muted"> (edit)</span>}
                </button>
                <button className="tab-close" title={doc?.dirty ? 'Unsaved. Close (Ctrl+W)' : 'Close (Ctrl+W)'} aria-label={`Close ${baseName(t.path)}`} onClick={() => close(t.id)} />
              </div>
            )
          })}
        </div>
        <button className="close-all" title="Close every file in every editor" onClick={() => void attempt(closeAllEditors)}>Close all</button>
      </PaneBar>
      {tab.view === 'edit' ? <EditTab key={tab.id} tab={tab} /> : <FileTab key={tab.path} tab={tab} pane={pane.id} focused={focused} />}
    </div>
  )
}

/** Plain words for the reasons the computer gives when a file can't be read at all. */
const UNREADABLE: Record<string, string> = {
  ENOENT: 'doesn’t exist any more, or is a link to something that doesn’t',
  EACCES: 'belongs to someone else, or you aren’t allowed to read it',
  EPERM: 'belongs to someone else, or you aren’t allowed to read it'
}

/** Says why the file at `path` isn't shown, based on the `error` from reading it. */
function Unsupported({ path, error }: { path: string; error: string }): React.JSX.Element {
  const code = error.match(/^(E[A-Z]+):/)?.[1]
  const reason = code && UNREADABLE[code] ? `${baseName(path)} ${UNREADABLE[code]}.` : error

  return (
    <div className="muted pad editor-message unsupported" role="status">
      <h2>{code ? 'This file can’t be opened' : 'This file is not supported'}</h2>
      <p>{reason}</p>
    </div>
  )
}

function FileTab({ tab, pane, focused }: { tab: EditorTab; pane: string; focused: boolean }): React.JSX.Element {
  const { filesTick } = useStore()
  const [error, setError] = useState<string>()
  const [head, setHead] = useState<string | null>()
  const [comparing, setComparing] = useState(false)
  const [cursor, setCursor] = useState<Cursor>({ line: 1, column: 1 })
  const { markdownText } = useWidths()
  const doc = getDoc(tab.path)

  // Reopening a file right after closing it can find the old copy, which is then cleaned up. If so, read it again.
  const isMissing = !doc
  useEffect(() => {
    if (!isMissing) return

    openDoc(tab.path).catch((e) => setError(String(e.message ?? e).replace(/^.*?Error: /, '')))
  }, [tab.path, isMissing])

  useEffect(() => {
    let stale = false
    void api.gitHead(tab.path).then((h) => !stale && setHead(h))
    return () => {
      stale = true
    }
  }, [tab.path, filesTick])

  if (error) return <Unsupported path={tab.path} error={error} />
  if (!doc) return <p className="muted pad editor-message">Opening…</p>

  const language = doc.model.getLanguageId()
  const views: [TabView, string][] = [['code', 'Edit']]
  if (language === 'markdown') views.push(['split', 'Split'], ['preview', 'Preview'])
  if (head !== null) views.push(['changes', 'Changes'])
  const view = views.some(([v]) => v === tab.view) ? tab.view : 'code'
  const conflict = doc.conflict

  return (
    <>
      {conflict && <Conflict doc={doc} comparing={comparing} compare={setComparing} pane={pane} tab={tab} />}
      <div className="editor-body" style={{ '--text-share': markdownText } as CSSProperties}>
        {conflict?.disk && comparing ? (
          <DiffView before={conflict.disk.text} after={doc.model} language={language} />
        ) : view === 'changes' ? (
          head !== undefined && <DiffView before={head ?? ''} after={doc.model} language={language} />
        ) : (
          <>
            {view !== 'preview' && <CodeView doc={doc} tab={tab} pane={pane} focused={focused} onCursor={setCursor} />}
            {view === 'split' && (
              <Divider
                label="Resize text and preview"
                smallestBefore={SMALLEST.markdownHalf}
                smallestAfter={SMALLEST.markdownHalf}
                onResize={(text, preview) => setWidths({ markdownText: text / (text + preview) })}
                onReset={() => setWidths({ markdownText: NORMAL_WIDTHS.markdownText })}
              />
            )}
            {view !== 'code' && <MarkdownPreview doc={doc} />}
          </>
        )}
      </div>
      <footer className="status">
        {views.length > 1 && (
          <span className="views" role="group" aria-label="View">
            {views.map(([v, label]) => <button key={v} aria-pressed={v === view} onClick={() => setView(pane, tab.id, v)}>{label}</button>)}
          </span>
        )}
        <span className="path" title={tab.path}>{tab.path}</span>
        <Problems doc={doc} />
        <ServerStatus doc={doc} />
        <span className="num">{cursor.line}:{cursor.column}</span>
      </footer>
    </>
  )
}

function Conflict({ doc, comparing, compare, pane, tab }: { doc: Doc; comparing: boolean; compare: (on: boolean) => void; pane: string; tab: EditorTab }): React.JSX.Element {
  const deleted = !doc.conflict?.disk
  return (
    <div className="conflict" role="alert">
      <span>{deleted ? 'This file was deleted. The only copy is the one you see here.' : 'This file changed on disk while you had unsaved edits. Nothing has been overwritten.'}</span>
      {!deleted && <button aria-pressed={comparing} onClick={() => compare(!comparing)}>{comparing ? 'Hide comparison' : 'Compare'}</button>}
      <button onClick={() => void attempt(async () => { compare(false); await keepMine(doc) })}>{deleted ? 'Save it again' : 'Keep mine'}</button>
      {deleted ? (
        <button onClick={() => void attempt(() => closeTabs(pane, [tab.id]))}>Close</button>
      ) : (
        <button title="Your edits can be brought back with Ctrl+Z" onClick={() => { compare(false); takeDisk(doc) }}>Use the version on disk</button>
      )}
    </div>
  )
}

function Problems({ doc }: { doc: Doc }): React.JSX.Element | null {
  const count = (): string => {
    const m = monaco.editor.getModelMarkers({ resource: doc.model.uri })
    const n = (s: monaco.MarkerSeverity): number => m.filter((x) => x.severity === s).length
    return `${n(monaco.MarkerSeverity.Error)},${n(monaco.MarkerSeverity.Warning)}`
  }
  const [errors, warnings] = useSyncExternalStore((l) => {
    const d = monaco.editor.onDidChangeMarkers(l)
    return () => d.dispose()
  }, count).split(',').map(Number)
  if (!errors && !warnings) return null
  const say = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`
  return <span title="F8 goes to the next one">{errors > 0 && <span className="bad">{say(errors, 'error')}</span>} {warnings > 0 && say(warnings, 'warning')}</span>
}

function ServerStatus({ doc }: { doc: Doc }): React.JSX.Element | null {
  const s = useSyncExternalStore(onServerStatus, () => serverStatus(doc.path))
  if (!s) return null
  if (s.stopped) return <button onClick={() => void attempt(() => connect(doc))}>{s.text}. Restart</button>
  return <span className="server" title={s.text}>{s.text}</span>
}

function EditTab({ tab }: { tab: EditorTab }): React.JSX.Element {
  const [change, setChange] = useState<{ before: string; after: string } | string>()
  useEffect(() => {
    if (tab.edit) api.editDetails(tab.edit.session, tab.edit.tool).then(setChange, () => setChange('The details of this change were not saved.'))
  }, [tab.edit?.tool])
  const language = monaco.languages.getLanguages().find((l) => l.extensions?.some((x) => tab.path.toLowerCase().endsWith(x)))?.id ?? 'plaintext'
  return (
    <>
      <div className="editor-body">
        {typeof change === 'object' ? <DiffView before={change.before} after={change.after} language={language} /> : <p className="muted pad editor-message">{change ?? 'Opening…'}</p>}
      </div>
      <footer className="status">
        <span className="path" title={tab.path}>What {agentOf(tab.edit!.session).name} changed in this edit to {tab.path}</span>
        <button onClick={() => openFile(tab.path)}>Open file</button>
      </footer>
    </>
  )
}
