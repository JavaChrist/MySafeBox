export function handleShareRequest(body: Record<string, unknown>): Promise<{
  status: number
  body: unknown
}>

export function cleanupShares(): Promise<{
  status: number
  body: unknown
}>
