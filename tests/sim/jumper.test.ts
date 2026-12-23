import { partTier } from "@/schematic/detail"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { Jumper } from "@/components/field/Jumper"
import { open746ic } from "@/schematic/components/open746i-c"
import { jumperLayout, postLegends, toggleJumper, type JumperPattern } from "@/schematic/jumper"

describe("Removable shunts", () => {
  it("covers only selected neighbours without moving the posts", () => {
    for (const [pattern, expected] of [
      ["Pair", [[1,2]]], ["Three posts", [[1,2],[2,3]]], ["Inline", [[1,2],[3,4]]],
      ["Double", [[1,3],[2,4]]], ["Dual selector", [[1,3],[3,5],[2,4],[4,6]]], ["Power block", [[1,4],[2,5],[3,6]]],
    ] as const) {
      const open = jumperLayout(pattern, [])
      for (let i = 0; i < expected.length; i++) {
        const closed = jumperLayout(pattern, [i+1])
        expect.soft(closed.posts, pattern).toEqual(open.posts)
        expect.soft(closed.pairs, pattern).toEqual([expected[i]])
      }
    }
    expect.soft(jumperLayout("Three posts", [], 2).posts.map(p => p.x)).toEqual([-2,0,2])
    expect.soft(jumperLayout("Power block", [], 2.54).posts.map(p => p.y)).toEqual([-1.27,-1.27,-1.27,1.27,1.27,1.27])
  })

  it("allows two SWD caps but forbids conflicting routes and invalid post spacing", () => {
    expect.soft(jumperLayout("Inline", [1,2]).pairs).toEqual([[1,2],[3,4]])
    expect.soft(jumperLayout("Double", [1,2]).pairs).toEqual([[1,3],[2,4]])
    for (const pattern of ["Three posts","Power block"] as JumperPattern[]) expect(() => jumperLayout(pattern, [1,2])).toThrow()
    for (const fitted of [[1,1],[0],[2],[1.5]]) expect(() => jumperLayout("Pair", fitted)).toThrow()
    for (const pitch of [NaN,0,Infinity,-1]) expect(() => jumperLayout("Pair", [], pitch)).toThrow()
  })

  it("moves one cap at a time and removes a cap by selecting it again", () => {
    expect.soft(toggleJumper("Three posts", [1], 2)).toEqual([2])
    expect.soft(toggleJumper("Power block", [1], 3)).toEqual([3])
    expect.soft(toggleJumper("Double", [2], 1)).toEqual([1,2])
    expect.soft(toggleJumper("Dual selector", [1,4], 2)).toEqual([2,4])
    expect.soft(toggleJumper("Dual selector", [2,4], 4)).toEqual([2])
    expect.soft(toggleJumper("Dual selector", [2], 3)).toEqual([2,3])
    expect(() => jumperLayout("Dual selector", [1,2])).toThrow()
    expect(() => jumperLayout("Dual selector", [3,4])).toThrow()
    expect(() => toggleJumper("Pair", [], 2)).toThrow()
  })

  it("keeps a visible difference between fitted and removed in every zoom band", () => {
    for (const [px, tier] of [[2.4,"silhouette"],[4.99,"silhouette"],[5,"simple"],[12.99,"simple"],[13,"full"],[192,"full"]] as const) {
      expect.soft(partTier("Jumper", px)).toBe(tier)
      const image = (fitted: number[]) => renderToStaticMarkup(createElement(Jumper, { pattern: "Pair", value: fitted, tier }))
      expect.soft(image([1])).toContain('data-shunt="1-2"')
      expect.soft(image([])).not.toContain("data-shunt")
      expect.soft(image([]).match(/data-post=/g)).toHaveLength(2)
    }
  })

  it("reveals only the contact exported by the Open746I-C VBAT link", () => {
    const pin = open746ic.pins.find(pin => pin.id === "VBAT")!
    const link = open746ic.parts.find(p => p.id === "VBATJ")!
    if (link.type !== "switch") throw Error("Missing VBAT jumper")
    expect.soft(pin.x).toBeCloseTo(link.x + (link.vertical ? 0 : link.span!), 2)
    expect.soft(pin.y).toBeCloseTo(link.y + (link.vertical ? link.span! : 0), 2)
    const image = (fitted: number[]) => renderToStaticMarkup(createElement(Jumper, { pattern: "Pair", value: fitted, contacts: { 2: pin }, tier: "full" }))
    expect.soft(image([1])).not.toContain('data-pin=')
    expect.soft(image([])).toContain('data-pin="VBAT"')
    expect.soft(image([]).match(/data-marker=/g)).toHaveLength(1)
  })
})

