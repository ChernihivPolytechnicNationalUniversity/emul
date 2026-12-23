/**
 * 4×4 keypad: firmware/hal/Src/keypad.c scans the matrix every 5 ms — rows R1–R4 on D7–D4,
 * driven low one at a time as open-drain outputs, columns C1–C4 on D3–D0 read with the MCU's
 * internal pull-ups — and prints each newly pressed key on the ST-LINK virtual COM port.
 */
import { CpuIcon } from "lucide-react"
import { uart } from "../code/circuit"
import { example } from "../example"
import { nucleoApp } from "../projects"

export const nucleoKeypad = example({
  id: "nucleo-keypad",
  name: "Nucleo 4×4 keypad",
  description: "Matrix keypad scanned every 5 ms (open-drain rows on D7–D4, pulled-up columns on D3–D0), debounced over two scans; each new key goes to the serial terminal. Hold 1, 2 and 4 to see the diode-less matrix ghost a 5.",
  icon: CpuIcon,
  projects: [{ ref: "U1", load: nucleoApp("keypad") }],
  circuit(c) {
    const u = c.part("nucleo-f429zi", { at: [0, 0] })
    // The VCP pins stand either side of CN1; the terminal sits up and to the right, clear of
    // the USB cable, so the two wires nest.
    const term = c.part("serial-terminal", { at: [31, -9], props: { baud: "115200" } })
    c.join(uart(u.pin("TX"), u.pin("RX")), uart(term.pin("TX"), term.pin("RX")), { tx: [{ y: -8 }], rx: [{ y: -6 }] })
    // D7..D0 meet the keypad's header, which points down: nested L-shaped wires, none crossing.
    const kp = c.part("keypad-4x4", { at: [37, 8] })
    const matrix = [["D7", "R1"], ["D6", "R2"], ["D5", "R3"], ["D4", "R4"], ["D3", "C1"], ["D2", "C2"], ["D1", "C3"], ["D0", "C4"]] as const
    matrix.forEach(([pin, line], k) => c.wire(u.pin(pin), kp.pin(line), [{ x: 38 + k }]))
  },
})
