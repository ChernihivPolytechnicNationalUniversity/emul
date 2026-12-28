import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { Soon } from "@/components/field/Soon"
import { layouts } from "@/schematic/boards/layouts"
import { reservationArt } from "@/schematic/boards/reservations"
import { soonShapes } from "@/schematic/soon"

const reserved = Object.entries(layouts).filter(([,layout]) => layout.soon.length)

describe("reserved areas", () => {
  it.each(reserved)("%s has a bounded, recognisable, passive outline of every reserved area at every angle", (name,layout) => {
    for (const area of layout.soon) {
      const art = reservationArt(name,area.ref)
      expect.soft(art.shapes.length,area.ref).toBeGreaterThan(1)
      expect.soft(soonShapes(art.shapes),area.ref).toEqual(art.shapes)
      expect.soft(new Set(art.shapes.map(s => s.color)).size,area.ref).toBeGreaterThan(1)
      const sockets = art.sockets ? ['data-sockets="'+art.sockets.columns*art.sockets.rows+'"'] : []
      for (const rotation of [0,90,180,270]) {
        const where = area.ref+" at "+rotation
        const scale = Math.max(1,area.width/60,area.height/60)
        const svg = renderToStaticMarkup(createElement(Soon,{
          assembly:true,name: area.name,label: area.label ?? "",angle: ((area.angle ?? 0)+rotation)%360,pxPerMm: 16*scale,
          width: area.width/scale,height: area.height/scale,...art,
        }))
        expect.soft(svg,where).toContain('filter="blur(')
        expect.soft(svg.match(/data-figure=/g),where).toHaveLength(art.shapes.length)
        expect.soft(svg,where).toContain('data-clock')
        expect.soft(svg,where).not.toMatch(/NaN|Infinity|data-pin|data-pad|tabindex|role="button"|<image|<foreignObject/)
        for (const count of sockets) expect.soft(svg,where).toContain(count)
      }
    }
  })

  it("ST morpho, LCD, JTAG and ICSP keep the physical row and column counts under the blur", () => {
    for (const [board,ref,columns,rows] of [
      ["nucleo-f429zi","CN11",2,36], ["nucleo-f429zi","CN12",2,36], ["open746i-c","base:P14",20,2],
      ["open746i-c","core:P1",10,2], ["arduino-uno","ICSP1",3,2], ["netduino-plus-2","J7",5,2],
    ] as const) expect(reservationArt(board,ref).sockets, `${board} ${ref} ${columns}`).toMatchObject({ columns,rows })
    expect(() => reservationArt("arduino-uno","unreviewed")).toThrow("Unknown reserved drawing")
  })

  it("the Open LCD socket is a black strip with hollow contacts in field colours", () => {
    const art = reservationArt("open746i-c","base:P14")
    const svg = renderToStaticMarkup(createElement(Soon,{ assembly:true,label:"LCD",width:52.12,height:14.71,angle:0,pxPerMm:10,...art }))
    expect(art.shapes.map(s => s.color)).toContain("Black")
    expect(svg).toContain('fill="var(--background)"')
    expect(svg).not.toContain("color-neutral")
  })

  it("a shape drawing preserves the same independent status badge and optional caption as a plain area", () => {
    const area = { width:52.12,height:14.71,angle:0,pxPerMm:10,label:"LCD" }
    const art = reservationArt("open746i-c","base:P14")
    const render = (props: Partial<typeof area> = {}) => renderToStaticMarkup(createElement(Soon,{ ...area,...art,...props }))
    const badge = (svg: string) => svg.match(/<rect data-badge=""[^>]*>/)![0]
    const plain = renderToStaticMarkup(createElement(Soon,area))
    expect(badge(render())).toBe(badge(plain))
    expect(render()).toContain("LCD</text>")
    expect(render({label:""})).not.toContain("data-caption")
  })
})
