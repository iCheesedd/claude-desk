import { open, type FileHandle } from 'node:fs/promises'

const NEWLINE = 10
const PIECE_SIZE = 1024 * 1024

/** How much of the text before the place it got to a reader remembers, to notice that the file was written anew. */
const REMEMBERED_SIZE = 64

/**
 * Reads a file of lines that only grows, such as a saved chat.
 *
 * Chats can be larger than the app's memory, and than the longest text JavaScript allows. So this never holds more than
 * a piece of the file and one line, and each time it reads only what was added since the last.
 */
export class GrowingFile {
  /** Where the first line that hasn't been read starts. */
  private position = 0
  private inode: number | undefined
  /** The text just before `position`. */
  private remembered: Buffer = Buffer.alloc(0)
  private lastRead: Promise<void> = Promise.resolve()

  constructor(readonly path: string) {}

  /**
   * Reads the lines that were added since the last time. A last line that is still being written is left for the next time.
   *
   * - `restarted`: called before the first line if the file is read from its start, so that earlier results can be dropped
   * - `read`: gets each line, without its end. It may return true to stop after that line.
   */
  readNew(restarted: () => void, read: (line: Buffer) => boolean | void): Promise<void> {
    // Two readings at once would hand over the same lines twice.
    const reading = this.lastRead.then(() => this.readFrom(restarted, read))
    this.lastRead = reading.catch(() => {})

    return reading
  }

  private async readFrom(restarted: () => void, read: (line: Buffer) => boolean | void): Promise<void> {
    const handle = await open(this.path)
    try {
      const { ino, size } = await handle.stat()
      if (!(await this.isSameFile(handle, ino, size))) {
        this.position = 0
        this.remembered = Buffer.alloc(0)
        this.inode = ino
        restarted()
      }

      await this.readLines(handle, size, read)
    } finally {
      await handle.close()
    }
  }

  /** Returns whether what was read before is still at the start of the file. */
  private async isSameFile(handle: FileHandle, inode: number, size: number): Promise<boolean> {
    if (inode !== this.inode || size < this.position) return false

    const length = this.remembered.length
    const { buffer } = await handle.read(Buffer.alloc(length), 0, length, this.position - length)
    return buffer.equals(this.remembered)
  }

  /** Hands over every finished line between `position` and `end`. */
  private async readLines(handle: FileHandle, end: number, read: (line: Buffer) => boolean | void): Promise<void> {
    const piece = Buffer.allocUnsafe(Math.min(PIECE_SIZE, end - this.position))
    let unfinished: Buffer[] = []

    for (let offset = this.position; offset < end; ) {
      const { bytesRead } = await handle.read(piece, 0, Math.min(piece.length, end - offset), offset)
      if (!bytesRead) return // it has just become shorter

      let start = 0
      for (let newline; (newline = piece.subarray(0, bytesRead).indexOf(NEWLINE, start)) >= 0; start = newline + 1) {
        const rest = piece.subarray(start, newline)
        const line = unfinished.length ? Buffer.concat([...unfinished, rest]) : rest
        unfinished = []

        this.position = offset + newline + 1
        this.remember(piece.subarray(start, newline + 1))
        if (read(line)) return
      }

      // The next piece takes the place of this one, so the start of an unfinished line has to be copied.
      if (start < bytesRead) unfinished.push(Buffer.from(piece.subarray(start, bytesRead)))
      offset += bytesRead
    }
  }

  /** Keeps the end of `text`, which comes right before `position`. */
  private remember(text: Buffer): void {
    this.remembered = Buffer.from(text.subarray(-REMEMBERED_SIZE))
  }
}
