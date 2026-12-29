import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react'

const MONTHS = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
]
const WEEKDAYS = ['lu', 'ma', 'mi', 'ju', 'vi', 'sá', 'do'] // semana desde lunes

const toISO = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Notion-style single-date calendar — dark themed, portaled so nothing clips it. */
export default function DatePicker({
  value,
  onChange,
  placeholder = 'Elegir fecha…',
  ariaLabel = 'Elegir fecha',
}: {
  /** 'YYYY-MM-DD' | '' */
  value: string
  onChange: (v: string) => void
  placeholder?: string
  ariaLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const [anchor, setAnchor] = useState<{ top: number; left: number } | null>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)

  // month shown in the calendar — starts on the selected date's month or today
  const [view, setView] = useState(() =>
    value ? new Date(`${value}T00:00:00`) : new Date())

  useEffect(() => {
    const close = (e: MouseEvent) => {
      const t = e.target as Node
      if (!btnRef.current?.contains(t) && !popRef.current?.contains(t)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [])

  useLayoutEffect(() => {
    if (!open) {
      setAnchor(null)
      return
    }
    if (value) setView(new Date(`${value}T00:00:00`))
    const place = () => {
      const r = btnRef.current?.getBoundingClientRect()
      if (r) setAnchor({ top: r.bottom + 4, left: r.left })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, value])

  // ---- calendar math ----
  const year = view.getFullYear()
  const month = view.getMonth()
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  // weekday of the 1st (Mon=0 … Sun=6)
  const firstWday = (new Date(year, month, 1).getDay() + 6) % 7
  const today = toISO(new Date())

  const move = (delta: number) => setView(new Date(year, month + delta, 1))
  const pick = (day: number) => {
    onChange(toISO(new Date(year, month, day)))
    setOpen(false)
  }

  const label = value
    ? new Date(`${value}T00:00:00`).toLocaleDateString('es', {
        day: 'numeric', month: 'short', year: 'numeric',
      })
    : null

  return (
    <>
      <button
        ref={btnRef}
        onClick={() => setOpen((v) => !v)}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs transition ${
          value ? 'border-accent bg-accent/15 text-sky-200' : 'border-border text-gray-400 hover:border-gray-500 hover:text-gray-200'
        }`}
      >
        <CalendarDays size={12} aria-hidden />
        {label ?? placeholder}
      </button>

      {open && anchor && createPortal(
        <div
          ref={popRef}
          role="dialog"
          aria-label={ariaLabel}
          style={{ top: anchor.top, left: anchor.left }}
          className="fixed z-50 w-60 rounded-xl border border-border bg-raised p-3 shadow-pop"
        >
          {/* month nav */}
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold capitalize text-gray-200">
              {MONTHS[month]} {year}
            </span>
            <span className="flex gap-0.5">
              <button
                onClick={() => move(-1)}
                aria-label="Mes anterior"
                className="grid h-6 w-6 place-items-center rounded-md text-gray-400 hover:bg-white/5 hover:text-gray-200"
              >
                <ChevronLeft size={14} aria-hidden />
              </button>
              <button
                onClick={() => move(1)}
                aria-label="Mes siguiente"
                className="grid h-6 w-6 place-items-center rounded-md text-gray-400 hover:bg-white/5 hover:text-gray-200"
              >
                <ChevronRight size={14} aria-hidden />
              </button>
            </span>
          </div>

          {/* day grid */}
          <div className="grid grid-cols-7 gap-0.5 text-center">
            {WEEKDAYS.map((d) => (
              <span key={d} className="py-1 text-[10px] font-medium text-gray-600">
                {d}
              </span>
            ))}
            {Array.from({ length: firstWday }, (_, i) => (
              <span key={`pad-${i}`} />
            ))}
            {Array.from({ length: daysInMonth }, (_, i) => {
              const day = i + 1
              const iso = toISO(new Date(year, month, day))
              const selected = iso === value
              const isToday = iso === today
              return (
                <button
                  key={iso}
                  onClick={() => pick(day)}
                  aria-pressed={selected}
                  className={`grid h-7 place-items-center rounded-md text-[11px] transition ${
                    selected
                      ? 'bg-accent font-semibold text-white'
                      : `text-gray-300 hover:bg-white/10 ${isToday ? 'ring-1 ring-accent/60' : ''}`
                  }`}
                >
                  {day}
                </button>
              )
            })}
          </div>

          {/* footer */}
          <div className="mt-2 flex items-center justify-between border-t border-border pt-2">
            <button
              onClick={() => { onChange(today); setOpen(false) }}
              className="text-[11px] text-sky-400 hover:underline"
            >
              Hoy
            </button>
            {value && (
              <button
                onClick={() => { onChange(''); setOpen(false) }}
                className="flex items-center gap-1 text-[11px] text-gray-500 hover:text-red-400"
              >
                <X size={10} aria-hidden /> Limpiar
              </button>
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
