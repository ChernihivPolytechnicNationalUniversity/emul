const base = (import.meta.env.PUBLIC_EMUL_URL ?? (import.meta.env.DEV ? "http://127.0.0.1:5173" : "")).replace(/\/$/, "")

export const appUrl = (path: string) => `${base}${path}`
