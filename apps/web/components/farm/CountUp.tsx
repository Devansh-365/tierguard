'use client'

import { useEffect, useRef, useState } from 'react'

/** Counts from the last value to the new one. Jumps straight there when motion is reduced. */
export function CountUp({
  value,
  format = false,
  decimals = 0,
}: {
  value: number
  format?: boolean
  decimals?: number
}) {
  const [shown, setShown] = useState(value)
  const from = useRef(value)

  useEffect(() => {
    const start = from.current
    if (start === value || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      from.current = value
      setShown(value)
      return
    }
    let raf = 0
    const t0 = performance.now()
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / 700)
      const eased = 1 - (1 - p) ** 3
      setShown(start + (value - start) * eased)
      if (p < 1) raf = requestAnimationFrame(tick)
      else from.current = value
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      from.current = value
    }
  }, [value])

  const n = decimals > 0 ? shown : Math.round(shown)
  return (
    <span className="tabular-nums">
      {format
        ? n.toLocaleString('en-US', {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals,
          })
        : n.toFixed(decimals)}
    </span>
  )
}
