type Defaults = {
  id: string
  initialArgs?: Record<string, unknown>
  argTypes?: Record<string, { options?: readonly unknown[]; control?: unknown }>
}

export function restoreSelection(target: EventTarget | null, { id, initialArgs, argTypes }: Defaults) {
  if (!(target instanceof HTMLSelectElement) || target.multiple || target.selectedOptions[0]?.hasAttribute("value")) return
  if (!initialArgs || !argTypes) return
  const key = Object.keys(initialArgs).find(name => target.id === "control-" + name || target.id.endsWith("-" + id + "-" + name))
  if (!key) return
  const { options, control } = argTypes[key] ?? {}
  const initial = initialArgs[key]
  if (!options?.includes(initial)) return
  const { labels } = Object(control) as { labels?: Record<string, string> }
  const shown = labels?.[String(initial)] ?? String(initial)
  const index = Array.from(target.options).findIndex(option => option.hasAttribute("value") && option.value === shown)
  if (index >= 0) target.selectedIndex = index
}
