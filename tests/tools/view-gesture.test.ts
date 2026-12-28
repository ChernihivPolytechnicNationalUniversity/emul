/**
 * The Logic waveform under the hands (src/components/logic/view-gesture.ts): what a wheel, a
 * trackpad's pinch and swipe, and two fingers do to the view, and that the time under the pointer
 * (or between the fingers) stays there. The deltas are as browsers report them: a mouse notch as
 * deltaY ±100 px in Chrome on Windows, multiples of ~4 px on a Mac, 3 lines in Firefox (deltaMode
 * 1); a trackpad swipe as a few px and its momentum as whole 50s; a pinch, and a Windows
 * ctrl+notch, as ctrl+wheel. No device is guessed: one clamped formula.
 */
import { describe, expect, it } from "vitest"
import { MAX_SPAN, MIN_SPAN, glide, onWheel, panBy, pinch, zoomAt, type View } from "@/components/logic/view-gesture"

const wheel = (deltaY: number, over: Partial<WheelEvent> = {}) => ({ ctrlKey: false, shiftKey: false, deltaMode: 0, deltaX: 0, deltaY, ...over })
/** The capture time at `frac` of the plot's width. */
const timeAt = (v: View, frac: number) => v.end - (1 - frac) * v.span
const v0: View = { end: 1, span: 10e-3 }

describe("zooming keeps the time under the pointer", () => {
  it("about any point, in and out", () => {
    for (const frac of [0, 0.3, 1]) {
      for (const factor of [0.5, 2]) {
        const v = zoomAt(v0, factor, frac)
        expect(v.span, `${frac} ${factor}`).toBeCloseTo(v0.span * factor, 12)
        expect(timeAt(v, frac), `${frac} ${factor}`).toBeCloseTo(timeAt(v0, frac), 12)
      }
    }
  })

  it("stops at the span list's ends", () => {
    expect(zoomAt({ end: 1, span: MIN_SPAN }, 0.5, 0.5).span).toBe(MIN_SPAN)
    expect(zoomAt({ end: 1, span: MAX_SPAN }, 2, 0.5).span).toBe(MAX_SPAN)
  })
})

describe("the wheel", () => {
  const span = (dy: number, over: Partial<WheelEvent> = {}) => onWheel(v0, wheel(dy, over), 0.5, 800).view.span / v0.span

  it("a 100 px notch doubles or halves the span, in Chrome on Windows and on a Mac's multiples of 4", () => {
    expect(span(100)).toBeCloseTo(2, 12)
    expect(span(-100)).toBeCloseTo(0.5, 12)
    expect(span(4.000244140625 * 25)).toBeCloseTo(2, 3)
    expect(onWheel(v0, wheel(100), 0.5, 800).panned).toBe(false)
  })

  it("a trackpad's swipe zooms a little per event, its momentum's whole 50s no more than a notch", () => {
    expect(span(3.5)).toBeCloseTo(2 ** 0.035, 12)
    expect(span(50)).toBeCloseTo(Math.SQRT2, 12)
    expect(span(400)).toBeCloseTo(2, 12)
  })

  it("Firefox's notch in lines steps the 1-2-5 list, from a pinched span back onto it", () => {
    const lines = (span: number, dy: number) => onWheel({ end: 1, span }, wheel(dy, { deltaMode: 1 }), 0.5, 800).view.span
    expect(lines(10e-3, 3)).toBe(20e-3)
    expect(lines(5e-3, -3)).toBe(2e-3)
    expect(lines(3.7e-3, 3)).toBe(5e-3)
    expect(lines(MAX_SPAN, 3)).toBe(MAX_SPAN)
  })

  it("a pinch zooms smoothly; a Windows ctrl+notch is ×2, not ×2.7", () => {
    expect(span(10, { ctrlKey: true })).toBeCloseTo(2 ** 0.2, 12)
    expect(span(-10, { ctrlKey: true })).toBeLessThan(1)
    expect(span(100, { ctrlKey: true })).toBeCloseTo(2, 12)
  })

  it("sideways pans by its pixels (fingers to the left show later time); Shift pans a vertical wheel", () => {
    const side = onWheel(v0, wheel(0.5, { deltaX: 80 }), 0.5, 800)
    expect(side.panned).toBe(true)
    expect(side.view.span).toBe(v0.span)
    expect(side.view.end - v0.end).toBeCloseTo(v0.span * 0.1, 12)
    expect(onWheel(v0, wheel(80, { shiftKey: true }), 0.5, 800).view.end - v0.end).toBeCloseTo(v0.span * 0.1, 12)
    expect(onWheel(v0, wheel(3, { shiftKey: true, deltaMode: 1 }), 0.5, 800).view.end - v0.end).toBeCloseTo(v0.span * 0.1, 12)
  })
})

describe("the fingers", () => {
  it("a drag right shows earlier time, by the pixels' share of the span", () => {
    expect(panBy(v0, 400, 800).end).toBeCloseTo(v0.end - v0.span / 2, 12)
  })

  it("two fingers spread to twice apart halve the span, the time between them under them", () => {
    const v = pinch(v0, 300, 500, 200, 600, 800)
    expect(v.span).toBeCloseTo(v0.span / 2, 12)
    expect(timeAt(v, 400 / 800)).toBeCloseTo(timeAt(v0, 400 / 800), 12)
  })

  it("and moved together they pan with it", () => {
    const v = pinch(v0, 300, 500, 400, 600, 800)
    expect(v.span).toBeCloseTo(v0.span, 12)
    expect(timeAt(v, 500 / 800)).toBeCloseTo(timeAt(v0, 400 / 800), 12)
  })

  it("a flick glides on, slows down and stops", () => {
    let speed = 2000
    let px = 0
    let frames = 0
    while (speed && frames < 1000) {
      const g = glide(speed, 1 / 60)
      px += g.px
      speed = g.speed
      frames++
    }
    expect(speed).toBe(0)
    // About speed / friction in all: a flick at 2000 px/s carries a third of a screen.
    expect(px).toBeGreaterThan(300)
    expect(px).toBeLessThan(2000 / 6)
    expect(frames).toBeLessThan(60)
  })

  it("a flick past 8000 px/s counts as 8000", () => {
    expect(glide(50_000, 0.01)).toEqual(glide(8000, 0.01))
  })
})
