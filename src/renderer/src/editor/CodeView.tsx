import { useEffect, useRef } from 'react'
import { getState, type EditorTab } from '../store'
import type { Doc } from './documents'
import { editorOptions, monaco } from './monaco'
import { quoteInChat } from './tabs'

export type Cursor = { line: number; column: number }

/** Things you can do in any of our editors, from the right-click menu or keyboard. */
export function addActions(editor: monaco.editor.ICodeEditor & { addAction: monaco.editor.IStandaloneCodeEditor['addAction'] }): void {
  const { agents } = getState()

  editor.addAction({
    id: 'desk.ask',
    label: agents.length > 1 ? 'Ask About This' : `Ask ${agents[0].name} About This`,
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyL],
    contextMenuGroupId: 'navigation',
    contextMenuOrder: 0,
    run: (e) => {
      const model = e.getModel()
      const s = e.getSelection()
      if (!model || !s) return
      // Ending at the start of a line means that line isn't really part of the selection.
      const last = s.endColumn === 1 && s.endLineNumber > s.startLineNumber ? s.endLineNumber - 1 : s.endLineNumber
      const text = model.getValueInRange(new monaco.Range(s.startLineNumber, 1, last, model.getLineMaxColumn(last)))
      quoteInChat(model.uri.fsPath, model.getLanguageId(), s.startLineNumber, last, text)
    }
  })
}

let lastJump = 0 // so that coming back to a tab doesn't repeat it
const viewStates = new Map<string, monaco.editor.ICodeEditorViewState | null>()

export function CodeView({ doc, tab, pane, focused, onCursor }: { doc: Doc; tab: EditorTab; pane: string; focused: boolean; onCursor: (c: Cursor) => void }): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<monaco.editor.IStandaloneCodeEditor>(null)

  useEffect(() => {
    const e = monaco.editor.create(host.current!, { ...editorOptions, model: doc.model, wordWrap: doc.model.getLanguageId() === 'markdown' ? 'on' : 'off' })
    editor.current = e
    addActions(e)
    e.onDidChangeCursorPosition(({ position }) => onCursor({ line: position.lineNumber, column: position.column }))
    e.onDidLayoutChange(({ width }) => e.updateOptions({ minimap: { enabled: width > 700 } }))
    const key = `${pane}/${tab.id}`
    const state = viewStates.get(key)
    if (state) e.restoreViewState(state)
    const p = e.getPosition()
    onCursor({ line: p?.lineNumber ?? 1, column: p?.column ?? 1 })
    return () => {
      viewStates.set(key, e.saveViewState())
      e.dispose()
    }
  }, [doc.model, pane, tab.id])

  useEffect(() => {
    if (!tab.jump || tab.jump.tick <= lastJump) return
    lastJump = tab.jump.tick
    const position = { lineNumber: tab.jump.line, column: tab.jump.column }
    editor.current!.setPosition(position)
    editor.current!.revealPositionInCenterIfOutsideViewport(position)
    editor.current!.focus()
  }, [tab.jump?.tick, doc.model])

  useEffect(() => {
    if (focused) editor.current!.focus()
  }, [focused, doc.model])

  return <div className="code" ref={host} />
}
