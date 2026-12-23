import { cells } from "./layout"
import { LCD_LINES_PER_ROW, lcdPins } from "./lcd-connector"
import open746 from "./open746i-c"
import { ribbonNames, ribbonOutline } from "./ribbon-shape"

const mount = open746.parts.find(p => p.kind === "TemporaryRibbon")!
const x = cells(mount.x)
const y = cells(mount.y)
const rows = [lcdPins.slice(0,LCD_LINES_PER_ROW),lcdPins.slice(LCD_LINES_PER_ROW)]
const pins = rows.flatMap((row,i) => row.map((pin,j) => ({ ...pin, x: x+j-(LCD_LINES_PER_ROW-1)/2, y: y+i-1/2 })))

export const ribbon = { body: ribbonOutline(x,y), pins, x, y, ...ribbonNames(x,y,rows.map(row => row.map(p => p.label))) }

export { ribbonBounds } from "./ribbon-shape"
