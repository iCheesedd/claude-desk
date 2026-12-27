import { useEffect, useRef } from 'react'
import { baseName } from './editor/tabs'
import { chooseOtherRoot, chooseRoot, forgetRoot, useRecentRoots } from './root'
import { attempt } from './store'

/** Asks which folder to work in. It's the first thing shown every time the app opens. */
export function StartScreen(): React.JSX.Element {
  const recentRoots = useRecentRoots()
  const choices = useRef<HTMLDivElement>(null)

  // Enter then picks the most recent folder straight away.
  useEffect(() => choices.current?.querySelector('button')?.focus(), [])

  return (
    <main className="start">
      <div className="start-choices" ref={choices}>
        <h1>Where do you want to work?</h1>
        {recentRoots.length > 0 && (
          <ul aria-label="Recent folders">
            {recentRoots.map((folder) => (
              <li key={folder}>
                <button className="start-root" onClick={() => void attempt(() => chooseRoot(folder))}>
                  <b>{baseName(folder)}</b>
                  <span className="muted small">{folder}</span>
                </button>
                <button className="icon" title="Remove from this list" aria-label={`Remove ${folder} from this list`} onClick={() => forgetRoot(folder)}>×</button>
              </li>
            ))}
          </ul>
        )}
        <div className="start-other">
          <button className={recentRoots.length ? '' : 'primary'} onClick={() => void attempt(chooseOtherRoot)}>Choose a folder…</button>
          <button onClick={() => void attempt(() => chooseRoot(null))}>All folders</button>
        </div>
        <p className="muted small">The sidebar shows only the folder you choose and what’s inside it. You can switch at any time.</p>
      </div>
    </main>
  )
}
