import { useId } from 'react'
import { Button } from '../../../components/button'

interface GoldHistoryPickerProps {
  open: boolean
  toggle: () => void
  selectedId: string
  options: { value: string; label: string }[]
  select: (value: string) => void
  loading: boolean
  error?: string
  loadMore?: () => void
  retry: () => void
}

export function GoldHistoryPicker({
  open,
  toggle,
  selectedId,
  options,
  select,
  loading,
  error,
  loadMore,
  retry,
}: GoldHistoryPickerProps) {
  const panelId = useId()
  return (
    <div className="space-y-3">
      <Button size="sm" aria-expanded={open} aria-controls={panelId} onClick={toggle}>
        Older reports
      </Button>
      <div id={panelId} hidden={!open} className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Report version"
            value={selectedId}
            onChange={(event) => select(event.target.value)}
            className="max-w-full rounded-lg border border-tertiary bg-secondary px-3 py-1.5 paragraph-sm text-primary"
          >
            <option value="">Latest report</option>
            {options.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          {loadMore && !error && (
            <Button size="sm" onClick={loadMore} disabled={loading}>
              Load more
            </Button>
          )}
        </div>
        {loading && (
          <p role="status" className="paragraph-sm text-tertiary">
            Loading older reports…
          </p>
        )}
        {error && !loading && (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="paragraph-sm text-error">
              {error}
            </p>
            <Button size="sm" onClick={retry}>
              Try again
            </Button>
          </div>
        )}
        {!loading && !error && !loadMore && options.length === 0 && (
          <p role="status" className="paragraph-sm text-tertiary">
            No older reports for this workspace.
          </p>
        )}
      </div>
    </div>
  )
}
