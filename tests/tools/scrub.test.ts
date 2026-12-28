import { describe, expect, it } from "vitest"
import { slowestScript } from "@/lib/telemetry/frames"
import { scrubLinks, scrubMessage, scrubUrl } from "@/lib/telemetry/scrub"

describe("what leaves the page", () => {
  it("never carries a share or a room id", () => {
    expect(scrubUrl("https://emul.digituni.org/s/Abc123?x=1#y")).toBe("https://emul.digituni.org/s/…")
    expect(scrubUrl("https://emul.digituni.org/r/room-7/extra")).toBe("https://emul.digituni.org/r/…/extra")
    expect(scrubLinks('fetch "https://emul.digituni.org/s/Abc123" failed')).toBe('fetch "https://emul.digituni.org/s/…" failed')
    expect(scrubUrl("https://emul.digituni.org/assets/index-1.js")).toBe("https://emul.digituni.org/assets/index-1.js")
  })
  it("keeps an error's own words and drops what it quotes", () => {
    expect(scrubMessage(`Unexpected token 'x', "int secret = 5;" is not valid JSON`)).toBe("Unexpected token “…”, “…” is not valid JSON")
    expect(scrubMessage("“My diploma” could not be read")).toBe("“…” could not be read")
    expect(scrubMessage("Can't read the part, it doesn't load")).toBe("Can't read the part, it doesn't load")
  })
  it("names a slow script by file and place", () => {
    const script = (duration: number, sourceURL: string) => ({ duration, sourceURL, sourceCharPosition: 42, invokerType: "event-listener" })
    expect(slowestScript([script(10, "https://x/assets/a.js"), script(90, "https://x/assets/b.js?v=1")])).toBe("b.js:42")
    expect(slowestScript([script(10, "")])).toBe("event-listener")
    expect(slowestScript([])).toBe("")
  })
})
