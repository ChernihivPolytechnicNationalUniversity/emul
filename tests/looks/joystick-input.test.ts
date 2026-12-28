import { partTier } from "@/schematic/detail"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { Joystick } from "@/components/field/Joystick"
import { joystickAim, joystickTrace, joystickTransform, joystickWidth, rotatedContact, type JoystickDirection } from "@/components/field/joystick-input"
import { contactTrace, openContacts, openDefaults } from "@/components/field/joystick-open746"
import { open746ic } from "@/schematic/components/open746i-c"
import { bounceFlips, bounceSeed } from "@/sim/bounce"
import { DT } from "@/sim/speeds"

const contacts = [
  ["up", "A", "PG2", "P20-14", "JMP4_1"],
  ["right", "B", "PG3", "P20-15", "JMP4_2"],
  ["left", "C", "PD4", "P12-8", "JMP4_3"],
  ["down", "D", "PD5", "P12-10", "JMP4_4"],
  ["center", "CTR", "PI11", "P18-13", "JMP4_5"],
] as const

describe("Open746I-C S1", () => {
  it.each(contacts)("maps %s to the printed direction, MCU and its own ground switch through KEY JMP", (direction, label, mcu, pin, link) => {
    const part = "JOY_" + label
    expect.soft(openContacts[direction]).toEqual({ label, mcu, pin, link, part })
    expect.soft(open746ic.parts).toContainEqual(expect.objectContaining({ type: "button", id: part, mcu, pin }))
    expect.soft(open746ic.pins).toContainEqual(expect.objectContaining({ id: pin, mcu }))
    expect.soft(open746ic.parts).toContainEqual(expect.objectContaining({ id: link, type: "switch", initial: { on: true } }))
    const from = open746ic.pins.find(p => p.mcu === mcu)!.id
    const ground = open746ic.pins.find(p => p.kind === "gnd")!.id
    expect.soft(open746ic.model).toContainEqual({ kind: "SW", a: from, b: "$" + part + "j", closed: "on", part: link })
    expect.soft(open746ic.model).toContainEqual({ kind: "SW", a: "$" + part + "j", b: ground, closed: "pressed", part })
  })

  it("uses the board defaults, with no bouncing power switches or reset", () => {
    expect(openDefaults).toEqual({ bounce: true, bounceMs: 6 })
    expect(open746ic.bounces).toEqual(contacts.map(([, label]) => "JOY_" + label))
  })

  it.each(contacts)("plots the exact U1:%s make and break bursts for the chosen press number", (direction, label) => {
    for (const press of [1, 2, 20]) {
      for (const edge of ["press", "release"] as const) {
        const transition = 2 * (press - 1) + Number(edge === "release")
        const flips = contactTrace(direction, press, edge, 6)
        expect.soft(flips, `${press} ${edge}`).toEqual(bounceFlips(bounceSeed("U1:JOY_" + label, transition), 0, .006))
        expect.soft(flips.at(-1), `${press} ${edge}`).toBeLessThanOrEqual(.006)
        expect.soft(flips.length % 2, `${press} ${edge}`).toBe(0)
        expect.soft(flips.length, `${press} ${edge}`).toBeGreaterThanOrEqual(6)
        for (const [n, time] of flips.entries()) expect.soft(time - (flips[n - 1] ?? 0), `${press} ${edge} ${n}`).toBeGreaterThanOrEqual(3 * DT - 1e-12)
        expect.soft(contactTrace(direction, press, edge, 0), `${press} ${edge}`).toEqual([])
      }
    }
  })
})

