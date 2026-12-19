import { createRoot } from "react-dom/client"
import "./index.css"
import { SymbolPreview } from "@/components/parts/PartFacts"
import { getDef, loadAllDefs } from "@/schematic/registry"

const params = new URLSearchParams(location.search)
if (params.get("theme") === "dark") document.documentElement.classList.add("dark")
const clear = document.createElement("style")
clear.textContent = "html, body, #root { background: transparent !important; }"
document.head.append(clear)

await loadAllDefs()
const def = getDef(params.get("id") ?? "")
const root = document.getElementById("root")!
if (!def) root.textContent = "unknown part"
else {
  const CELL = 28
  const tall = def.height >= 30 && def.height > 2 * def.width
  const small = (def.width + 2) * CELL <= 720 && (def.height + 2) * CELL <= 720
  const box = tall ? { width: 720, height: 360, maxHeight: 100000 } : small ? { width: (def.width + 10) * CELL, height: (def.height + 2) * CELL } : { width: 720, height: 360, maxHeight: 720 }
  document.body.dataset.tall = tall ? "1" : ""
  createRoot(root).render(
    <div id="part" style={{ display: "inline-block", padding: 8 }}>
      <SymbolPreview def={def} {...box} turn={!tall && !small} className="border-0 bg-transparent" />
    </div>,
  )
  requestAnimationFrame(() => requestAnimationFrame(() => document.body.setAttribute("data-ready", "1")))
}
