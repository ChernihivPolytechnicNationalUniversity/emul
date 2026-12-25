declare global {
  interface Window {
    inkBox(node: Element): DOMRect
    inkLines(node: SVGTextElement): { text: string; size: number; left: number; right: number }[]
  }
}

export function installInk() {
  const pen = document.createElement("canvas").getContext("2d")!
  const size = 200
  window.inkBox = node => {
    if (!(node instanceof SVGTextElement)) return node.getBoundingClientRect()
    const css = getComputedStyle(node)
    const em = parseFloat(css.fontSize)
    const text = node.textContent!
    pen.font = `${css.fontWeight} ${size}px ${css.fontFamily}`
    const glyphs = pen.measureText(text)
    const stretch = node.hasAttribute("textLength") ? node.textLength.baseVal.value/(glyphs.width*em/size) : 1
    const k = em/size
    const anchor = css.textAnchor === "middle" ? .5 : css.textAnchor === "end" ? 1 : 0
    const read = (name: string) => {
      const value = node.getAttribute(name) ?? "0"
      return parseFloat(value)*(value.endsWith("em") ? em : 1)
    }
    const x = read("x")+read("dx")-glyphs.width*k*stretch*anchor, y = read("y")+read("dy")
    const matrix = node.getScreenCTM()!
    const corners = [-glyphs.actualBoundingBoxLeft,glyphs.actualBoundingBoxRight].flatMap(dx =>
      [-glyphs.actualBoundingBoxAscent,glyphs.actualBoundingBoxDescent].map(dy => new DOMPoint(x+dx*k*stretch,y+dy*k).matrixTransform(matrix)))
    const xs = corners.map(p => p.x), ys = corners.map(p => p.y)
    const left = Math.min(...xs), top = Math.min(...ys)
    return new DOMRect(left,top,Math.max(...xs)-left,Math.max(...ys)-top)
  }
  window.inkLines = node => {
    let from = 0
    return [...node.childNodes].flatMap(run => {
      const whole = run.textContent!, text = whole.trim(), first = from+whole.indexOf(text)
      from += whole.length
      if (!text) return []
      const css = getComputedStyle(run instanceof Element ? run : node), em = parseFloat(css.fontSize)
      pen.font = `${css.fontWeight} ${size}px ${css.fontFamily}`
      const glyphs = pen.measureText(text), { x } = node.getStartPositionOfChar(first)
      return [{ text,size: em,left: x-glyphs.actualBoundingBoxLeft*em/size,right: x+glyphs.actualBoundingBoxRight*em/size }]
    })
  }
}
