import type { LiveFeed } from "@/components/field/live-feed"

export function assemblyLamps(initial?: string): LiveFeed {
  const lit = new Set(initial ? [initial] : [])
  const lights = new Map<string, (level: number) => void>()
  const levelOf = (id: string) => Number(lit.has(id))
  return {
    subscribe(id, shine) {
      lights.set(id, shine)
      shine(levelOf(id))
      return () => void lights.delete(id)
    },
    toggle(id) {
      if (!lit.delete(id)) lit.add(id)
      lights.get(id)?.(levelOf(id))
    },
    watch(show) {
      show({ live: false, display: undefined, screen: undefined, pixels: undefined, levelOf })
      return () => {}
    },
  }
}
