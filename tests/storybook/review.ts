import type { Locator } from "playwright"

const sentences = new Intl.Segmenter("en", { granularity: "sentence" })
const words = new Intl.Segmenter("en", { granularity: "word" })

export function review(text: string) {
  const findings: string[] = []
  const parts = [...sentences.segment(text)]
  if (!text.trim()) findings.push("empty text")
  if (/^(string|boolean|number|object|enum|array|function|Side)$/i.test(text)) findings.push("type instead of behaviour")
  if (/\b(\p{L}+)\s+\1\b/iu.test(text)) findings.push("repeated word")
  if (/[·•‧⋅∙]/u.test(text)) findings.push("bullet separator")
  if (parts.length > 5) findings.push(`${parts.length} sentences in a paragraph`)
  for (const { segment } of parts) {
    const count = [...words.segment(segment)].filter(w => w.isWordLike).length
    if (count > 25) findings.push(`${count} words in a sentence`)
  }
  return findings
}

export async function readPage(root: Locator) {
  return root.evaluate(article => {
    const lines: string[] = []
    function collect(node: Element) {
      if (node.matches(".ref-preview, .field-controls, .ref-values, .ref-swatch, .ref-table td")) return
      const tag = node.tagName.toLowerCase()
      if (node instanceof HTMLAnchorElement) {
        const url = new URL(node.href)
        const to = url.origin === location.origin ? url.searchParams.get("path") : node.href
        lines.push("a " + node.innerText.trim() + " → " + to)
      } else if (node.matches("h1,h2,p,button,th,dt,dd,label") && !node.querySelector("a")) {
        const copy = node.cloneNode(true) as HTMLElement
        copy.querySelectorAll("select").forEach(el => el.remove())
        lines.push(tag + " " + copy.textContent.trim().replace(/\s+/g, " "))
      } else {
        for (const child of node.childNodes) {
          if (child instanceof Element) collect(child)
          else if (child.textContent?.trim()) lines.push(tag + " " + child.textContent.trim())
        }
      }
    }
    collect(article)
    return lines
  })
}

export async function readControls(root: Locator) {
  const rows = root.locator(".docblock-argstable tbody tr:not([title])")
  return rows.evaluateAll(items => items.map(item => {
    const row = item as HTMLTableRowElement
    const [name, help, , cell] = Array.from(row.cells)
    const choices = cell.querySelectorAll<HTMLInputElement | HTMLOptionElement>("option, input[type=radio], input[type=checkbox]")
    const values = new Set([...choices].map(choice => choice.value.toLowerCase()).filter(value => value && value !== "on"))
    const description = help.innerText.trim()
    const words = description.toLowerCase().split(/[^\p{L}\p{N}-]+/u)
    const listed = words.some((word, i) => values.has(word) && values.has(words[i + 1]))
    const badges = Array.from(help.querySelectorAll("span, code, summary")).some(el =>
      el.textContent.trim() && getComputedStyle(el).fontFamily.includes("monospace") && el.getClientRects().length)
    const fields = [...cell.querySelectorAll("input:not([type=hidden]),textarea,select,[role=slider]")]
    const labelled = fields.length > 0 && fields.every(field => field.matches("input[type=radio]") ?
      field.closest("label") || field.getAttribute("aria-label") :
      field.matches("fieldset input[type=checkbox]") ?
      field.closest("label")?.textContent.trim() && field.closest("fieldset")!.getAttribute("aria-labelledby") === name.id :
      name.id && field.getAttribute("aria-labelledby") === name.id && field.getAttribute("aria-describedby") === help.id)
    let group = row.previousElementSibling
    while (group && !group.hasAttribute("title")) group = group.previousElementSibling
    const category = group?.getAttribute("title")?.match(/^Hide (.+) items?$/)?.[1] ?? "Controls"
    return { category, name: name.innerText.replace(/\*$/, ""), description, listed, badges, labelled }
  }))
}

export async function revealPartFields(root: Locator) {
  const changed: Record<string, unknown> = {}
  if (await root.locator(".ref-preview [data-assembly]").count()) return changed
  if (await root.locator(".ref-preview [data-mounted-part]").count()) {
    for (const [toggle, key] of [["showLabel", "caption"], ["showPrint", "first"]]) {
      const control = root.locator(`.field-controls [name="${toggle}"]`)
      if (!await control.isChecked()) await control.press("Space")
      await root.locator(`.field-controls [name="${key}"]`).waitFor()
      changed[toggle] = true
    }
  }
  const packages = root.getByRole("combobox", { name: "Package", exact: true })
  if (await packages.locator("option", { hasText: /^Custom$/ }).count()) {
    await packages.selectOption("Custom")
    await root.locator('.field-controls :is([name="width"],[name="widthMm"])').waitFor()
    changed.package = "Custom"
  }
  return changed
}

export async function controlGroups(root: Locator) {
  const groups: Record<string, Awaited<ReturnType<typeof readControls>>> = {}
  if (!await root.locator(".ref-fields").count()) return groups
  await revealPartFields(root)
  for (const row of await readControls(root)) (groups[row.category] ??= []).push(row)
  return groups
}

export async function inspectGroup(root: Locator, name: string) {
  const row = root.locator('tr[title="Hide ' + name + ' items"]')
  await row.locator("button").first().press("Enter")
  const closed = root.locator('tr[title="Show ' + name + ' items"]')
  await closed.locator("button").first().press("Space")
  await row.waitFor()
}
