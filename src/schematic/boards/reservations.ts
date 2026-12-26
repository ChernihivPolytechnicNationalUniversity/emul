import { soonShapes, type SoonColor, type SoonShape, type SoonSockets } from "@/schematic/soon"

type Drawing = { shapes: SoonShape[]; sockets?: SoonSockets }
const dark = "Dark grey", light = "Light grey", black = "Black", metal = "Grey"

function rect(color: SoonColor,x1: number,y1: number,x2: number,y2: number): SoonShape {
  return { kind:"Rectangle",color,x1,y1,x2,y2 }
}

function hole(color: SoonColor,x: number,y: number,rx: number,ry: number): SoonShape {
  return { kind:"Ellipse",color,x1:x-rx,y1:y-ry,x2:x+rx,y2:y+ry }
}

function comb(count: number,x: number,y: number,step: number,width: number,depth: number) {
  return Array.from({length:count},(_,i) => rect(dark,x+i*step,y,x+i*step+width,y+depth))
}

function header(columns: number,rows: number,shrouded = false): Drawing {
  const shapes = shrouded ? [
    rect(black,0,0,100,100), rect(metal,4,12,96,88), rect(dark,6,16,94,83), rect(light,44,0,56,13),
  ] : [rect(metal,0,0,100,100),rect(light,2,4,98,96)]
  return { shapes,sockets:{ columns,rows,...shrouded ? { inset:.11,depth:.82 } : { inset:.02 } } }
}

const ethernet = [
  rect(black,3,8,97,97),rect(metal,0,6,100,89),rect(light,4,4,96,85),
  ...comb(8,18,0,9,3.8,9),
  rect(dark,12,18,19,38),rect(dark,81,18,88,38),rect(metal,27,23,73,29),
  rect(black,20,81,80,100),rect(dark,34,76,66,92),
  rect(light,4,89,16,97),rect(light,84,89,96,97),
]

const plasticJack = [
  rect(black,0,2,100,94),rect(dark,4,6,96,70),...comb(8,20,0,8,3.4,6),
  rect(metal,30,72,70,92),rect(black,34,76,66,100),
  ...[8,86].flatMap(x => [rect(light,x,20,x+6,34),rect(light,x,48,x+6,62)]),
]

const shunt = [rect(black,0,4,100,96),rect(dark,10,20,90,80),rect(light,34,40,66,60)]

function upright(shapes: SoonShape[],x1: number,y1: number,x2: number,y2: number): SoonShape[] {
  const x = (percent: number) => x1+percent*(x2-x1)/100, y = (percent: number) => y1+percent*(y2-y1)/100
  return shapes.map(s => ({ ...s,x1:x(s.y1),y1:y(s.x1),x2:x(s.y2),y2:y(s.x2) }))
}

function pins(count: number,x: number,y1: number,y2: number,rx: number,ry: number) {
  const step = (y2-y1)/count
  return Array.from({length:count},(_,i) => hole(light,x,y1+step*(i+.5),rx,ry))
}

const discoveryLink = [
  rect(black,10,18,17,98),...pins(6,13.5,18,98,1.8,3.5),
  rect(metal,36,0,44,16),rect(light,38,2,42,14),
  rect(metal,44,30,56,89),rect(light,45,37,55,82),
  rect(metal,68,58,91,81),rect(metal,74,47,85,92),rect(black,71,52,88,87),hole(light,74,58,1.1,2.2),
]

const nucleoLink = [
  rect(light,1.8,2,7.8,28),...pins(2,4.8,2,28,1.8,3.7),
  hole(metal,4.6,81,2.4,4.8),hole(metal,4.6,93,2.4,4.8),
  rect(black,13,25,19,100),...pins(6,16,25,100,1.8,3.7),
  ...upright(shunt,37.7,0,43.7,26),...upright(shunt,37.7,26,43.7,52),
  rect(black,37.7,73,43.7,99),...pins(2,40.7,73,99,1.8,3.7),
  rect(metal,57.85,53.8,63.75,69.2),rect(dark,58.85,55.3,62.75,67.7),
  rect(metal,68.8,46,90,80),rect(metal,71,41.5,87.8,84.5),rect(black,71.2,46.2,87.6,79.8),hole(light,73.6,51,1.1,2.2),
  rect(black,73.4,1,85.4,13),hole(light,76.4,7,1.8,3.7),hole(light,82.4,7,1.8,3.7),
  rect(metal,90,28.5,94,35),rect(black,90,26.5,94,37),
]

const nucleo64Link = [
  rect(black,0,28.6,7.8,97.2),...pins(6,3.9,28.6,97.2,1.8,2.6),
  rect(black,11.7,77.1,19.6,100),...pins(2,15.65,77.1,100,1.8,2.6),
  ...upright(shunt,43.1,0,50.9,22.9),...upright(shunt,43.1,22.9,50.9,45.7),
  hole(metal,56.75,56.2,7.25,10.6),hole(metal,56.75,83.3,7.25,10.6),rect(metal,49.5,56.2,64,83.3),rect(light,51.7,57,61.8,82.5),
  rect(black,76.3,0,92,11.4),hole(light,80.2,5.7,1.8,2.6),hole(light,88.1,5.7,1.8,2.6),
  rect(metal,72.3,47.6,100,78.1),rect(metal,75.8,42.6,96.5,83.1),rect(black,75.4,47.1,96.9,78.6),hole(light,78,50.9,1.1,1.6),
]

