import { attempt } from './store'
import { collapseAll, expand, toggleKind, useTree, type Kind, type Shape } from './tree'

const KINDS: [Kind, string, string][] = [
  ['chats', 'Chats', 'List chats'],
  ['folders', 'Folders', 'List folders that have no chats in them'],
  ['files', 'Files', 'List files']
]

function Icon({ d }: { d: string }): React.JSX.Element {
  return <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
}

/** Open and close folders in one go, and choose what the tree lists. */
export function TreeBar({ shape }: { shape: Shape }): React.JSX.Element {
  const { hide } = useTree()
  return (
    <div className="tree-bar">
      <button title="Expand one level" aria-label="Expand one level" onClick={() => void attempt(() => expand(shape, false))}><Icon d="M3 5l4 4 4-4" /></button>
      <button title="Expand all" aria-label="Expand all" onClick={() => void attempt(() => expand(shape, true))}><Icon d="M3 2.5l4 4 4-4M3 7.5l4 4 4-4" /></button>
      <button title="Collapse all" aria-label="Collapse all" onClick={() => collapseAll(shape)}><Icon d="M3 6.5l4-4 4 4M3 11.5l4-4 4 4" /></button>
      <span className="views" role="group" aria-label="Show in the list">
        {KINDS.map(([kind, label, title]) => <button key={kind} title={title} aria-pressed={!hide.includes(kind)} onClick={() => toggleKind(kind)}>{label}</button>)}
      </span>
    </div>
  )
}
