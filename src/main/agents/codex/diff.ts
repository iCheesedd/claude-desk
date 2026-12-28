// Codex describes an edit by the lines around it, not by the whole file.

/** One changed place: its first line in the new file, counted from 0, and its lines before and after. */
interface Hunk {
  start: number
  before: string[]
  after: string[]
}

/** Reads the changed places from a unified diff. */
function readHunks(diff: string): Hunk[] {
  const hunks: Hunk[] = []

  for (const line of diff.replace(/\n$/, '').split('\n')) {
    const header = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/)
    if (header) {
      // For an empty side, the number is that of the line before it.
      hunks.push({ start: header[2] === '0' ? Number(header[1]) : Number(header[1]) - 1, before: [], after: [] })
      continue
    }

    const hunk = hunks.at(-1)
    if (!hunk || line.startsWith('\\')) continue // "\ No newline at end of file"
    if (!line.startsWith('+')) hunk.before.push(line.slice(1))
    if (!line.startsWith('-')) hunk.after.push(line.slice(1))
  }

  return hunks
}

const GAP = '\n⋯\n'

/** Returns the changed places before and after, with `⋯` between places that are apart. */
export function changedParts(diff: string): { before: string; after: string } {
  const hunks = readHunks(diff)

  return { before: hunks.map((hunk) => hunk.before.join('\n')).join(GAP), after: hunks.map((hunk) => hunk.after.join('\n')).join(GAP) }
}

/**
 * Returns the whole file before and after an edit.
 *
 * - `current`: the file as it is now
 * - `diff`: what the edit changed
 *
 * If the edited places have changed since, only those places can be shown, as they were then.
 */
export function wholeFile(current: string, diff: string): { before: string; after: string } {
  const lines = current.split('\n')

  // From the end, so that the line numbers of earlier places stay right.
  for (const { start, before, after } of readHunks(diff).reverse()) {
    const isUnchanged = after.every((line, index) => lines[start + index] === line)
    if (!isUnchanged) return changedParts(diff)

    lines.splice(start, after.length, ...before)
  }

  return { before: lines.join('\n'), after: current }
}
