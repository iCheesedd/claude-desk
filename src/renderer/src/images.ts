import type { Block, ImageBlock, ImageLimits, ImageType } from '../../shared/types'

const JPEG_QUALITY = 0.85

/** Says whether a block of a message is an image that can be shown from the message itself. */
export const isImage = (block: Block): block is ImageBlock => block.type === 'image' && block.source?.type === 'base64'

/** Returns an address that shows `image` in an `<img>`. */
export const imageAddress = (image: ImageBlock): string => `data:${image.source.media_type};base64,${image.source.data}`

/**
 * Returns the kind of image in `file`, or nothing if it isn't one that can be sent.
 *
 * Goes by the first bytes, because agents refuse an image whose name gives it the wrong type.
 */
async function imageType(file: Blob): Promise<ImageType | undefined> {
  const start = String.fromCharCode(...new Uint8Array(await file.slice(0, 12).arrayBuffer()))

  if (start.startsWith('\x89PNG')) return 'image/png'
  if (start.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (start.startsWith('GIF8')) return 'image/gif'
  if (start.startsWith('RIFF') && start.endsWith('WEBP')) return 'image/webp'
  return undefined
}

/** Draws `picture` again at `scale` times its size. */
function redraw(picture: ImageBitmap, scale: number, type: ImageType): Promise<Blob> {
  const width = Math.max(1, Math.round(picture.width * scale))
  const height = Math.max(1, Math.round(picture.height * scale))
  const canvas = new OffscreenCanvas(width, height)
  const pen = canvas.getContext('2d')!

  if (type === 'image/jpeg') {
    // JPEG has no transparency, and would turn it black.
    pen.fillStyle = 'white'
    pen.fillRect(0, 0, width, height)
  }

  pen.drawImage(picture, 0, 0, width, height)
  return canvas.convertToBlob({ type, quality: JPEG_QUALITY })
}

/** Returns `file` as it is if it is within `limits`, and otherwise a smaller copy. */
async function fitWithin(limits: ImageLimits, file: Blob, type: ImageType): Promise<{ data: Blob; type: ImageType }> {
  const picture = await createImageBitmap(file)

  try {
    let scale = Math.min(1, limits.longestSide / Math.max(picture.width, picture.height))
    if (scale === 1 && file.size <= limits.mostBytes) return { data: file, type }

    // PNG keeps text in screenshots sharp, so it is tried before JPEG.
    if (type !== 'image/jpeg') {
      const sharp = await redraw(picture, scale, 'image/png')
      if (sharp.size <= limits.mostBytes) return { data: sharp, type: 'image/png' }
    }

    for (;;) {
      const small = await redraw(picture, scale, 'image/jpeg')
      if (small.size <= limits.mostBytes) return { data: small, type: 'image/jpeg' }
      scale /= 1.5
    }
  } finally {
    picture.close()
  }
}

/** Returns the content of `data` as base64. */
function toBase64(data: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(data)
  })
}

/** Reads one image file, and makes it fit `limits`. Throws a message for the user if it isn't usable. */
async function readImage(file: File, limits: ImageLimits): Promise<ImageBlock> {
  const type = await imageType(file).catch(() => undefined) // a folder can't be read
  if (!type) throw new Error(`${file.name} isn't a PNG, JPEG, GIF or WebP image.`)

  const fitting = await fitWithin(limits, file, type).catch(() => {
    throw new Error(`${file.name} is damaged and can't be opened.`)
  })

  return { type: 'image', source: { type: 'base64', media_type: fitting.type, data: await toBase64(fitting.data) } }
}

/** Reads every usable image among `files`, makes each fit `limits`, and lists what was wrong with the others. */
export async function readImages(files: File[], limits: ImageLimits): Promise<{ images: ImageBlock[]; problems: string[] }> {
  const images: ImageBlock[] = []
  const problems: string[] = []

  // One at a time, because large pictures need a lot of memory while they are open.
  for (const file of files) {
    try {
      images.push(await readImage(file, limits))
    } catch (error) {
      problems.push((error as Error).message)
    }
  }

  return { images, problems }
}

/**
 * Returns the images on the clipboard that a paste should attach.
 *
 * Empty when the text beside them is what the user copied. Spreadsheets, for example, add a picture of the cells.
 * Copied files come with text too, but only their own location.
 */
export function pastedImages(clipboard: DataTransfer): File[] {
  const text = clipboard.getData('text/plain').trim()
  if (text && !/^(\/|file:\/\/)/.test(text)) return []

  return [...clipboard.files].filter((file) => file.type.startsWith('image/'))
}
