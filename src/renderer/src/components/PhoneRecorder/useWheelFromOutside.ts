import { useEffect, useRef, type RefObject } from 'react'

// Between two events of one turn of a wheel or trackpad
const TURN_MS = 150
// Between two notches of someone who goes on scrolling, with the pointer where it was
const NOTCHES_MS = 1000

/**
 * Whether the wheel began to turn outside the picture: the page scrolls then, and can slide the
 * picture under the pointer.
 */
export function useWheelFromOutside(picture: RefObject<HTMLElement>): RefObject<boolean> {
  const fromOutside = useRef(false)
  useEffect(() => {
    let last = { time: -Infinity, x: 0, y: 0 }
    const onWheel = ({ target, clientX: x, clientY: y }: WheelEvent): void => {
      const time = Date.now()
      const rested = time - last.time
      const moved = x !== last.x || y !== last.y
      if (rested > (moved ? TURN_MS : NOTCHES_MS)) {
        fromOutside.current = !picture.current?.contains(target as Node)
      }
      last = { time, x, y }
    }
    // Before the picture's own handler
    window.addEventListener('wheel', onWheel, { capture: true, passive: true })
    return (): void => window.removeEventListener('wheel', onWheel, { capture: true })
  }, [])
  return fromOutside
}
