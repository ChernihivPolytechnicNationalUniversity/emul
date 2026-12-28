import { describe, expect, it } from "vitest"
import { clientIp } from "../../backend/api/src/client-ip"

describe("the visitor's address behind Cloudflare", () => {
  it("is Cloudflare's word only when Cloudflare is the one asking", () => {
    expect(clientIp({ "x-real-ip": "162.158.1.1", "cf-connecting-ip": "203.0.113.7" }, "10.0.0.1")).toBe("203.0.113.7")
    expect(clientIp({ "x-real-ip": "2606:4700::1", "cf-connecting-ip": "203.0.113.7" }, "10.0.0.1")).toBe("203.0.113.7")
    expect(clientIp({ "x-real-ip": "198.51.100.9", "cf-connecting-ip": "203.0.113.7" }, "10.0.0.1")).toBe("198.51.100.9")
    expect(clientIp({}, "10.0.0.1")).toBe("10.0.0.1")
  })
})
