import { createContext, useContext } from "react"

export const Comparison = createContext(false)

export function useComparison() {
  return useContext(Comparison)
}
