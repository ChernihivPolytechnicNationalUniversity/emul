import { runInThisContext } from "node:vm"

const HOOK = "__drawnInTime"

export function withinMs<T>(ms: number, run: () => T): { value: T } | null {
  const place = globalThis as unknown as Record<string, unknown>
  place[HOOK] = run
  try {
    return { value: runInThisContext(`${HOOK}()`, { timeout: ms }) as T }
  } catch (error) {
    if ((error as { code?: string }).code === "ERR_SCRIPT_EXECUTION_TIMEOUT") return null
    throw error
  } finally {
    delete place[HOOK]
  }
}
