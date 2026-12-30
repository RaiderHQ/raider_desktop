import { useEffect, useRef, type RefObject } from 'react'

// Between two events of one turn of a wheel or trackpad
const TURN_MS = 150
// Between two notches of someone who goes on scrolling, with the pointer where it was
const NOTCHES_MS = 1000

/**
 * Whether the wheel began to turn outside the picture: the page scrolls then, and can slide the
 * picture under the pointer. It has done so before the first event of the turn arrives, so what
 * counts is where the picture was when the pointer last moved, or when the last turn was over.
 */
export function useWheelFromOutside(picture: RefObject<HTMLElement>): RefObject<boolean> {
  const fromOutside = useRef(true)
  useEffect(() => {
    let last = { time: -Infinity, x: 0, y: 0 }
    let pointer = { x: NaN, y: NaN }
    let wasOver = false
    let rest = 0
    const look = ({ x, y }: { x: number; y: number }): void => {
      const box = picture.current?.getBoundingClientRect()
      wasOver = !!box && x >= box.left && x < box.right && y >= box.top && y < box.bottom
    }
    const onPointer = ({ type, clientX: x, clientY: y }: PointerEvent): void => {
      // The browser also says that it moved when the page did
      if (type === 'pointermove' && x === pointer.x && y === pointer.y) return
      pointer = { x, y }
      look(pointer)
    }
    const onWheel = ({ clientX: x, clientY: y }: WheelEvent): void => {
      const time = Date.now()
      const moved = x !== last.x || y !== last.y
      if (time - last.time > (moved ? TURN_MS : NOTCHES_MS)) fromOutside.current = !wasOver
      last = { time, x, y }
      window.clearTimeout(rest)
      rest = window.setTimeout(() => look(last), NOTCHES_MS)
    }
    // Before the picture's own handlers
    const options = { capture: true, passive: true }
    const pointerEvents = ['pointermove', 'pointerdown', 'pointerup'] as const
    pointerEvents.forEach((name) => window.addEventListener(name, onPointer, options))
    window.addEventListener('wheel', onWheel, options)
    return (): void => {
      window.clearTimeout(rest)
      pointerEvents.forEach((name) => window.removeEventListener(name, onPointer, options))
      window.removeEventListener('wheel', onWheel, options)
    }
  }, [])
  return fromOutside
}
