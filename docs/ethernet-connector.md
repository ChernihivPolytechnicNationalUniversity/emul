# EthernetConnector

Open **Field / Connectors / EthernetConnector**. Click the cable or socket, or focus it and press Enter or Space. Changing the housing or board edge keeps the connection. Changing the starting state resets the plug.

## RJ standards

The [SVG component](../src/components/field/EthernetConnector.tsx) uses the same top view, case strokes and cable materials as [USB](../src/components/field/UsbConnector.tsx). The disconnected plug shows fitted contacts in gold and empty positions in outline. A connected plug slides under the lid. The shielded example uses green for link and amber for activity.

The marked lid is the standard drawing. The letter P counts positions and C counts fitted contacts. These examples show the minimum contact set for each telephone wiring scheme.

| Connector | Plug | Occupied positions | Example |
| --- | --- | --- | --- |
| RJ11 | 6P2C | 3, 4 | One telephone line |
| RJ14 | 6P4C | 2–5 | Two telephone lines |
| RJ25 | 6P6C | 1–6 | Three telephone lines |
| RJ45 | 8P8C | 1–8 | Ethernet |

The [CAI wiring guide, Appendix D](https://www.cai.org.uk/index.php/services/technical/downloads/codes-of-practice-and-regulations/49-cop-04-installation-of-home-networks/file#page=24) shows the six-position assignments. The telephone drawings use the [Adam Tech MTJ-662X2 housing](https://datasheet.ersaelectronics.com/static/datasheets/adam-tech/adam-tech-mtj-662x2.pdf) and the [six-position plug width](https://2h-components.de/wp-content/uploads/2018/12/2H-DELTEC-CONNECTOR-small6.pdf#page=196). They demonstrate mechanical connection only.

The [SparkFun socket](https://github.com/fritzing/fritzing-parts/blob/develop/svg/core/breadboard/sparkfun-connectors_rj45-8_breadboard.svg) and [Arduino Ethernet board](https://github.com/fritzing/fritzing-parts/blob/develop/svg/core/breadboard/Arduino_Ethernet_breadboard.svg) in Fritzing informed the housing and its orientation. The [RJ45 illustration](https://commons.wikimedia.org/wiki/File:RJ45.svg) shows the contact row and latch. The component uses local SVG geometry.

The [model](../src/schematic/ethernet-connector.ts) follows the [reserved board areas](soon.md). CN14 measures 16.3 × 15.4 mm and J9 measures 14.6 × 20.2 mm before rotation. These estimates are for display. Both board layouts retain their existing reservations.

## Packet exchange

Choose an example, then use **Play** or **Step**. The arrows show direction relative to the board. Unplugging either end clears the active frame and stops playback. Reduced motion keeps the packet label stationary.

| Example | Board and interface | Sequence |
| --- | --- | --- |
| DHCP | [Nucleo-F429ZI](https://www.st.com/resource/en/user_manual/dm00244518-stm32-nucleo144-boards-mb1137-stmicroelectronics.pdf), LAN8742A over RMII | The router offers and confirms an address. |
| ARP + ICMP | [Netduino Plus 2](https://dlnmh9ip6v2uc.cloudfront.net/datasheets/Dev/dotNET/schematicNetduinoPlus2.pdf), ENC28J60 over SPI1 | A computer resolves the board address and pings it. |
| UDP | Arduino Uno with [Ethernet Shield 2](https://docs.arduino.cc/hardware/ethernet-shield-rev2/), W5500 over SPI | A computer echoes a temperature reading sent to port 8888. |

Each [sequence](../src/components/field/ethernet-frames.ts) uses a fresh [virtual LAN](../src/net/lan.ts). A simulated host takes the board's role. No firmware runs and no packets leave the preview. The table lists the generated frames in advance. Playback slows the exchange for inspection.
