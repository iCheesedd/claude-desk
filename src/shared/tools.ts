/** One line saying what a tool call is about. */
export function toolSummary(input: Record<string, unknown> = {}): string {
  const v = input.description ?? input.file_path ?? input.command ?? input.pattern ?? input.query ?? input.url ?? input.skill ?? ''
  return String(v).split('\n')[0]
}
