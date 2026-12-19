import type { APIRoute } from "astro"
import { englishPages, pageUrl, sections, text } from "../llms"

export const GET: APIRoute = async () => {
  const { guides, parts, families } = sections(await englishPages())
  const list = (groups: ReturnType<typeof sections>["parts"]) => groups.flatMap((g) => [`## ${g.label}`, "", ...g.pages.map((e) => `- [${e.data.title}](${pageUrl(e)}): ${e.data.description ?? ""}`), ""])
  const out = [
    "# εmul docs",
    "",
    "> Documentation of εmul (https://emul.digituni.org), a browser circuit simulator that runs real STM32, Arduino and PIC firmware on live circuits: how to use it, and every part it models with its pinout, how it works, what the simulation does and where it differs from the datasheet, with worked example circuits.",
    "",
    "A Simplified Chinese version of the pages lives under https://emul.digituni.org/docs/zh-cn/.",
    "",
    "- [All pages as one Markdown file](https://emul.digituni.org/docs/llms-full.txt)",
    "",
    ...list(guides),
    ...list(parts),
    ...(families.length ? ["## Optional", "", ...families[0].pages.map((e) => `- [${e.data.title} family](${pageUrl(e)}): ${e.data.description ?? ""}`), ""] : []),
  ]
  return text(out.join("\n"))
}
