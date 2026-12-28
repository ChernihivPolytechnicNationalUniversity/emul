import { describe, expect, it } from "vitest"
import { HOME, stepped, visited } from "@/components/network/page"

describe("the browser's history", () => {
  it("is walked by Back and Forward, and a new page drops what was ahead", () => {
    const two = visited(visited(HOME, "/off"), "/on")
    expect(stepped(two, 1)).toBeNull()
    const back = stepped(two, -1)!
    expect(back.urls[back.at]).toBe("/off")
    expect(stepped(back, -1)).toBeNull()
    expect(stepped(back, 1)).toEqual(two)
    expect(visited(back, "/off")).toBe(back)
    expect(visited(back, "/blink")).toEqual({ urls: ["/off", "/blink"], at: 1 })
  })
})
