import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { changed, checkedNetwork, DEFAULT_NETWORK } from "@/net/doc"
import { Computer, Lan } from "@/net/lan"
import { bytesOfHex, describeMqtt, headerOf, isBrokerName, matches, MqttBroker, packetOf, validFilter, type Pipe } from "@/net/mqtt"
import { Network } from "@/net/network"

const utf8 = new TextEncoder()
const str = (t: string) => Uint8Array.of(0, utf8.encode(t).length, ...utf8.encode(t))
const id = (n: number) => Uint8Array.of(n >> 8, n & 255)
type Will = { topic: string; text: string; retain?: boolean }
const hello = (name: string, { clean = true, will, protocol = "MQTT", level = 4, keepAlive = 15 }: { clean?: boolean; will?: Will; protocol?: string; level?: number; keepAlive?: number } = {}) =>
  packetOf(1, 0, str(protocol), Uint8Array.of(level, (clean ? 2 : 0) | (will ? 4 : 0) | (will?.retain ? 32 : 0)), id(keepAlive), str(name), ...(will ? [str(will.topic), str(will.text)] : []))
const publish = (topic: string, text: string, qos = 0, n = 1, retain = false) => packetOf(3, (qos << 1) | (retain ? 1 : 0), str(topic), ...(qos ? [id(n)] : []), utf8.encode(text))
const subscribe = (filter: string, qos = 0, n = 1) => packetOf(8, 2, id(n), str(filter), Uint8Array.of(qos))

function client(broker: MqttBroker) {
  const heard: string[] = []
  const pipe: Pipe & { open: boolean } = {
    open: true,
    patient: false,
    onData: () => {},
    onClose: () => {},
    close: () => void (pipe.open = false),
    write: (b) => {
      const h = headerOf(b)!
      const body = b.subarray(h.start)
      const size = (body[0] << 8) | body[1]
      const qos = (h.flags >> 1) & 3
      heard.push(h.type === 3 ? `${new TextDecoder().decode(body.subarray(2, 2 + size))}=${new TextDecoder().decode(body.subarray(2 + size + (qos ? 2 : 0)))} q${qos}${h.flags & 1 ? " r" : ""}${h.flags & 8 ? " dup" : ""}` : `${h.type}:${[...body].join(",")}`)
    },
  }
  broker.accept(pipe)
  return { pipe, send: (...packets: Uint8Array[]) => packets.forEach((p) => pipe.onData(p)), take: () => heard.splice(0) }
}

describe("MQTT topics", () => {
  it.each([
    ["sport/tennis/player1/#", "sport/tennis/player1", true],
    ["sport/tennis/player1/#", "sport/tennis/player1/score/wimbledon", true],
    ["sport/#", "sport", true],
    ["sport/tennis/+", "sport/tennis/player1/ranking", false],
    ["sport/+", "sport", false],
    ["sport/+", "sport/", true],
    ["+/+", "/finance", true],
    ["+", "/finance", false],
    ["#", "$SYS/uptime", false],
    ["$SYS/#", "$SYS/uptime", true],
  ])("%s against %s: %s", (filter, topic, yes) => expect(matches(filter, topic)).toBe(yes))
  it.each([["sport/tennis#", false], ["sport/#/x", false], ["sport+", false], ["+/tennis/#", true], ["", false]])("filter %j is valid: %s", (filter, yes) => expect(validFilter(filter)).toBe(yes))
  it("public brokers are known by name, other hosts are not", () => {
    expect(["broker.hivemq.com", "test.mosquitto.org", "mqtt3.thingspeak.com", "broker.emqx.io", "mqtt"].every(isBrokerName)).toBe(true)
    expect(["example.com", "mybroker.com", "api.telegram.org"].some(isBrokerName)).toBe(false)
  })
})

