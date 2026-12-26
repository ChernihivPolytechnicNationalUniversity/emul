import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { it, expect } from "vitest"
import { partTier } from "@/schematic/detail"
import { DcConnector } from "@/components/field/DcConnector"
import { UsbConnector } from "@/components/field/UsbConnector"
import { dcExamples, usbExamples } from "@/components/field/connector-examples"

for (const part of [...usbExamples.allKinds,...dcExamples.allKinds]) {
  it(part.connector+" loses fine detail without changing the plug position or contact target", () => {
    for (const plugged of [true,false]) {
      const render = (cellPx: number) => {
        const props = { g:(n: number) => n*2.54,value:plugged,tier:partTier(part.type === "usb" ? "UsbConnector" : "DcConnector",cellPx),name:part.label,keyboard:true,onChange:() => {} }
        return renderToStaticMarkup(part.type === "usb"
          ? createElement(UsbConnector,{ ...props,part,textScale:1,partText:() => undefined })
          : createElement(DcConnector,{ ...props,part }))
      }
      const full = render(12)
      const simple = render(7)
      const tiny = render(4)
      expect(tiny).toContain('data-tier="silhouette"')
      expect(simple).toContain('data-tier="simple"')
      expect(full).toContain('data-tier="full"')
      expect(tiny.length).toBeLessThan(simple.length)
      expect(simple.length).toBeLessThan(full.length)
      for (const image of [simple,tiny]) {
        expect(image).not.toContain("<text")
        expect(image).toContain('aria-pressed="'+plugged+'"')
        for (const pattern of [/translateX\([^)]+\)/, /<rect[^>]+fill-transparent[^>]+>/]) {
          const target = full.match(pattern)![0]
          expect(image).toContain(target)
        }
      }
      expect(render(12)).toBe(full)
    }
  })
}
