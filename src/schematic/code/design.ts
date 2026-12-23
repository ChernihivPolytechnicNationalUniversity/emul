import type { FieldKey } from "../fields"
import type { TextAnchor } from "../geometry"
import type { HdlModule, PartState, Rotation } from "../types"

export type Cell = readonly [x: number, y: number]
export type PinEnd = { readonly part: string; readonly pin: string }
export type NodeEnd = { readonly node: string }
export type End = PinEnd | NodeEnd

export type DesignPart = {
  readonly ref: string
  readonly def: string
  readonly at: Cell
  readonly rotation?: Rotation
  readonly mirror?: boolean
  readonly props?: Readonly<Record<string, string>>
  readonly states?: Readonly<Record<string, PartState>>
  readonly labels?: Partial<Record<FieldKey, readonly [x: number, y: number, anchor?: TextAnchor]>>
}

export type LinkKind = "wire" | "straight" | "touch"
export type DesignLink = { readonly kind: LinkKind; readonly from: End; readonly to: End; readonly via?: readonly Cell[] }
export type PortKind = "signal" | "power" | "ground"
export type DesignPort = { readonly kind: PortKind; readonly optional?: boolean; readonly end: End }
export type DesignModule = { readonly ref: string; readonly module: string; readonly ports: Readonly<Record<string, DesignPort>> }

export type Design = {
  readonly version: 1
  readonly name: string
  readonly parts: readonly DesignPart[]
  readonly nodes: readonly { readonly id: string; readonly at: Cell }[]
  readonly links: readonly DesignLink[]
  readonly nets: readonly { readonly name: string; readonly ends: readonly End[] }[]
  readonly free: readonly PinEnd[]
  readonly modules: readonly DesignModule[]
  readonly library?: readonly HdlModule[]
}

declare const checked: unique symbol
export type CheckedDesign = Design & { readonly [checked]: true }

export const isNode = (end: End): end is NodeEnd => "node" in end
export const endKey = (end: End) => (isNode(end) ? `node ${end.node}` : `${end.part}:${end.pin}`)
