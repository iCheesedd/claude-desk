import { colourOn, type Surface } from './chatColours'

/** The stripe beside a chat's name, in the chat's `colour`. It is only decoration, because the name says the same. */
export function Stripe({ colour, on }: { colour: string; on: Surface }): React.JSX.Element {
  return <span className="stripe" aria-hidden="true" style={{ background: colourOn(on, colour) }} />
}
