export const PLAYWRIGHT_IMAGE = 'mcr.microsoft.com/playwright:v1.63.0-noble@sha256:eff16c30e6f3f4af0a03fa4b706120d5e9b0891c344a27d64559aff5900a4a27'
export const VISUAL_WS_ENDPOINT_ENV = 'EMUL_VISUAL_WS_ENDPOINT'
export const VISUAL_IN_CONTAINER_ENV = 'EMUL_VISUAL_IN_CONTAINER'

export const runningInVisualContainer = () => process.env[VISUAL_IN_CONTAINER_ENV] === '1'
