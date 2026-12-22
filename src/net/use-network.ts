import * as React from "react"
import { openAir } from "./air"
import type { NetDoc } from "./doc"
import { Network } from "./network"

const REFRESH_MS = 60

export function useNetwork(doc: NetDoc) {
  const [network] = React.useState(() => new Network())
  const [air] = React.useState(() => `emul-air-${crypto.randomUUID()}`)
  const [version, changed] = React.useReducer((n: number) => n + 1, 0)

  React.useEffect(() => {
    const line = openAir(air)
    let timer = 0
    network.send = (m) => line.post(m)
    network.onChange = () => {
      timer ||= window.setTimeout(() => {
        timer = 0
        changed()
      }, REFRESH_MS)
    }
    line.listen((m) => network.take(m))
    line.post({ t: "offers", offers: network.offers() })
    line.post({ t: "apart", apart: network.apart })
    return () => {
      window.clearTimeout(timer)
      network.send = () => {}
      network.onChange = () => {}
      line.close()
    }
  }, [air, network])
  React.useLayoutEffect(() => {
    network.apply(doc)
    changed()
  }, [network, doc])

  return { network, air, version }
}
