import { ErrorsInstrumentation, initializeFaro, SessionInstrumentation, WebVitalsInstrumentation, type TransportItem } from "@grafana/faro-web-sdk"
import { OtlpHttpTransport } from "@grafana/faro-transport-otlp-http"
import type { TelemetryConfig } from "@/hooks/use-config"
import { scrubMessage, scrubUrl } from "./scrub"
import type { Item, Sink } from "./report"

const SEND_EVERY_MS = 5000
const LONGEST_MESSAGE = 500
/** Where Faro keeps the visit's random id. */
const SESSION_KEY = "com.grafana.faro.session"

type Payload = {
  value?: string
  context?: Record<string, string>
  stacktrace?: { frames: { filename: string; function: string }[] }
}

function scrubbed(item: TransportItem): TransportItem {
  const { page } = item.meta
  const meta = page?.url ? { ...item.meta, page: { ...page, url: scrubUrl(page.url) } } : item.meta
  if (item.type !== "exception") return { ...item, meta }
  const payload = item.payload as Payload
  const short = (text = "") => scrubMessage(text).slice(0, LONGEST_MESSAGE)
  return {
    ...item,
    meta,
    payload: {
      ...payload,
      value: short(payload.value),
      // Faro adds the error's own cause here.
      context: payload.context && Object.fromEntries(Object.entries(payload.context).map(([k, v]) => [k, short(v)])),
      stacktrace: payload.stacktrace && { frames: payload.stacktrace.frames.map((f) => ({ ...f, filename: scrubUrl(f.filename), function: short(f.function) })) },
    } as TransportItem["payload"],
  }
}

/** Faro would try a batch whose hook throws again and again: what cannot be scrubbed is dropped. */
function scrubbedOrNothing(item: TransportItem): TransportItem | null {
  try {
    return scrubbed(item)
  } catch {
    return null
  }
}

/** Sends to an OpenTelemetry collector's HTTP logs endpoint. One per page: Faro does not start twice. */
export function openFaro({ url, sampling = 1 }: TelemetryConfig, version: string): Sink {
  const faro = initializeFaro({
    transports: [
      new OtlpHttpTransport({
        logsURL: url,
        requestOptions: {
          // A browser takes some 64 KB of keepalive requests at a time and refuses the rest, so only
          // what must outlive the page asks for it.
          get keepalive() {
            return document.visibilityState === "hidden"
          },
        },
        otlpTransform: {
          createMeasurementLogBody: ({ payload }) => payload.type,
          createErrorLogBody: ({ payload }) => `${payload.type}: ${payload.value}`,
        },
      }),
    ],
    app: { name: "emul-web", version, environment: /^(localhost|127\.)/.test(location.hostname) ? "local" : "prod" },
    instrumentations: [new ErrorsInstrumentation(), new WebVitalsInstrumentation(), new SessionInstrumentation()],
    batching: { sendTimeout: SEND_EVERY_MS },
    sessionTracking: { samplingRate: sampling, persistent: false },
    beforeSend: scrubbedOrNothing,
  })
  return {
    push: (item: Item) => {
      const at = { timestampOverwriteMs: item.at, skipDedupe: true }
      if (item.kind === "event") faro.api.pushEvent(item.name, item.attributes, "emul", at)
      else if (item.kind === "measurement") faro.api.pushMeasurement({ type: item.type, values: item.values }, { ...at, context: item.context })
      else faro.api.pushError(item.error, { ...at, context: item.context })
    },
    stop: () => {
      faro.pause()
      faro.instrumentations.remove(...faro.instrumentations.instrumentations)
      sessionStorage.removeItem(SESSION_KEY)
    },
  }
}
