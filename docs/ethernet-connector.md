# EthernetConnector

## Connecting a board

Open the **Network** panel. A board with a modelled Ethernet controller has one numbered port there. Drag from it to a router, a switch or another board. The cable is saved with the network as `board:<object id>`, and removing the board frees the port at the other end.

The socket on the board is not a control. A free cable hangs greyed out in front of it and slides in once the network connects the board, and the board's own lights follow the controller. On the Netduino Plus 2 the ENC28J60 drives the ACT light. On the Nucleo-F429ZI the green light is LED1 of the LAN8742A, lit with the link and blinking with traffic, and the amber one is LED2, lit at 100 Mbit/s. Addresses, packets and protocols stay in the Network panel.

| Layer | Source | Task |
| --- | --- | --- |
| Cable | [doc.ts](../src/net/doc.ts) | Board ends, ports, loops and the saved file |
| Network | [network.ts](../src/net/network.ts) | Joins the board to the simulated devices and logs its frames |
| Bridge | [wire.ts](../src/net/wire.ts) | Carries frames and link state to and from the simulation |
| Controller on a chip of its own | [enc28j60.ts](../src/sim/enc28j60.ts) | Implements `EthernetMac` |
| Controller inside the MCU | [eth.ts](../src/mcu/periph/eth.ts), [lan8742a.ts](../src/mcu/periph/lan8742a.ts) | The STM32 MAC with its DMA, and the PHY behind it |
| Adapter | [core-ethernet.ts](../src/sim/core-ethernet.ts) | Implements `EthernetMac` over the MCU's core, wherever it runs |

To add a board, implement `EthernetMac` in its controller, return it as `ethernet` from the board's digital part, place an `EthernetConnector` in the layout, and set `ethernet: { part }` in the definition. For a MAC inside the MCU add only the pads of its RMII, `ethernet: { part, pads }`: the core is the controller. The panel and the field need no further changes.

The two ends of a cable negotiate. A controller with 10BASE-T only (`tenOnly`) gives its partner a 10 Mbit/s half duplex link, as parallel detection does.

Frames take no time on the wire. A chip that falls behind keeps 64 waiting frames and loses the rest.

## Component preview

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

The [model](../src/schematic/ethernet-connector.ts) follows the [reserved board areas](soon.md). CN14 measures 16.3 × 15.4 mm and J9 measures 14.6 × 20.2 mm before rotation. These estimates are for display. J9 is placed on the Netduino Plus 2 and CN14 on the Nucleo-F429ZI.

## Packet exchange

Choose an example, then use **Play** or **Step**. The arrows show direction relative to the board. Unplugging either end clears the active frame and stops playback. Reduced motion keeps the packet label stationary.

| Example | Board and interface | Sequence |
| --- | --- | --- |
| DHCP | [Nucleo-F429ZI](https://www.st.com/resource/en/user_manual/dm00244518-stm32-nucleo144-boards-mb1137-stmicroelectronics.pdf), LAN8742A over RMII | The router offers and confirms an address. |
| ARP + ICMP | [Netduino Plus 2](https://dlnmh9ip6v2uc.cloudfront.net/datasheets/Dev/dotNET/schematicNetduinoPlus2.pdf), ENC28J60 over SPI1 | A computer resolves the board address and pings it. |
| UDP | Arduino Uno with [Ethernet Shield 2](https://docs.arduino.cc/hardware/ethernet-shield-rev2/), W5500 over SPI | A computer echoes a temperature reading sent to port 8888. |

Each [sequence](../src/components/field/ethernet-frames.ts) uses a fresh [virtual LAN](../src/net/lan.ts). A simulated host takes the board's role. No firmware runs and no packets leave the preview. The table lists the generated frames in advance. Playback slows the exchange for inspection.
