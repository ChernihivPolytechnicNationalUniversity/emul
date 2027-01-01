import { describe, expect, it } from "vitest"
import { CODE, makeCoap, parseCoap, TYPE } from "@/net/thread/coap"
import { parseDataset } from "@/net/thread/dataset"

const bytes = (hex: string) => Uint8Array.from(hex.match(/../g)!, (v) => parseInt(v, 16))

describe("coap of the thread appliances", () => {
  it("speak CoAP as the first example of RFC 7252, appendix A", () => {
    const asked = { type: TYPE.CON, code: CODE.GET, id: 0x7d34, token: new Uint8Array(), path: "temperature", payload: new Uint8Array() }
    const sent = bytes("40017d34bb" + "74656d7065726174757265")
    expect(makeCoap(asked)).toEqual(sent)
    expect(parseCoap(sent)).toEqual(asked)
    expect(parseCoap(bytes("60457d34ff" + "32322e352043"))).toMatchObject({ type: TYPE.ACK, code: CODE.CONTENT, payload: new TextEncoder().encode("22.5 C") })
  })

  it("take a dataset with a channel, a network, a key and a prefix, and no other", () => {
    const whole = "000300000f" + "01021234" + "0304656d756c" + "051000112233445566778899aabbccddeeff" + "0708fddead00beef0000"
    expect(parseDataset(whole)).toMatchObject({ channel: 15, pan: 0x1234, name: "emul", prefix: bytes("fddead00beef0000"), stamp: null })
    expect([whole.slice(10), whole.slice(0, -2), whole.replace("00000f", "00001b"), "hello", ""].map(parseDataset)).toEqual([null, null, null, null, null])
  })
})
