import type { SoonSockets } from "@/components/field/Soon"
import type { SoonColor, SoonShape } from "@/schematic/soon"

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
  return { shapes,sockets:{ columns,rows,inset:shrouded ? .12 : .02 } }
}

const ethernet = [
  rect(black,3,8,97,97),rect(metal,0,6,100,89),rect(light,4,4,96,85),
  ...comb(8,18,0,9,3.8,9),
  rect(dark,12,18,19,38),rect(dark,81,18,88,38),rect(metal,27,23,73,29),
  rect(black,20,81,80,100),rect(dark,34,76,66,92),
  rect(light,4,89,16,97),rect(light,84,89,96,97),
]

const link = [
  rect(light,0,5,100,95),rect(dark,3,10,46,90),rect(dark,54,10,97,90),
  rect(black,18,26,82,74),rect(light,20,38,31,62),rect(light,69,38,80,62),
]

const stLink = [
  rect(black,5,6,12,94),
  ...Array.from({length:6},(_,i) => hole(light,8.5,14+i*14,1.8,3.5)),
  rect(metal,25,0,32,13),rect(light,27,2,30,11),
  rect(metal,38,25,48,82),rect(light,39,32,47,76),
  rect(metal,66,39,93,68),rect(metal,72,28,87,80),rect(black,69,33,90,75),
  hole(light,72,39,1.1,2.2),rect(dark,53,13,58,27),rect(metal,21,68,29,74),
]

const morpho = header(2,36)
const drawings: Record<string,Record<string,Drawing>> = {
  "arduino-uno": {
    ICSP1: header(3,2),
    U3: { shapes: [
      rect(metal,24,44,99,80),rect(metal,39,32,83,96),rect(black,31,38,91,88),hole(light,38,44,3,2.3),
      ...[10,28].flatMap(y => [hole(dark,40,y,6,4.6),hole(dark,68,y,6,4.6)]),
      rect(dark,1,15,13,29),rect(metal,1,42,17,67),rect(dark,1,80,13,95),
    ] },
  },
  "netduino-plus-2": {
    J7: header(5,2),
    J9: { shapes: ethernet },
    J8: { shapes: [
      rect(black,4,5,96,97),rect(metal,0,8,100,90),rect(light,3,5,97,88),
      ...comb(8,13,0,10,5,12),
      rect(metal,10,21,90,26),rect(dark,12,32,18,57),rect(dark,82,32,88,57),
      rect(metal,33,48,67,79),rect(light,38,50,62,73),
      rect(dark,8,86,92,94),rect(black,15,91,85,100),rect(light,0,88,9,100),rect(light,91,88,100,100),
    ] },
  },
  "stm32f4-discovery": {
    "ST-LINK": { shapes:stLink },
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
    "ST-LINK": { shapes:[...stLink,rect(black,30,18,36,40),rect(black,30,43,36,65),rect(dark,76,1,90,12),rect(dark,27,82,33,99)] },
    LD4: { shapes:[
      rect(dark,45,2,76,24),rect(light,48,8,73,18),rect(metal,8,30,26,40),rect(metal,8,45,26,55),
      rect(metal,8,60,26,70),rect(metal,8,75,26,85),rect(dark,58,64,80,91),rect(light,60,69,78,87),
    ] },
    CN11: morpho, CN12: morpho,
    JP3: { shapes:[
      rect(dark,35,1,52,24),rect(light,37,6,50,19),rect(dark,2,47,98,99),rect(metal,36,48,64,98),
      ...[18,50,82].flatMap(x => [hole(light,x,61,6,6),hole(light,x,85,6,6)]),
    ] },
    JP4: header(2,1), JP5: { shapes:link }, JP6: header(2,1), JP7: header(2,1),
    CN14: { shapes:ethernet },
  },
  "open746i-c": {
    "core:P1": header(10,2,true),
    "base:P14": { shapes:[rect(metal,0,22,100,78),rect(light,.5,24,99.5,76)],sockets:{ columns:20,rows:2,inset:.01,depth:.46 } },
  },
}

export function reservationArt(model: string,ref: string) {
  const art = drawings[model]?.[ref]
  if (!art?.shapes) throw Error("Unknown reserved drawing "+model+" "+ref)
  return art
}
