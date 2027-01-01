import { describe, expect, it } from "vitest"
import { allowed, crypt, hopOne, hopTwo } from "@/net/ble/packet"
import { confirmOf, shortKey } from "@/net/ble/pairing"
import { Exchange, f4, f5, f6, g2 } from "@/net/ble/secure"
import { measured } from "@/net/ble/values"
import { aesEncrypt, aesKeySchedule } from "@/net/crypto"

const bytes = (hex: string) => Uint8Array.from(hex.match(/../g)!, (v) => parseInt(v, 16))
const reversed = (hex: string) => bytes(hex).reverse()
const hex = (v: Uint8Array | null) => v && Array.from(v, (b) => b.toString(16).padStart(2, "0")).join("")

describe("bluetooth le", () => {
  it("encrypts, hops and pairs as the sample data of the Core Specification (Vol 6, Part C, 1 and 3; Vol 3, Part H, 2.2)", () => {
    const session = aesEncrypt(aesKeySchedule(bytes("4c68384139f574d836bcf34e9dfb01bf")), bytes("0213243546576879acbdcedfe0f10213"))
    expect.soft(hex(session), "session key").toBe("99ad1b5226a37e3e058e3b8e27c2c666")
    const keys = aesKeySchedule(session)
    const iv = bytes("24abdcbabebaafde")
    for (const [central, first, sealed] of [[true, 0x0f, "9fcda7f448"], [false, 0x07, "a34c13a415"]] as const) {
      expect.soft(hex(crypt(keys, iv, 0, central, first, bytes("06"), false)), `sealed, central ${central}`).toBe(sealed)
      expect.soft(hex(crypt(keys, iv, 0, central, first, bytes(sealed), true)), `opened, central ${central}`).toBe("06")
      expect.soft(crypt(keys, iv, 1, central, first, bytes(sealed), true), "a packet repeated").toBeNull()
    }
    const all = allowed(bytes("ffffffff1f"))
    const nine = allowed(bytes("0006e0001e"))
    expect.soft([0, 1, 2, 3].map((n) => hopTwo(0x8e89bed6, n, all)), "37 channels").toEqual([25, 20, 6, 21])
    expect.soft([6, 7, 8].map((n) => hopTwo(0x8e89bed6, n, nine)), "9 channels").toEqual([23, 9, 34])
    expect.soft(hopOne(30, 10, nine), "algorithm 1 remaps an unused channel 3 to the fourth used").toEqual({ unmapped: 3, channel: 22 })
    const zero = new Uint8Array(16)
    const from = { bytes: reversed("a1a2a3a4a5a6"), random: true }
    const to = { bytes: reversed("b1b2b3b4b5b6"), random: false }
    expect.soft(hex(confirmOf(zero, reversed("5783d52156ad6f0e6388274ec6702ee0"), reversed("07071000000101"), reversed("05000800000302"), from, to).reverse()), "c1").toBe("1e1e3fef878988ead2a74dc5bef13b86")
    expect.soft(hex(shortKey(zero, reversed("000f0e0d0c0b0a091122334455667788"), reversed("010203040506070899aabbccddeeff00")).reverse()), "s1").toBe("9a1fe1f0e8b0f49b5b4216ae796da062")
  })

  it("agrees on keys as the sample data of LE Secure Connections (Vol 3, Part H, 2.3.5.6.1 and appendix D)", () => {
    const [u, v] = ["20b003d2f297be2c5e2c83a7e9f9a5b9eff49111acf4fddbcc0301480e359de6", "55188b3d32f6bb9a900afcfbeed4e72a59cb9ac2f19d7cfb6b4fdd49f47fc5fd"].map(reversed)
    const one = new Exchange(bytes("3f49f6d4a3c55f3874c9b3e3d2103f504aff607beb40b7995899b8a6cd3c1abd"))
    const other = new Exchange(bytes("55188b3d32f6bb9a900afcfbeed4e72a59cb9ac2f19d7cfb6b4fdd49f47fc5fd"))
    const shared = one.shared(other.open)
    expect.soft(hex(one.open.slice(0, 32).reverse()), "public key").toBe(hex(u.slice().reverse()))
    expect.soft(hex(shared), "both sides").toBe(hex(other.shared(one.open)))
    expect.soft(one.shared(bytes("01".repeat(64))), "a key off the curve").toBeNull()
    const [first, second] = ["d5cb8454d177733effffb2ec712baeab", "a6e8e7cc25a75f6e216583f7ff3dc4cf"].map(reversed)
    const a = { bytes: reversed("56123737bfce"), random: false }
    const b = { bytes: reversed("a713702dcfc1"), random: false }
    expect.soft(hex(f4(u, v, first, 0).reverse()), "f4").toBe("f2c916f107a9bd1cf1eda1bea974872d")
    const keys = f5(reversed("ec0234a357c8ad05341010a60a397d9b99796b13b4f866f1868d34f373bfa698"), first, second, a, b)
    expect.soft(hex(keys.ltk.slice().reverse()), "f5, long term key").toBe("6986791169d7cd23980522b594750a38")
    expect.soft(hex(keys.mac.slice().reverse()), "f5, check key").toBe("2965f176a1084a02fd3f6a20ce636e20")
    expect.soft(hex(f6(keys.mac, first, second, reversed("12a3343bb453bb5408da42d20c2d0fc8"), reversed("010102"), a, b).reverse()), "f6").toBe("e3c473989cd0e8c5d26c0b09da958f61")
    expect.soft(g2(u, v, first, second), "g2").toBe(0x2f9ed5ba % 1e6)
  })

  it("shows what a thermometer sends in the units of the GATT Specification Supplement", () => {
    const shown = [["2a6e", "6608"], ["2a6e", "0cfe"], ["2a6e", "0080"], ["2a6f", "8813"], ["2a6d", "cd760f00"], ["2a19", "57"], ["2a6e", "66"], ["2a56", "01"]].map(([uuid, value]) => measured(uuid, bytes(value)))
    expect(shown).toEqual(["21.50 °C", "-5.00 °C", "not known", "50.00 %", "101345.3 Pa", "87 %", null, null])
  })
})
