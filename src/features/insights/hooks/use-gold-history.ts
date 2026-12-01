import { useState } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { fetchGoldHistory } from '../services/gold-service'

const reportDate = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})

export function useGoldHistory(sessionId: string | null, tenantId?: string, latestJobId?: number) {
  const [open, setOpen] = useState(false)
  const [selectedId, setSelectedId] = useState('')
  const history = useInfiniteQuery({
    queryKey: ['gold-history', sessionId, tenantId],
    enabled: open && !!sessionId,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => {
      if (!sessionId) throw new Error('No session found. Please log in again.')
      return fetchGoldHistory(sessionId, tenantId, pageParam, signal)
    },
    getNextPageParam: (page) => page.next_offset ?? undefined,
    gcTime: 0,
    retry: false,
  })

  const rows = history.data?.pages.flatMap((page) => page.analyses) ?? []
  const older = [...new Map(rows.map((row) => [row.job_id, row])).values()].filter(
    (row) => row.job_id !== latestJobId
  )
  const selected = older.find((row) => String(row.job_id) === selectedId)
  const options = older.map((row) => ({
    value: String(row.job_id),
    label: `Report from ${reportDate.format(new Date(row.created_at))}`,
  }))

  return {
    open,
    toggle: () => setOpen((value) => !value),
    selected,
    selectedId: selected ? selectedId : '',
    selectedLabel: options.find((option) => option.value === selectedId)?.label,
    options,
    select: setSelectedId,
    loading: history.isFetching,
    error: history.error?.message,
    loadMore: history.hasNextPage ? () => void history.fetchNextPage() : undefined,
    retry: () => void (history.isFetchNextPageError ? history.fetchNextPage() : history.refetch()),
  }
}
