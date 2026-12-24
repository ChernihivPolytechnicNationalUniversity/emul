import type { PacketRow } from "@/net/network"

export const PACKET_COLORS: Record<PacketRow["kind"], string> = { ARP: "bg-amber-600", DHCP: "bg-blue-600", PING: "bg-emerald-600", IP: "bg-violet-600", DNS: "bg-violet-600", mDNS: "bg-violet-600", NTP: "bg-cyan-600", UDP: "bg-teal-600", TCP: "bg-slate-500", HTTP: "bg-rose-600", MQTT: "bg-fuchsia-600", TLS: "bg-indigo-600", FTP: "bg-lime-700", NOW: "bg-orange-600" }
