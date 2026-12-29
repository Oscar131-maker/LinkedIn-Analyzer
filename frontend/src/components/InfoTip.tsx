import { Info } from 'lucide-react'

/**
 * Plain-language explainer bubble for stats UI.
 * Reveals on hover or keyboard focus; the (i) itself exposes the text via
 * aria-label so screen readers get the same explanation.
 */
export default function InfoTip({
  text,
  pos = 'top',
}: {
  /** plain string renders as one paragraph; an array renders one line per
   *  item — the first item acts as a heading for multi-line tips */
  text: string | string[]
  /** where the bubble opens relative to the icon */
  pos?: 'top' | 'bottom'
}) {
  const lines = Array.isArray(text) ? text : [text]
  return (
    <span
      tabIndex={0}
      aria-label={lines.join(' ')}
      className="group/tip relative inline-flex cursor-help align-middle outline-none"
    >
      <Info
        size={11}
        aria-hidden
        className="text-gray-500 transition group-hover/tip:text-sky-300 group-focus/tip:text-sky-300"
      />
      <span
        role="tooltip"
        className={`pointer-events-none absolute left-1/2 z-50 w-64 -translate-x-1/2 rounded-lg border border-border bg-raised px-2.5 py-2 text-left text-[11px] font-normal leading-4 text-gray-300 opacity-0 shadow-lg transition-opacity duration-100 group-hover/tip:opacity-100 group-focus/tip:opacity-100 ${
          pos === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
        }`}
      >
        {lines.map((line, i) => (
          <span key={i}
            className={`block${i > 0 ? ' mt-1' : ''}${i === 0 && lines.length > 1 ? ' font-semibold text-gray-100' : ''}`}>
            {line}
          </span>
        ))}
      </span>
    </span>
  )
}
