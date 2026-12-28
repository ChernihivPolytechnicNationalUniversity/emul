import { Computer, Lan, Router } from "@/net/lan"
import { describe, type PacketRow } from "@/net/network"
import { decode, formatIp, parseIp } from "@/net/packet"

export const scenarios = {
  DHCP: { board: "Nucleo-F429ZI", chip: "LAN8742A", bus: "RMII", connector: "Shielded", peer: "Router", task: "Get an address" },
  ICMP: { board: "Netduino Plus 2", chip: "ENC28J60", bus: "SPI1", connector: "Plastic", peer: "Computer", task: "Ping the board" },
  UDP: { board: "Arduino Uno + Shield 2", chip: "W5500", bus: "SPI", connector: "Shielded", peer: "Computer", task: "Echo a reading" },
} as const
export type Scenario = keyof typeof scenarios
export type Frame = { protocol: PacketRow["kind"] | "ICMP"; outbound: boolean; message: string; bytes: number }

const boardIp = parseIp("192.168.1.100")!
const peerIp = parseIp("192.168.1.1")!
const address = (ip: number) => ({ ip, mask: 0xffffff00, gateway: null, dns: null })

// A fresh simulated LAN per trace keeps the ARP lookup visible. Both endpoints
// use the bench stack. A board name describes the example, not a running MCU.
export function exchange(scenario: Scenario) {
  const lan = new Lan()
  const board = new Computer(lan, "02:45:4d:55:00:10", scenario === "DHCP" ? null : address(boardIp))
  const peerMac = "02:45:4d:55:00:01"
  const frames: Frame[] = []
  lan.onFrame = frame => {
    const packet = decode(frame)!
    const { kind, text } = describe(packet)
    const outbound = packet.src === board.mac
    const udp = packet.ip?.udp
    const message = kind === "UDP" && udp ? `${udp.from} → ${udp.to}   ${new TextDecoder().decode(udp.data)}`
      : packet.ip?.icmp ? "Echo " + (outbound ? "reply" : "request") + "   " + formatIp(packet.ip.dst)
      : text
    frames.push({ outbound, protocol: kind === "PING" ? "ICMP" : kind, message, bytes: frame.length })
  }
  if (scenario === "DHCP") {
    new Router(lan, peerMac, peerIp)
    board.requestAddress()
  } else {
    const pc = new Computer(lan, peerMac, address(peerIp))
    if (scenario === "ICMP") pc.ping(boardIp)
    else {
      const port = 8888
      pc.sockets.set(port, (ip, udp) => pc.send({ dst: ip.src, udp: { from: port, to: udp.from, data: udp.data } }))
      board.send({ dst: peerIp, udp: { from: 49152, to: port, data: new TextEncoder().encode("23.5 C") } })
    }
  }
  return frames
}
