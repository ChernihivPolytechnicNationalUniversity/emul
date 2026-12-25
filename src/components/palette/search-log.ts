import { track } from "@/lib/analytics"
import { createSearchLog } from "./search-session"

export type { SearchVia } from "./search-session"

export const searchLog = createSearchLog(track)

window.addEventListener("pagehide", () => searchLog.left())
