/** Tokens used. Agents that don’t tell some of these apart leave them at 0. */
export interface Usage {
  input: number
  cacheWrite: number
  cacheRead: number
  output: number
}

export const totalOf = (u: Usage): number => u.input + u.cacheWrite + u.cacheRead + u.output

export const sumUsage = (all: Usage[]): Usage =>
  all.reduce(
    (a, b) => ({ input: a.input + b.input, cacheWrite: a.cacheWrite + b.cacheWrite, cacheRead: a.cacheRead + b.cacheRead, output: a.output + b.output }),
    { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }
  )
