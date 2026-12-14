import { Star } from 'lucide-react'
import { useState, type MouseEvent } from 'react'
import s from './StarRating.module.css'

export function StarRating({
  value,
  onChange,
  size = 13,
  compact = false,
}: {
  value: number
  onChange(next: number): void
  size?: number
  compact?: boolean
}) {
  const [hover, setHover] = useState<number | null>(null)
  const shown = hover ?? value

  const handleClick = (e: MouseEvent, star: number) => {
    e.stopPropagation()
    onChange(value === star ? 0 : star)
  }

  return (
    <div
      className={s.root}
      data-compact={compact || undefined}
      role="group"
      aria-label={`Рейтинг: ${value} из 5`}
      onMouseLeave={() => setHover(null)}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {[1, 2, 3, 4, 5].map((star) => {
        const filled = star <= shown
        return (
          <button
            key={star}
            type="button"
            className={s.starBtn}
            data-filled={filled || undefined}
            aria-label={`${star} из 5`}
            aria-pressed={value >= star}
            onMouseEnter={() => setHover(star)}
            onClick={(e) => handleClick(e, star)}
          >
            <Star size={size} strokeWidth={2} fill={filled ? 'currentColor' : 'none'} />
          </button>
        )
      })}
    </div>
  )
}
