import type { PropsWithChildren } from "react"
import { useThemeName } from "@/components/field/field-palette"

export function BookLink({ path, children }: PropsWithChildren<{ path: string }>) {
  const theme = useThemeName()
  return <a target="_top" href={"./index.html?path=" + path + "&globals=theme:" + theme}>{children}</a>
}
