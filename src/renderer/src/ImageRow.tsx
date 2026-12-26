import type { ImageBlock } from '../../shared/types'
import { imageAddress } from './images'

/**
 * A row of images.
 *
 * - `images`: what to show; nothing is drawn when it is empty
 * - `onRemove`: adds a button to each image, and receives the position of the one to remove
 */
export function ImageRow({ images, onRemove }: { images: ImageBlock[]; onRemove?: (index: number) => void }): React.JSX.Element | null {
  if (!images.length) return null

  return (
    <div className="images">
      {images.map((image, index) => (
        <span key={index} className="image">
          <img src={imageAddress(image)} alt={`Attached image ${index + 1}`} />
          {onRemove && <button title="Remove this image" aria-label={`Remove image ${index + 1}`} onClick={() => onRemove(index)}>×</button>}
        </span>
      ))}
    </div>
  )
}
