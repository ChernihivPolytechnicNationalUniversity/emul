import { partTier } from "@/schematic/detail"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { Jumper } from "@/components/field/Jumper"
import { open746ic } from "@/schematic/components/open746i-c"
import { jumperLayout, jumperPatterns, postLegends, toggleJumper, type JumperPattern } from "@/schematic/jumper"
import { signedTurn } from "@/schematic/part-label"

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
    for (const pattern of ["Three posts","Power block"] as JumperPattern[]) expect.soft(() => jumperLayout(pattern, [1,2]), pattern).toThrow("Conflicting jumper positions")
    expect.soft(() => jumperLayout("Pair", [1,1])).toThrow("Conflicting jumper positions")
    for (const position of [0,2,1.5]) expect.soft(() => jumperLayout("Pair", [position]), String(position)).toThrow("Invalid jumper position")
    for (const pitch of [NaN,0,Infinity,-1]) expect.soft(() => jumperLayout("Pair", [], pitch), String(pitch)).toThrow("Invalid jumper pitch")
  })

  it.each(["top", "bottom", "left", "right"] as const)("keeps a %s caption off its post labels", (side) => {
    for (const [pattern, postLabels] of [["Three posts", ["U5V", "VCC", "E5V"]], ["Double", ["3.3V", "3.3V", "VBAT", "VREF"]], ["Pair", ["PA9", "TXD"]]] as const) {
      const label = { text: "JP1", side, gap: .4, offset: 0, size: 1.15, angle: 0 }
      const svg = renderToStaticMarkup(createElement(Jumper, { pattern, value: [], tier: "full", postLabels, label }))
      const [, x, y] = /data-feature="label"[^>]*translate\((-?[\d.]+) (-?[\d.]+)\)/.exec(svg)!.map(Number)
      const caption = { x, y, w: 3 * .6 * 1.15, h: 1.15 * .72 }
      for (const name of postLegends(pattern, postLabels, 2.54, 1.1)) {
        const [w, h] = [name.text.length * .6 * name.size, name.size * .72]
        const out = (name.anchor === "end" ? -w : w) / 2
        const upright = name.angle % 180 !== 0
        const box = upright ? { x: name.x, y: name.y + out, w: h, h: w } : { x: name.x + out, y: name.y, w, h }
        const clear = Math.max(Math.abs(box.x - caption.x) - (box.w + caption.w) / 2, Math.abs(box.y - caption.y) - (box.h + caption.h) / 2)
        expect.soft(clear, `${pattern}: JP1 against ${name.text}`).toBeGreaterThan(0)
      }
    }
  })

  it("moves one cap at a time and removes a cap by selecting it again", () => {
    expect.soft(toggleJumper("Three posts", [1], 2)).toEqual([2])
    expect.soft(toggleJumper("Power block", [1], 3)).toEqual([3])
    expect.soft(toggleJumper("Double", [2], 1)).toEqual([1,2])
    expect.soft(toggleJumper("Dual selector", [1,4], 2)).toEqual([2,4])
    expect.soft(toggleJumper("Dual selector", [2,4], 4)).toEqual([2])
    expect.soft(toggleJumper("Dual selector", [2], 3)).toEqual([2,3])
    for (const pair of [[1,2],[3,4]]) expect.soft(() => jumperLayout("Dual selector", pair), pair.join()).toThrow("Overlapping caps")
    expect.soft(() => toggleJumper("Pair", [], 2)).toThrow("Invalid jumper position")
  })

  it("keeps a visible difference between fitted and removed in every zoom band", () => {
    for (const [px, tier] of [[2.4,"silhouette"],[4.99,"silhouette"],[5,"simple"],[12.99,"simple"],[13,"full"],[192,"full"]] as const) {
      expect.soft(partTier("Jumper", px), `${px} ${tier}`).toBe(tier)
      const image = (fitted: number[]) => renderToStaticMarkup(createElement(Jumper, { pattern: "Pair", value: fitted, tier }))
      expect.soft(image([1]), `${px} ${tier}`).toContain('data-shunt="1-2"')
      expect.soft(image([]), `${px} ${tier}`).not.toContain("data-shunt")
      expect.soft(image([]).match(/data-post=/g), `${px} ${tier}`).toHaveLength(2)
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
      expect.soft(pin.kind, `${id} ${pin.id}`).toBe("power")
      expect.soft(part.initial?.on, `${id} ${pin.id}`).toBe(true)
      expect.soft(pin.x, `${id} ${pin.id}`).toBeCloseTo(part.x, 2)
      expect.soft(pin.y, `${id} ${pin.id}`).toBeCloseTo(part.y + part.span!, 2)
      expect.soft(open746ic.model, `${id} ${pin.id}`).toContainEqual({ kind: "SW", a: pin.id, b: "$3v3", part: id, closed: "on" })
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
      expect.soft(labels, `${pitch} ${mirror}`).toHaveLength(6)
      for (const label of labels) {
        const post = posts[label.post-1]
        const side = Math.sign(post.x) * (mirror ? -1 : 1)
        expect.soft(label.text, `${pitch} ${mirror}`).toEqual(names[label.post-1])
        expect.soft(label.x * side, `${pitch} ${mirror}`).toBeGreaterThan(pitch)
        expect.soft(label.y, `${pitch} ${mirror}`).toBeCloseTo(post.y)
        expect.soft(label.size, `${pitch} ${mirror}`).toBeLessThanOrEqual(pitch / 1.2)
      }
    }
  })

  it("rejects malformed post sizes and compensates for board rotation separately from mirroring", () => {
    for (const size of [NaN,Infinity,-1,0]) expect.soft(() => legends(2.54,size), String(size)).toThrow("Invalid post label size")
    for (const boardRotation of [0,90,180,270]) {
      const image = renderToStaticMarkup(createElement(Jumper, {
        pattern: "Dual selector", value: [2,4], tier: "full", postLabels: names, postLabelSize: 1.016, angle: 180, mirror: true, viewRotation: boardRotation,
      }))
      const correction = [0,270].includes(boardRotation) ? 180 : 0
      const angles = [...image.matchAll(/data-post-label="\d"[^>]*rotate\((\d+)\)/g)].map(match => Number(match[1]))
      expect.soft(angles, `${boardRotation}`).toEqual(Array(6).fill(correction))
    }
  })

  it("reads the names of a turned bank from the left or from below, each still beside its post", () => {
    for (const [pattern, { columns, rows }] of Object.entries(jumperPatterns)) for (const angle of [0,90,180,270]) for (const mirror of [false,true]) {
      const texts = Array.from({ length: columns*rows },(_,i) => "POST" + i)
      const seen = (view?: { turn?: number; mirror?: boolean }) => postLegends(pattern as JumperPattern,texts,2.54,1.1,mirror,angle,view)
      const middles = (names: ReturnType<typeof seen>) => names.map(({ x,y,angle: turn,anchor,text,size }) => {
        const reach = (anchor === "end" ? -1 : 1) * text.length * .3 * size, radians = turn * Math.PI / 180
        return [text,(x + reach * Math.cos(radians)).toFixed(6),(y + reach * Math.sin(radians) + 0).toFixed(6)].map(value => value.replace("-0.000000","0.000000"))
      })
      const views = [0,90,180,270].flatMap(turn => [false,true].map(viewMirror => ({ turn,mirror: viewMirror })))
      const says = (view: typeof views[number]) => [pattern,angle,mirror,view.turn,view.mirror].join(" ")
      for (const view of views) expect.soft(middles(seen(view)),says(view)).toEqual(middles(seen()))
      for (const view of views.filter(({ turn,mirror }) => turn || mirror)) {
        const shown = new Set(seen(view).map(name => signedTurn(view.turn + angle + name.angle)))
        expect.soft(shown.size,says(view)).toBe(1)
        for (const at of shown) expect.soft([-90,0],says(view)).toContain(at)
      }
    }
    expect(postLegends("Three posts",["3.3V","VBAT","VREF+"],2.54,1.1).map(name => name.angle),"at rest as on the real board").toEqual([90,90,90])
  })

  it("retains six names through cap moves and only drops them at silhouette scale", () => {
    for (const tier of ["full","simple","silhouette"] as const) for (const fitted of [[2,4], [1,4], [2,3], [1,3], []]) {
      const image = renderToStaticMarkup(createElement(Jumper, { pattern: "Dual selector", value: fitted, tier, postLabels: names, postLabelSize: 1.016, angle: 180, mirror: true }))
      expect.soft([...image.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map(m => m[1]), `${tier}`).toEqual(tier === "silhouette" ? [] : names)
      expect.soft(image, `${tier}`).not.toContain("data-pin=")
    }
    const blank = postLegends("Dual selector",["A","B","","D"," ","F"],2.54,1)
    expect.soft(blank.map(label => label.post)).toEqual([1,2,4,6])
  })
})
