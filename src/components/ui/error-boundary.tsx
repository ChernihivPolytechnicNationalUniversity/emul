import { reportError } from "@/lib/telemetry/report"
import * as React from "react"
import { TriangleAlertIcon } from "lucide-react"
import { Button } from "@/components/ui/button"

type Props = {
  /** What failed, in the message: "The Computer tab". */
  name: string
  children: React.ReactNode
}

type State = { error: Error | null }

/**
 * Keeps a fault in one panel inside it: the panel shows what broke and a way back, the rest of the
 * app (the bench, the other dock tabs, the running simulation) carries on. Without it a throw in
 * any render unmounts the whole tree and the page goes blank. "Try again" renders the panel afresh;
 * a new `key` from the parent (another tab picked) does the same.
 */
export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // Kept in the console with the component stack: the report a user can paste.
    reportError(`panel: ${this.props.name}`, error)
    console.error(`${this.props.name} failed`, error, info.componentStack)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div role="alert" className="grid min-h-0 flex-1 place-items-center p-4 text-center text-xs text-muted-foreground">
        <div className="flex max-w-96 flex-col items-center gap-2">
          <TriangleAlertIcon className="size-5 text-destructive" />
          <p>
            {this.props.name} hit an error and was stopped; the rest of the bench runs on.
            <span className="mt-1 block font-mono text-[0.6875rem] break-all text-destructive/80">{error.message}</span>
          </p>
          <Button size="xs" variant="outline" onClick={() => this.setState({ error: null })}>
            Try again
          </Button>
        </div>
      </div>
    )
  }
}
