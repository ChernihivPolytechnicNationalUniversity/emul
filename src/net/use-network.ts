import * as React from "react"
import type { openAir } from "./air"
import type { NetDoc } from "./doc"
import type { Network } from "./network"

const REFRESH_MS = 60

type Session = { network: Network; openAir: typeof openAir; air: string }

export function useNetwork(doc: NetDoc, needed: boolean) {
  const [session, setSession] = React.useState<Session | null>(null)
  const resetNetwork = React.useCallback(() => setSession(null), [])
  const network = session?.network
  const [version, changed] = React.useReducer((n: number) => n + 1, 0)

  React.useEffect(() => {
    if (!needed || session) return
    let cancelled = false
    void Promise.all([import("./network"), import("./air")]).then(([{ Network }, { openAir }]) => {
      if (!cancelled) setSession({ network: new Network(), openAir, air: `emul-air-${crypto.randomUUID()}` })
    })
    return () => { cancelled = true }
  }, [needed, session])

  React.useEffect(() => {
    if (!session) return
    const { network, openAir, air } = session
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
    line.post({ t: "cabled", boards: network.cabled })
    return () => {
      window.clearTimeout(timer)
      network.send = () => {}
      network.onChange = () => {}
      line.close()
      network.unplugBoards()
      network.apply({ devices: [], cables: [] })
    }
  }, [session])
  React.useLayoutEffect(() => {
    if (!network) return
    network.apply(doc)
    changed()
  }, [network, doc])

  return { network, air: session?.air, version, resetNetwork }
}
