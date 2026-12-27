/** Stripe Checkout drops newlines, so a multi-line description is joined for that line item. */
export function stripeLineDescription(value: string): string {
  return value
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' · ')
}
