/** One JSON line per boot step so Render logs show the outcome. */
export function bootLog(step: string, detail: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ boot: step, ...detail }))
}

export function bootErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

export function bootErrorStatus(error: unknown): number | null {
  if (error && typeof error === 'object' && 'status' in error && typeof (error as { status: unknown }).status === 'number') {
    return (error as { status: number }).status
  }
  return null
}
