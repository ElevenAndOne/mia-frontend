// Section eyebrow with an optional count — plain language over report jargon.
export const ReportSection = ({
  label,
  count,
  children,
  sectionRef,
}: {
  label: string
  count?: number
  children: React.ReactNode
  sectionRef?: React.Ref<HTMLElement>
}) => (
  <section ref={sectionRef} className="scroll-mt-4">
    <p className="gr-eyebrow mb-2">
      {label}
      {count != null && ` · ${count}`}
    </p>
    {children}
  </section>
)
