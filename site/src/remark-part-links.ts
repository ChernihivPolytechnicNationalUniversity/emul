import { CATALOGUE } from "../../src/schematic/catalogue.gen.ts"

type Node = { type: string; url?: string; children?: Node[] }

export function remarkPartLinks() {
  return (tree: Node, file: { path?: string; history?: string[] }) => {
    const path = file.path ?? file.history?.[0] ?? ""
    const prefix = `/docs${path.replaceAll("\\", "/").includes("/zh-cn/") ? "/zh-cn" : ""}`
    const walk = (node: Node) => {
      if (node.type === "link" && node.url?.startsWith("part:")) {
        const id = node.url.slice(5)
        const part = CATALOGUE.find((p) => p.id === id && !p.retired)
        if (!part) throw new Error(`${path}: link to unknown part "${id}"`)
        node.url = `${prefix}/parts/${part.category}/${id}/`
      }
      node.children?.forEach(walk)
    }
    walk(tree)
  }
}