describe("the MQTT broker", () => {
  it("expires a silent client 1.5 keep-alive intervals after its last complete packet and publishes its will once", () => {
    vi.useFakeTimers()
    try {
      const broker = new MqttBroker()
      const watch = client(broker)
      watch.send(hello("watch", { keepAlive: 0 }), subscribe("#"))
      watch.take()
      const a = client(broker)
      a.send(hello("lamp", { keepAlive: 1, will: { topic: "lamp/online", text: "no" } }))
      vi.advanceTimersByTime(900)
      a.send(packetOf(12, 0))
      vi.advanceTimersByTime(1499)
      expect.soft(a.pipe.open).toBe(true)
      a.send(Uint8Array.of(0xc0))
      vi.advanceTimersByTime(1)
      expect.soft(a.pipe.open).toBe(false)
      expect.soft(broker.online.map((c) => c.id)).toEqual(["watch"])
      expect.soft(watch.take()).toEqual(["lamp/online=no q0"])
      a.pipe.onClose(null)
      vi.advanceTimersByTime(60_000)
      expect.soft(watch.take()).toEqual([])
      expect.soft(watch.pipe.open).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
  it("passes a message to whoever subscribed, at the lower of both QoS", () => {
    const broker = new MqttBroker()
    const [a, b] = [client(broker), client(broker)]
    a.send(hello("a"), subscribe("lamp/+", 1, 7))
    expect(a.take()).toEqual(["2:0,0", "9:0,7,1"])
    b.send(hello("b"), publish("lamp/set", "on"), publish("lamp/set", "off", 2, 9), publish("door", "open"))
    expect(a.take()).toEqual(["lamp/set=on q0", "lamp/set=off q1"])
    expect(b.take()).toEqual(["2:0,0", "5:0,9"])
    expect(broker.topics.map((t) => [t.name, t.count])).toEqual([["door", 1], ["lamp/set", 2]])
  })
  it("a QoS 2 message sent twice arrives once", () => {
    const broker = new MqttBroker()
    const a = client(broker)
    a.send(hello("a"), subscribe("x", 2), publish("x", "1", 2, 5), publish("x", "1", 2, 5), packetOf(6, 2, id(5)))
    expect(a.take()).toEqual(["2:0,0", "9:0,1,2", "5:0,5", "x=1 q2", "5:0,5", "7:0,5"])
  })
  it("keeps a retained message for later subscribers until an empty one clears it", () => {
    const broker = new MqttBroker()
    const a = client(broker)
    a.send(hello("a"), publish("t", "20", 0, 0, true), subscribe("t"))
    expect(a.take().at(-1)).toBe("t=20 q0 r")
    a.send(publish("t", "", 0, 0, true))
    const b = client(broker)
    b.send(hello("b"), subscribe("t"))
    expect(b.take()).toEqual(["2:0,0", "9:0,1,0"])
  })
  it("clearing the log keeps what is retained; deleting that is a step of its own", () => {
    const broker = new MqttBroker()
    broker.publish("qa/test", utf8.encode("retained hello"), true, "You")
    broker.publish("qa/test", utf8.encode("device hello"), false, "a")
    broker.publish("other", utf8.encode("x"), false, "a")
    const topic = () => broker.topics.map((t) => [t.name, t.count, new TextDecoder().decode(t.last.payload), t.retained && new TextDecoder().decode(t.retained)])
    expect(topic()).toEqual([["other", 1, "x", null], ["qa/test", 2, "device hello", "retained hello"]])
    broker.clearLog()
    expect(broker.messages).toEqual([])
    expect(topic()).toEqual([["qa/test", 0, "device hello", "retained hello"]])
    const a = client(broker)
    a.send(hello("a"), subscribe("qa/#"))
    expect(a.take().at(-1)).toBe("qa/test=retained hello q0 r")
    broker.forget("qa/test")
    expect(broker.topics).toEqual([])
    const b = client(broker)
    b.send(hello("b"), subscribe("qa/#"))
    expect(b.take()).toEqual(["2:0,0", "9:0,1,0"])
  })
  it("sends from the panel at the QoS picked, bytes as they are", () => {
    const broker = new MqttBroker()
    const a = client(broker)
    a.send(hello("a"), subscribe("x", 2))
    a.take()
    for (const qos of [0, 1, 2] as const) broker.publish("x", bytesOfHex("41 42")!, false, "You", qos)
    expect(a.take()).toEqual(["x=AB q0", "x=AB q1", "x=AB q2"])
  })
  it.each([["01 FF 7a", [1, 255, 122]], ["0x01,0xff", [1, 255]], ["01ff7a", [1, 255, 122]], ["5", [5]], ["", []], ["123", null], ["zz", null], ["01 g", null]])("reads %j as bytes", (text, bytes) => {
    expect(bytesOfHex(text) && [...bytesOfHex(text)!]).toEqual(bytes)
  })
  it("tells the last will after a lost connection, not after a goodbye", () => {
    const broker = new MqttBroker()
    const watcher = client(broker)
    watcher.send(hello("w"), subscribe("#"))
    watcher.take()
    for (const polite of [true, false]) {
      const a = client(broker)
      a.send(hello("a", { will: { topic: "a/online", text: "no" } }))
      if (polite) a.send(packetOf(14, 0))
      else a.pipe.onClose(null)
    }
    expect(watcher.take()).toEqual(["a/online=no q0"])
  })
  it("a lasting session gets what it missed, marked as a repeat", () => {
    const broker = new MqttBroker()
    const a = client(broker)
    a.send(hello("a", { clean: false }), subscribe("t", 1))
    a.pipe.onClose(null)
    broker.accept(client(broker).pipe)
    const b = client(broker)
    b.send(hello("b"), publish("t", "1", 1, 3), publish("t", "2"))
    const again = client(broker)
    again.send(hello("a", { clean: false }))
    expect(again.take()).toEqual(["2:1,0", "t=1 q1 dup"])
  })
  it("the same name connecting again takes over", () => {
    const broker = new MqttBroker()
    const [a, b] = [client(broker), client(broker)]
    a.send(hello("lamp"))
    b.send(hello("lamp"))
    expect([a.pipe.open, b.pipe.open]).toEqual([false, true])
    expect(broker.online.map((c) => c.id)).toEqual(["lamp"])
  })
  it("reads packets cut anywhere and closes on nonsense", () => {
    const broker = new MqttBroker()
    const a = client(broker)
    for (const byte of [...hello("a"), ...subscribe("t"), ...publish("t", "x".repeat(200))]) a.send(Uint8Array.of(byte))
    expect(a.take()).toEqual(["2:0,0", "9:0,1,0", `t=${"x".repeat(200)} q0`])
    for (const bad of [publish("t", "1"), utf8.encode("GET / HTTP/1.1\r\n\r\n"), hello("x", { protocol: "HTTP" })]) {
      const c = client(broker)
      c.send(bad)
      expect(c.pipe.open).toBe(false)
    }
    const five = client(broker)
    five.send(hello("five", { level: 5 }))
    expect(five.take()).toEqual(["2:0,1"])
    expect(five.pipe.open).toBe(false)
  })
})

describe("the broker on the router", () => {
  it("answers on port 1883 with nothing set up, survives a new address, and can be turned off", async () => {
    const net = new Network()
    net.apply(DEFAULT_NETWORK)
    const got: number[] = []
    let ended = false
    const open = (address: string) => net.openLine("computer-1", { kind: "tcp", address, port: 1883 }, { data: (_, d) => got.push(...d), end: () => (ended = true) })
    const line = await open("broker.hivemq.com")
    line.send(hello("pc"))
    line.send(publish("t", "1", 0, 0, true))
    expect(got).toEqual([32, 2, 0, 0])
    expect(net.log.filter((r) => r.kind === "MQTT").map((r) => r.text)).toEqual(["Connect", "Connected", "Publish t"])
    const moved = changed(DEFAULT_NETWORK, "router", { ip: "10.0.0.1" })
    net.apply(moved)
    expect(net.brokerOf("router")!.topics.map((t) => t.name)).toEqual(["t"])
    expect(net.brokerOf("router")!.online).toEqual([])
    const off = changed(moved, "router", { mqtt: false })
    net.apply(off)
    expect(net.brokerOf("router")).toBeNull()
    ended = false
    await open("10.0.0.1")
    expect(ended).toBe(true)
    expect(checkedNetwork(off)!.devices[0].mqtt).toBe(false)
  })
  it("names a packet for the log", () => {
    expect(describeMqtt(publish("lamp/set", "on"))).toBe("Publish lamp/set")
    expect(describeMqtt(packetOf(12, 0))).toBe("Ping")
  })
})

function wirelessBench() {
  const network = new Network()
  const ap = "router"
  network.apply({ devices: [{ ...DEFAULT_NETWORK.devices[0], poolSize: 1 }], cables: [] })
  const down = new Map<string, (frame: Uint8Array) => void>()
  network.send = (m) => {
    if (m.t === "down") down.get(m.board)?.(m.frame)
  }
  function join(board: string, mac: string) {
    let timeUs = 5_000_000
    const lan = new Lan()
    const host = new Computer(lan, mac)
    const port = lan.attach((frame) => network.take({ t: "up", board, ap, frame, timeUs }))
    down.set(board, port.send)
    network.take({ t: "joined", board, ap, mac })
    host.requestAddress()
    function advance(ms: number) {
      timeUs += ms * 1000
      network.take({ t: "clock", board, timeUs })
    }
    return { host, advance }
  }
  const lamp = join("lamp", "02:00:00:00:00:01")
  const broker = network.brokerOf(ap)!
  const connect = async () => {
    const pipe = lamp.host.connect(lamp.host.address!.gateway!, 1883)
    await Promise.resolve()
    pipe.write(hello("lamp", { will: { topic: "lamp/online", text: "no" } }))
    expect(broker.online.map((c) => c.id)).toEqual(["lamp"])
    return pipe
  }
  return { ...lamp, broker, connect, join, network }
}

describe("deadlines on a wireless board", () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it("keeps the connected lamp during a 30 second pause while a browser client expires", async () => {
    const { broker, connect, join } = wirelessBench()
    await connect()
    const pc = client(broker)
    pc.send(hello("pc"))
    join("other", "02:00:00:00:00:02").advance(60_000)
    vi.advanceTimersByTime(30_000)
    expect.soft(pc.pipe.open).toBe(false)
    expect.soft(broker.online.map((c) => c.id)).toEqual(["lamp"])
    expect.soft(broker.messages).toEqual([])
  })

  it("accepts PINGREQ every 15 board seconds at a tenth of real time", async () => {
    const { broker, connect, advance } = wirelessBench()
    const pipe = await connect()
    const replies: number[] = []
    pipe.onData = (data) => replies.push(...data)
    for (let i = 1; i <= 45; i++) {
      vi.advanceTimersByTime(10_000)
      advance(1000)
      if (i % 15 === 0) pipe.write(packetOf(12, 0))
    }
    const pong = packetOf(13, 0)
    expect.soft(replies).toEqual([...pong, ...pong, ...pong])
    expect.soft(broker.messages).toEqual([])
  })

  it("drops a silent lamp once at 22.5 board seconds after its last complete ping", async () => {
    const { broker, connect, advance, network } = wirelessBench()
    const pipe = await connect()
    advance(15_000)
    pipe.write(packetOf(12, 0))
    advance(22_499)
    pipe.write(Uint8Array.of(0xc0))
    expect(broker.online).toHaveLength(1)
    advance(1)
    expect.soft(broker.online).toEqual([])
    expect.soft(broker.messages).toMatchObject([{ topic: "lamp/online", payload: utf8.encode("no") }])
    advance(30_000)
    network.unplugBoards()
    expect(broker.messages).toHaveLength(1)
  })

  it("keeps the only DHCP address through a paused day and releases it after one simulated day", () => {
    const { host, advance, join } = wirelessBench()
    const day = 86_400_000
    expect(host.address).not.toBeNull()
    vi.advanceTimersByTime(day)
    const other = join("other", "02:00:00:00:00:02").host
    expect.soft(other.address).toBeNull()
    advance(day - 1)
    other.requestAddress()
    expect.soft(other.address).toBeNull()
    advance(1)
    other.requestAddress()
    expect(other.address?.ip).toBe(host.address!.ip)
  })

  it("counts the remaining lease on the wall clock once the board leaves", () => {
    const { host, advance, join, network } = wirelessBench()
    advance(86_399_000)
    network.unplugBoards()
    vi.advanceTimersByTime(999)
    const other = join("other", "02:00:00:00:00:02").host
    expect(other.address).toBeNull()
    vi.advanceTimersByTime(1)
    other.requestAddress()
    expect(other.address?.ip).toBe(host.address!.ip)
  })
})
