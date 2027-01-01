import { CpuIcon } from "lucide-react"
import { example } from "../example"
import { m0sProgram } from "../projects"

export const m0sWebLamp = example({
  id: "m0s-web-lamp",
  name: "M0S Dock Wi-Fi lamp",
  description: "The board joins the Wi-Fi and serves a page with a button that switches its lamp D4; the page opens in the Browser tab.",
  icon: CpuIcon,
  opens: "browser",
  projects: [{ ref: "U1", load: m0sProgram("m0s-dock-lamp"), image: "m0s-dock-lamp.bin" }],
  circuit(c) {
    c.part("m0s-dock", { at: [0, 0] })
  },
})
