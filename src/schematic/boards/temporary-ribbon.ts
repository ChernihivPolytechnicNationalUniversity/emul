import type { Point } from "@/schematic/types"
import { LCD_LINES_PER_ROW, lcdPins } from "./lcd-connector"
import { ribbonNames, ribbonOutline } from "./ribbon-shape"

const rows = [lcdPins.slice(0,LCD_LINES_PER_ROW),lcdPins.slice(LCD_LINES_PER_ROW)]
const labels = rows.map(row => row.map(p => p.label))

export function ribbonAt(x: number, y: number) {
  const pins = rows.flatMap((row,i) => row.map((pin,j) => ({ ...pin, x: x+j-(LCD_LINES_PER_ROW-1)/2, y: y+i-1/2 })))
  return { body: ribbonOutline(x,y), pins, x, y, ...ribbonNames(x,y,labels) }
}

const drawn = new Map<string,ReturnType<typeof ribbonAt>>()

const middle = (values: readonly number[]) => (Math.min(...values)+Math.max(...values))/2

export function ribbonOn(contacts: readonly Point[]) {
  const [x,y] = [middle(contacts.map(p => p.x)),middle(contacts.map(p => p.y))]
  const key = x+"/"+y
  const known = drawn.get(key) ?? ribbonAt(x,y)
  drawn.set(key,known)
  return known
}

export { ribbonBounds } from "./ribbon-shape"