const twoColourLed = [
  ...[6,56].flatMap(x => [rect(metal,x,0,x+38,20),rect(metal,x,80,x+38,100)]),
  rect(light,0,9,100,91),...[30,70].flatMap(x => [hole(metal,x,34,13,11),hole(metal,x,66,13,11)]),
]

const pads = [rect(light,0,2,40,98),rect(light,60,2,100,98)]
const openBridge = [rect(metal,0,0,100,100),...pads]
const fittedLink = [...pads,rect(dark,20,6,80,94)]
const across = (shapes: SoonShape[]): Drawing => ({ shapes:upright(shapes,0,0,100,100) })

const morpho = header(2,36)
const drawings: Record<string,Record<string,Drawing>> = {
  "arduino-uno": {
    ICSP1: header(3,2),
    U3: { shapes: [
      rect(metal,24,44,99,80),rect(metal,39,32,83,96),rect(black,31,38,91,88),hole(light,38,44,3,2.3),
      ...[10,28].flatMap(y => [hole(dark,40,y,6,4.6),hole(dark,68,y,6,4.6)]),
    ] },
  },
  "netduino-plus-2": {
    J7: header(5,2),
    J9: { shapes: plasticJack },
    J8: { shapes: [
      rect(black,4,5,96,97),rect(metal,0,8,100,90),rect(light,3,5,97,88),
      ...comb(8,13,0,10,5,12),
      rect(metal,10,21,90,26),rect(dark,12,32,18,57),rect(dark,82,32,88,57),
      rect(metal,33,48,67,79),rect(light,38,50,62,73),
      rect(dark,8,86,92,94),rect(black,15,91,85,100),rect(light,0,88,9,100),rect(light,91,88,100,100),
    ] },
  },
  "stm32f4-discovery": {
    "ST-LINK": { shapes:discoveryLink },
    CN3: { shapes:[rect(metal,31,1,69,99),...[3,53].flatMap(y => [
      rect(black,35,y,65,y+44),rect(light,45,y+8,55,y+16),rect(light,45,y+28,55,y+36),
    ])] },
    CN4: { shapes:[
      rect(dark,12,3,88,88),rect(black,7,13,93,78),
      ...[15,45,67].flatMap(y => [rect(metal,0,y,11,y+9),rect(metal,89,y,100,y+9)]),
      rect(metal,18,76,82,96),rect(black,23,80,77,100),rect(dark,22,8,78,15),
      hole(metal,50,29,20,11),hole(black,50,29,12,7),
    ] },
    U9: { shapes:[rect(dark,1,5,99,95),rect(light,5,10,95,90),hole(metal,25,50,18,22),hole(black,25,50,12,15)] },
    SB1: { shapes:[rect(light,0,2,46,98),rect(light,54,2,100,98),rect(dark,22,24,78,76)] },
    JP2: header(2,1), JP3: header(2,1),
  },
  "nucleo-f429zi": {
    "ST-LINK": { shapes:nucleoLink },
    LD4: { shapes:[
      rect(light,10,10,39,28),rect(metal,15,13,34,25),
      rect(light,76,6,100,30),...pins(2,88,6,30,8,4),
      ...[78,83,88,93].flatMap(y => [rect(metal,0,y-1.5,7,y+1.5),rect(metal,42,y-1.5,49,y+1.5)]),
      rect(black,6,75,43,98),rect(light,74,78,90,86),
    ] },
    CN11: morpho, CN12: morpho,
    JP3: { shapes:[
      rect(dark,35,1,52,24),rect(light,37,6,50,19),rect(dark,2,47,98,99),rect(metal,36,48,64,98),
      ...[18,50,82].flatMap(x => [hole(light,x,61,6,6),hole(light,x,85,6,6)]),
    ] },
    JP4: { shapes:shunt }, JP5: { shapes:shunt }, JP6: { shapes:shunt }, JP7: { shapes:shunt },
    CN14: { shapes:ethernet },
    SB4: across(fittedLink), SB7: across(fittedLink), SB13: { shapes:fittedLink },
    SB8: across(openBridge), SB9: across(openBridge), SB16: across(openBridge), SB17: across(openBridge),
  },
  "nucleo-l476rg": { "ST-LINK": { shapes:nucleo64Link }, LD1: { shapes:twoColourLed } },
  "usb-i2c-spi-ch341a": { MODE: header(3,1), V3: header(3,1) },
  "open746i-c": {
    "core:P1": header(10,2,true),
    "base:P14": { shapes:[rect(black,0,32,100,68),rect(dark,.8,35,99.2,65)],sockets:{ columns:20,rows:2,inset:.01,depth:.3 } },
  },
}

export function reservationArt(model: string,ref: string) {
  const art = drawings[model]?.[ref]
  if (!art?.shapes) throw Error("Unknown reserved drawing "+model+" "+ref)
  if (soonShapes(art.shapes).length !== art.shapes.length) throw Error("Reserved drawing "+model+" "+ref+" loses shapes")
  return art
}