describe("five-way joystick", () => {
  it("configures the visible cap independently of the centre target", () => {
    const markup = renderToStaticMarkup(createElement(Joystick, { value: "neutral", tier: "full", capDiameter: 3.8, centerRadius: 1.2 }))
    expect.soft(markup).toContain('data-center-radius="1.2"')
    expect.soft(markup).toContain('r="1.9" stroke="var(--foreground)"')
    expect.soft(joystickAim(1.5, 0, 20, true, 1.2)).toBe("right")
    expect.soft(joystickAim(1.5, 0, 20, true, 2)).toBe("center")
    expect.soft(joystickAim(1.5, 0, 2, true, 1.2)).toBe("center")
  })

  it("keeps each physical contact through quarter turns and leaves the centre in place", () => {
    const up = ["up", "right", "down", "left"]
    for (const rotation of [0, 90, 180, 270] as const) {
      expect.soft(rotatedContact("up", rotation), `${rotation}`).toBe(up[rotation / 90])
      for (const [contact] of contacts) expect.soft(rotatedContact(rotatedContact(contact, rotation), -rotation), `${rotation} ${contact}`).toBe(contact)
      expect.soft(rotatedContact("center", rotation), `${rotation}`).toBe("center")
    }
    for (const rotation of [90, 180, 270] as const) {
      const markup = renderToStaticMarkup(createElement(Joystick, { value: "up", tier: "full", angle: rotation }))
      expect.soft(markup.match(new RegExp('<text [^>]*transform="rotate\\(-' + rotation, "g")), `${rotation}°`).toHaveLength(4)
    }
  })

  it("supports arrows, custom words, both and blank markings without changing the grip", () => {
    const labels = { up: "UP", right: "RIGHT", down: "DOWN", left: "LEFT" }
    expect.soft(joystickWidth({ labels, showLabels: false })).toBe(joystickWidth({ showLabels: false }))
    expect.soft(joystickWidth({ labels })).toBeGreaterThan(joystickWidth({ showLabels: false }))
    for (const arrows of [false, true]) for (const showLabels of [false, true]) {
      const markup = renderToStaticMarkup(createElement(Joystick, {
        tier: "full", value: "right", arrows, showLabels, labels, labelSize: 2.8,
      }))
      expect.soft(markup.match(/<path transform=/g)?.length ?? 0, `${arrows} ${showLabels}`).toBe(arrows ? 4 : 0)
      expect.soft(markup.match(/font-size="2.8"/g)?.length ?? 0, `${arrows} ${showLabels}`).toBe(showLabels ? 4 : 0)
      expect.soft(markup.includes(">RIGHT</text>"), `${arrows} ${showLabels}`).toBe(showLabels)
      expect.soft(markup, `${arrows} ${showLabels}`).toContain(`transform="${joystickTransform("right")}"`)
    }
  })

  it.each(contacts)("generates standalone traces for %s without a board reference", (contact) => {
    const press = joystickTrace(contact, 1, "press", 6)
    expect.soft(press).toEqual(bounceFlips(bounceSeed(contact, 0), 0, .006))
    expect.soft(joystickTrace(contact, 1, "release", 6)).toEqual(bounceFlips(bounceSeed(contact, 1), 0, .006))
    expect.soft(joystickTrace(contact, 2, "press", 6)).toEqual(bounceFlips(bounceSeed(contact, 2), 0, .006))
    expect.soft(joystickTrace(contact, 1, "press", 0)).toEqual([])
    expect.soft(press).not.toEqual(contactTrace(contact, 1, "press", 6))
  })

  it("keeps the centre target wider than the cap and never closes it while crossing between directions", () => {
    expect(joystickAim(1.8, 0, 20, true)).toBe("center")
    expect(joystickAim(2, 0, 20, true)).toBe("center")
    expect(joystickAim(2.01, 0, 20, true)).toBe("right")
    expect(joystickAim(0, 0, 20, false)).toBe("neutral")
    expect(joystickAim(3.55, 0, 20, true)).toBe("right")
    expect(joystickAim(-3.55, 0, 20, true)).toBe("left")
    expect(joystickAim(-3.55, -3.55, 20, true)).toBe("up")
    expect(joystickAim(0, 3.55, 20, true)).toBe("down")
    expect(joystickAim(4, 0, 1, true)).toBe("right")
    expect(joystickAim(2.8, 0, 2, true)).toBe("center")
  })

  it("keeps all six poses distinct and moves a single handle at every detail level", () => {
    const poses: JoystickDirection[] = ["neutral", ...contacts.map(([direction]) => direction)]
    expect(new Set(poses.map(joystickTransform)).size).toBe(poses.length)
    for (const direction of poses) {
      let budget = 42
      for (const tier of ["full", "simple", "silhouette"] as const) {
        const markup = renderToStaticMarkup(createElement(Joystick, { value: direction, tier }))
        expect.soft(markup, `${direction} ${tier}`).toContain('transform="' + joystickTransform(direction) + '"')
        expect.soft(markup, `${direction} ${tier}`).toContain('data-direction="' + direction + '"')
        expect.soft(markup, `${direction} ${tier}`).toMatch(/<circle[^>]* stroke="var\(--foreground\)"/)
        const fill = direction === "center" ? "var(--foreground)" : "var(--secondary)"
        expect.soft(markup, `${direction} ${tier}`).toContain(`fill="${fill}" transform="${joystickTransform(direction)}"`)
        expect.soft(markup, `${direction} ${tier}`).not.toMatch(/NaN|undefined|Infinity/)
        expect.soft(markup.match(/<text\b/g)?.length ?? 0, `${direction} ${tier}`).toBe(tier === "full" ? 4 : 0)
        const nodes = markup.match(/<[a-z]+\b/g)!.length
        expect.soft(nodes, `${direction} ${tier}`).toBeLessThan(budget)
        budget = nodes
      }
    }
  })

  it("uses full, simple and silhouette at the declared boundaries", () => {
    expect([2.4, 4.99, 5, 11.99, 12, 192].map(px => partTier("Joystick",px))).toEqual(["silhouette", "silhouette", "simple", "simple", "full", "full"])
  })
})
