import * as React from "react"
import type { openAir } from "./air"
import type { Bluetooth } from "./ble/bluetooth"
import { appliancesOf, type NetDoc } from "./doc"
import type { Network } from "./network"
import type { PanView } from "./pan-view"
import type { Appliances } from "./thread/appliance"

const REFRESH_MS = 60

type Session = { network: Network; openAir: typeof openAir; air: string; startBluetooth: () => Bluetooth; hearPan: () => PanView; plugIn: () => Appliances }

export function useNetwork(doc: NetDoc, needed: boolean, running: boolean) {
  const [session, setSession] = React.useState<Session | null>(null)
  const resetNetwork = React.useCallback(() => setSession(null), [])
  const network = session?.network
  const [bluetooth, setBluetooth] = React.useState<Bluetooth | null>(null)
  const [pan, setPan] = React.useState<PanView | null>(null)
  const [appliances, setAppliances] = React.useState<Appliances | null>(null)
  const [version, changed] = React.useReducer((n: number) => n + 1, 0)

  React.useEffect(() => {
    if (!needed || session) return
    let cancelled = false
    void Promise.all([import("./network"), import("./air"), import("./ble/air"), import("./ble/bluetooth"), import("./pan"), import("./pan-view"), import("./thread/appliance")]).then(([{ Network }, { openAir }, { bleName, openBle }, { Bluetooth }, { openPan }, { PanView }, { Appliances }]) => {
      const air = `emul-air-${crypto.randomUUID()}`
      if (!cancelled) setSession({ network: new Network(), openAir, air, startBluetooth: () => new Bluetooth(openBle(bleName(air))), hearPan: () => new PanView(openPan(air)), plugIn: () => new Appliances(air) })
    })
    return () => { cancelled = true }
  }, [needed, session])

  React.useEffect(() => {
    if (!session) return
    const { network, openAir, air, startBluetooth, hearPan, plugIn } = session
    const line = openAir(air)
    const phone = startBluetooth()
    const mesh = hearPan()
    const things = plugIn()
    let timer = 0
    network.send = (m) => line.post(m)
    network.onChange = phone.onChange = mesh.onChange = things.onChange = () => {
      timer ||= window.setTimeout(() => {
        timer = 0
        changed()
      }, REFRESH_MS)
    }
    line.listen((m) => network.take(m))
    setBluetooth(phone)
    setPan(mesh)
    setAppliances(things)
    line.post({ t: "offers", offers: network.offers() })
    line.post({ t: "apart", apart: network.apart })
    line.post({ t: "cabled", boards: network.cabled })
    return () => {
      window.clearTimeout(timer)
      network.send = () => {}
      network.onChange = () => {}
      line.close()
      phone.close()
      setBluetooth(null)
      mesh.close()
      setPan(null)
      things.close()
      setAppliances(null)
      network.unplugBoards()
      network.apply({ devices: [], cables: [] })
    }
  }, [session])
  React.useLayoutEffect(() => {
    if (!network) return
    network.apply(doc)
    changed()
  }, [network, doc])

  React.useEffect(() => appliances?.apply(appliancesOf(doc)), [appliances, doc])
  React.useEffect(() => appliances?.run(running), [appliances, running])

  return { network, bluetooth, pan, appliances, air: session?.air, version, resetNetwork }
}
