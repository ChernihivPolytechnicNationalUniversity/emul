import ch340g from "./modules/usb-uart-ch340g"
import cp2102 from "./modules/usb-uart-cp2102"
import ft232rl from "./modules/usb-uart-ft232rl"

export const moduleLayouts = {
  "usb-uart-ch340g": ch340g,
  "usb-uart-cp2102": cp2102,
  "usb-uart-ft232rl": ft232rl,
}
