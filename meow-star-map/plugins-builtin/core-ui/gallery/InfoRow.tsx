export function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-4 py-1.5 text-xs">
      <span className="shrink-0 text-ink-3">{label}</span>
      <span className="min-w-0 break-all text-right text-ink-2">{value}</span>
    </div>
  )
}