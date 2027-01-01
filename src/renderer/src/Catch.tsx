import { Component, type ReactNode } from 'react'

interface CatchProps {
  children: ReactNode
  /** Returns what to show instead of the children. Calling `again` draws them anew. */
  instead: (error: Error, again: () => void) => ReactNode
  /** When this changes, the children get another chance by themselves. */
  contents?: string
}

/**
 * Keeps an error while drawing from spreading. Without this, React takes everything off the screen.
 *
 * React only offers this to classes.
 */
export class Catch extends Component<CatchProps, { error?: Error }> {
  state: { error?: Error } = {}

  static getDerivedStateFromError(error: unknown): { error: Error } {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidUpdate({ contents }: CatchProps): void {
    if (this.state.error && contents !== this.props.contents) this.again()
  }

  /** Draws the children anew. */
  again = (): void => this.setState({ error: undefined })

  render(): ReactNode {
    return this.state.error ? this.props.instead(this.state.error, this.again) : this.props.children
  }
}

/** A message in place of something that can't be shown, with what the user can do about it as `children`. */
export function CaughtMessage({ title, error, children }: { title: string; error: Error; children: ReactNode }): React.JSX.Element {
  return (
    <div className="caught" role="alert">
      <h2>{title}</h2>
      <p className="muted">{error.message}</p>
      {children}
    </div>
  )
}
