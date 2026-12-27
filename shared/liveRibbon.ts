/** Banner text for the sample day and for the live pilot. */
export function liveRibbonText(input: { sampleData?: boolean; customerTexts?: boolean; liveCharges?: boolean }): string {
  if (input.sampleData !== false) return 'Sample data · nothing is sent or charged'
  if (!input.customerTexts) return 'Live jobs · nothing is texted'
  if (input.liveCharges) return 'Live · real charges and customer texts on'
  return 'Live · customer texts on'
}
