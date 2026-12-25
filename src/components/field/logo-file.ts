const namespace = "http://www.w3.org/2000/svg"
const allowed = new Set([
  "svg", "g", "path", "rect", "circle", "ellipse", "line", "polygon", "polyline", "defs", "title", "desc",
  "clipPath", "mask", "linearGradient", "radialGradient", "stop", "text", "tspan", "use", "symbol",
])

export type LogoImage = { url: string; ratio: number }

export async function readLogo(file: Blob): Promise<LogoImage> {
  const source = await file.text()
  if (/<!DOCTYPE|<\?xml-stylesheet/i.test(source)) throw Error("Unsupported document")
  const doc = new DOMParser().parseFromString(source, "image/svg+xml")
  const root = doc.documentElement
  if (!(root instanceof SVGSVGElement)) throw Error("Expected SVG")
  for (const node of doc.querySelectorAll("*")) {
    if (node.namespaceURI !== namespace || !allowed.has(node.localName)) throw Error("Unsupported element")
    for (const attr of node.attributes) {
      if (/^on/i.test(attr.localName) || (attr.localName === "href" && !attr.value.startsWith("#")) ||
          /@import|animation|transition|url\(\s*[^#]/i.test(attr.value)) throw Error("Unsupported attribute")
    }
  }
  const bounds = root.viewBox.baseVal
  const width = root.hasAttribute("viewBox") ? bounds.width : parseFloat(root.getAttribute("width") ?? "")
  const height = root.hasAttribute("viewBox") ? bounds.height : parseFloat(root.getAttribute("height") ?? "")
  const ratio = width / height
  if (!(width > 0 && height > 0 && Number.isFinite(ratio))) throw Error("Expected dimensions")
  const url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(root))
  const image = new Image()
  image.src = url
  await image.decode()
  return { url, ratio }
}
