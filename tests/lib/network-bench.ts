import { openAir } from "@/net/air"
import { bleName, openBle } from "@/net/ble/air"
import { Bluetooth } from "@/net/ble/bluetooth"
import { Network } from "@/net/network"
import type { NetDoc } from "@/net/doc"
import type { Schematic } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { spawnNodeCore } from "../../scripts/lib/core-threads"

let benches = 0

/** A bench whose boards share one network with the page's computer. Close it, or its air stays open. */
export function networkBench(doc: Schematic, { workers = false } = {}) {
  const air = `network-bench-${process.pid}-${benches++}`
  const network = new Network()
  const line = openAir(air)
  line.listen((m) => network.take(m))
  network.send = (m) => line.post(m)
  const phone = new Bluetooth(openBle(bleName(air)))
  const loop = new SimLoop()
  if (workers) loop.spawnCore = () => spawnNodeCore()
  loop.air = air
  loop.setDoc(doc)
  loop.setParts({ ...doc.parts })
  loop.setRunning(true)
  let clock = 0
  const advance = async (seconds: number, done: () => boolean = () => false) => {
    const end = clock + seconds * 1000
    while (clock < end && !done()) {
      loop.advance((clock += 10))
      await new Promise((r) => setTimeout(r, 0)) // the frames cross between the loop and the network
    }
  }
  return {
    loop,
    network,
    phone,
    advance,
    set(net: NetDoc) {
      network.apply(net)
      line.post({ t: "cabled", boards: network.cabled })
    },
    /** The page a board serves, as the computer's browser reads it. */
    async page(address: string, path = "") {
      let body = ""
      void network.browse("computer-1", { method: "GET", url: `http://${address}/${path}` }).then((r) => (body = new TextDecoder().decode(r.body)))
      await advance(3, () => !!body)
      return body
    },
    close() {
      network.unplugBoards()
      phone.close()
      loop.setRunning(false)
      loop.air = null
      line.close()
    },
  }
}
