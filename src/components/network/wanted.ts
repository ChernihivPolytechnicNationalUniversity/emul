import type { Obstacle, Wanted } from "@/net/doc"

const TEXT: Record<Obstacle, (board: string, ssid: string) => string> = {
  missing: (board, ssid) => `${board} is looking for Wi-Fi “${ssid}”, and there is no such network.`,
  password: (board, ssid) => `${board} and the router have different passwords for “${ssid}”.`,
  band: (board, ssid) => `“${ssid}” is not on 2.4 GHz, the only band of ${board}.`,
  wpa3: (board, ssid) => `“${ssid}” takes WPA3 only, and ${board} knows no newer than WPA2.`,
}
const ACTION: Record<Obstacle, string> = { missing: "Create this network", password: "Use the sketch’s password", band: "Turn on 2.4 GHz", wpa3: "Allow WPA2 too" }

export const wantedText = (board: string, { ssid, why }: Wanted) => TEXT[why](board, ssid)
export const wantedAction = ({ why }: Wanted) => ACTION[why]
