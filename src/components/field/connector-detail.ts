export function connectorTier(cellPx: number) {
  return cellPx >= 12 ? "full" : cellPx >= 5 ? "simple" : "silhouette"
}

export type ConnectorTier = ReturnType<typeof connectorTier>
