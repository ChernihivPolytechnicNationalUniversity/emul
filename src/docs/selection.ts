type Defaults = {
  id: string
  initialArgs?: Record<string, unknown>
  argTypes?: Record<string, { options?: readonly unknown[] }>
}

export function restoreSelection(target: EventTarget | null, { id, initialArgs, argTypes }: Defaults) {
  if (!(target instanceof HTMLSelectElement) || target.multiple || target.selectedOptions[0]?.hasAttribute("value")) return
  if (!initialArgs || !argTypes) return
  const key = Object.keys(initialArgs).find(name => target.id === "control-" + name || target.id.endsWith("-" + id + "-" + name))
  if (!key) return
  const index = argTypes[key]?.options?.indexOf(initialArgs[key])
  if (index != null && index >= 0 && target.options[index + 1]) target.selectedIndex = index + 1
}
