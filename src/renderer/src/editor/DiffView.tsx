import { useEffect, useRef } from 'react'
import { addActions } from './CodeView'
import { editorOptions, monaco } from './monaco'

/** Two versions side by side, or combined when there isn't room. `after` can be a live, editable document. */
export function DiffView({ before, after, language }: { before: string; after: monaco.editor.ITextModel | string; language: string }): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const original = useRef<monaco.editor.ITextModel>(null)

  useEffect(() => {
    const live = typeof after !== 'string'
    const left = monaco.editor.createModel(before, language)
    const right = live ? after : monaco.editor.createModel(after, language)
    original.current = left
    const e = monaco.editor.createDiffEditor(host.current!, {
      ...editorOptions,
      readOnly: !live,
      originalEditable: false,
      useInlineViewWhenSpaceIsLimited: true,
      hideUnchangedRegions: { enabled: true }
    })
    e.setModel({ original: left, modified: right })
    addActions(e.getModifiedEditor() as monaco.editor.IStandaloneCodeEditor)
    let shown = false
    e.onDidUpdateDiff(() => {
      if (shown) return
      shown = true
      e.revealFirstDiff()
    })
    return () => {
      e.dispose()
      left.dispose()
      if (!live) right.dispose()
    }
  }, [after, language])

  useEffect(() => {
    if (original.current?.getValue() !== before) original.current?.setValue(before)
  }, [before])

  return <div className="code" ref={host} />
}
