import { onTestFinished } from "vitest"
import { openAir } from "@/net/air"
import { AIR_PROP, OBJECT_PROP } from "@/net/air-props"
import type { NetDoc } from "@/net/doc"
import { Network } from "@/net/network"
import type { CoreHost } from "@/sim/core-host"

let airs = 0

/** Boards on one simulated air, each made from its image, and the network of `doc` around them. */
export function shareAir<I, C extends CoreHost>(boards: Record<string, I>, doc: NetDoc, make: (image: I) => { core: C; load: () => void }) {
  const name = `test-${process.pid}-${++airs}`
  const line = openAir(name)
  const network = new Network()
  network.send = (m) => line.post(m)
  line.listen((m) => network.take(m))
  network.apply(doc)
  const cores = Object.entries(boards).map(([id, image]) => {
    const { core, load } = make(image)
    core.configure?.({ [AIR_PROP]: name, [OBJECT_PROP]: id })
    load()
    return core
  })
  onTestFinished(() => {
    network.unplugBoards()
    for (const c of cores) c.dispose()
    line.close()
  })
  /** Runs the boards until `until` holds, at most `seconds` of their time; whether it held. */
  const run = async (until: () => boolean, seconds: number) => {
    const end = Math.max(...cores.map((c) => c.time)) + seconds
    while (!until() && cores[0].time < end) {
      for (const c of cores) if (!c.runUntil(c.time + 0.005)) throw new Error(c.status().halted ?? "stopped")
      await new Promise((r) => setImmediate(r))
    }
    return until()
  }
  /** Runs the boards while the network is at work. */
  const during = async <T>(work: Promise<T>) => {
    let done = false
    const settled = work.finally(() => (done = true))
    settled.catch(() => {})
    await run(() => done, 60)
    return settled
  }
  /** What the boards say on the air from now on. */
  const messages = () => {
    const said: Parameters<Network["take"]>[0][] = []
    const ear = openAir(name)
    ear.listen((m) => void said.push(m))
    onTestFinished(() => ear.close())
    return said
  }
  return { name, network, cores, run, during, messages }
}