describe("Open746I-C POWER JMP", () => {
  const contacts = {
    3: open746ic.pins.find(pin => pin.id === "VBAT")!,
    4: open746ic.pins.find(pin => pin.id === "VREF+")!,
  }

  it("maps both lower posts to separate 3.3 V switches and two exported power contacts", () => {
    for (const [id, pin] of [["VBATJ", contacts[3]], ["VREFJ", contacts[4]]] as const) {
      const part = open746ic.parts.find(item => item.id === id)!
      if (part.type !== "switch") throw Error(id)
      expect.soft(pin.kind).toBe("power")
      expect.soft(part.initial?.on).toBe(true)
      expect.soft(pin.x).toBeCloseTo(part.x, 2)
      expect.soft(pin.y).toBeCloseTo(part.y + part.span!, 2)
      expect.soft(open746ic.model).toContainEqual({ kind: "SW", a: pin.id, b: "$3v3", part: id, closed: "on" })
    }
  })

  it("leaves all three legends in place and exposes only uncovered contacts", () => {
    for (const [fitted, pins] of [[[1,2],[]], [[1],["VREF+"]], [[2],["VBAT"]], [[],["VBAT","VREF+"]]] as const) {
      const svg = renderToStaticMarkup(createElement(Jumper, {
        pattern: "Double", value: fitted, contacts, tier: "full",
        postLabels: ["3.3V", "3.3V", "VBAT", "VREF+"], postLabelSize: 1.016,
      }))
      expect.soft([...svg.matchAll(/data-pin="([^"]+)"/g)].map(m => m[1])).toEqual(pins)
      expect.soft([...svg.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map(m => m[1])).toEqual(["3.3V","VBAT","VREF+"])
      expect.soft(svg.match(/data-marker=/g) ?? []).toHaveLength(pins.length)
    }
  })
})

describe("Open746I-C JMP5", () => {
  const names = ["PB8","PB9","A5","A4","PF6","PF7"]
  const legends = (pitch: number, size = 1.016, mirror = false) => postLegends("Dual selector",names,pitch,size,mirror)

  it("agrees with the two independent CN3 circuits on Waveshare sheet 4", () => {
    for (const [position, id, cn3, port, fitted] of [
      [1,"JMP5_A5_PB8","CN3-6","PB8",false], [2,"JMP5_A5","CN3-6","PF6",true],
      [3,"JMP5_A4_PB9","CN3-5","PB9",false], [4,"JMP5_A4","CN3-5","PF7",true],
    ] as const) {
      const contact = open746ic.pins.find(pin => pin.id === cn3)!
      const route = open746ic.parts.find(part => part.id === id)!
      const signal = open746ic.pins.find(pin => pin.mcu === port)!
      expect.soft(route.type === "switch" && !!route.initial?.on, id).toBe(fitted)
      expect.soft(open746ic.model, id).toContainEqual({ kind: "SW", a: cn3, b: signal.id, part: id, closed: "on" })
      const pair = jumperLayout("Dual selector", [position]).pairs[0]
      expect.soft(pair.map(post => names[post-1]).sort(),id).toEqual([contact.label,port].sort())
    }
  })

  it("keeps each name beside its own post and reverses sides without mirroring the letters", () => {
    for (const pitch of [.4,2.54,5.08]) for (const mirror of [false,true]) {
      const { posts } = jumperLayout("Dual selector", [], pitch)
      const labels = legends(pitch,1.016,mirror)
      expect.soft(labels).toHaveLength(6)
      for (const label of labels) {
        const post = posts[label.post-1]
        const side = Math.sign(post.x) * (mirror ? -1 : 1)
        expect.soft(label.text).toEqual(names[label.post-1])
        expect.soft(label.x * side).toBeGreaterThan(pitch)
        expect.soft(label.y).toBeCloseTo(post.y)
        expect.soft(label.size).toBeLessThanOrEqual(pitch / 1.2)
      }
    }
  })

  it("rejects malformed post sizes and compensates for board rotation separately from mirroring", () => {
    for (const size of [NaN,Infinity,-1,0]) expect(() => legends(2.54,size)).toThrow()
    for (const boardRotation of [0,90,180,270]) {
      const image = renderToStaticMarkup(createElement(Jumper, {
        pattern: "Dual selector", value: [2,4], tier: "full", postLabels: names, postLabelSize: 1.016, angle: 180, mirror: true, viewRotation: boardRotation,
      }))
      const correction = [0,270].includes(boardRotation) ? 180 : 0
      const angles = [...image.matchAll(/data-post-label="\d"[^>]*rotate\((\d+)\)/g)].map(match => Number(match[1]))
      expect.soft(angles).toEqual(Array(6).fill(correction))
    }
  })

  it("retains six names through cap moves and only drops them at silhouette scale", () => {
    for (const tier of ["full","simple","silhouette"] as const) for (const fitted of [[2,4], [1,4], [2,3], [1,3], []]) {
      const image = renderToStaticMarkup(createElement(Jumper, { pattern: "Dual selector", value: fitted, tier, postLabels: names, postLabelSize: 1.016, angle: 180, mirror: true }))
      expect.soft([...image.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map(m => m[1])).toEqual(tier === "silhouette" ? [] : names)
      expect.soft(image).not.toContain("data-pin=")
    }
    const blank = postLegends("Dual selector",["A","B","","D"," ","F"],2.54,1)
    expect.soft(blank.map(label => label.post)).toEqual([1,2,4,6])
  })
})
