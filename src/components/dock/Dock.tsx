import * as React from "react"
import { ChevronDownIcon, ChevronsRightIcon, ChevronUpIcon, Maximize2Icon, Minimize2Icon } from "lucide-react"
import { CLEAR_OF_PANEL } from "@/hooks/use-mobile"
import { reportBugUrl } from "@/lib/issues"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Splitter } from "@/components/ui/splitter"
import { ErrorBoundary } from "@/components/ui/error-boundary"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu"
import {
  isSplit,
  moveToOther,
  setOpen,
  setHeight,
  setRatio,
  show,
  splitWith,
  toggleMaximized,
  unsplit,
  DEFAULT_HEIGHT,
  DEFAULT_LAYOUT,
  DOCK_TABS,
  MIN_HEIGHT,
  BETA_NOTE,
  BETA_TABS,
  stripBlocks,
  TAB_LABELS,
  type DockLayout,
  type DockTab,
  type Pane,
  type SplitDirection,
} from "./dock-layout"

/** Something new in a tab nobody is looking at: a count, red when it is a fault. */
export type DockBadge = { count: number; error?: boolean; title?: string }

/** Dragged this far below the minimum, the dock folds into its strip instead of stopping. */
const FOLD_SLACK = 48
const TOUCH_ICON = "pointer-coarse:size-9 pointer-coarse:[&_svg]:size-4!"
const DRAG_TYPE = "application/x-emul-dock-tab"

type Props = Omit<React.ComponentProps<"div">, "children"> & {
  layout: DockLayout
  onLayout: (l: DockLayout) => void
  badges?: Partial<Record<DockTab, DockBadge>>
  /** What a tab shows; only the tabs on screen are rendered (a hidden instrument keeps collecting, it just does not draw). */
  render: (tab: DockTab) => React.ReactNode
  cornerFree?: boolean
}

/**
 * The bottom dock: the bench's instruments as tabs, one pane or two. Its top edge sets its height;
 * dragged well below the minimum it folds into the strip of tabs, which stays on screen with the
 * tabs' badges. A double click on a strip's empty part maximises it.
 */
export function Dock({ layout, onLayout, badges, render, cornerFree = false, className, style, ...props }: Props) {
  const maxHeight = () => Math.max(MIN_HEIGHT, Math.min(900, window.innerHeight * (window.innerHeight < 480 ? 0.5 : 0.8)))
  const [dragged, setDragged] = React.useState<number | null>(null)
  const height = Math.min(dragged ?? layout.height, maxHeight())
  const set = (l: DockLayout) => onLayout(l)
  const clamp = (h: number) => Math.min(maxHeight(), Math.max(MIN_HEIGHT, h))
  const reset = () => onLayout({ ...DEFAULT_LAYOUT, open: layout.open, active: [layout.active[0], null] })

  // The top edge (dragging up grows the dock); a drop well under the minimum folds it.
  const top = {
    value: height,
    min: MIN_HEIGHT,
    start: () => height,
    onDrag: (moved: number, start: number) => setDragged(clamp(start - moved)),
    onDrop: (moved: number, start: number) => {
      setDragged(null)
      if (start - moved < MIN_HEIGHT - FOLD_SLACK) return set(setOpen(layout, false))
      set(setHeight(layout, clamp(start - moved)))
    },
    onCancel: () => setDragged(null),
    onStep: (d: 1 | -1) => set(setHeight(layout, clamp(height + d * 16))),
    onReset: () => set(setHeight(layout, DEFAULT_HEIGHT)),
  }

  const root = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const html = document.documentElement
    const put = () => html.style.setProperty("--dock-height", `${el.getBoundingClientRect().height}px`)
    put()
    const seen = new ResizeObserver(put)
    seen.observe(el)
    return () => {
      seen.disconnect()
      html.style.removeProperty("--dock-height")
    }
  }, [])

  const split = isSplit(layout)
  const panes: Pane[] = split ? [0, 1] : [0]
  const body = React.useRef<HTMLDivElement>(null)
  const across = layout.direction === "right"

  const actions = (
    <>
      <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="icon-xs" className={TOUCH_ICON} onClick={() => set(toggleMaximized(layout))} aria-label={layout.maximized ? "Restore dock" : "Maximise dock"} />}>
          {layout.maximized ? <Minimize2Icon /> : <Maximize2Icon />}
        </TooltipTrigger>
        <TooltipContent>{layout.maximized ? "Restore the bench" : "Maximise (double-click the tab strip)"}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="icon-xs" className={TOUCH_ICON} onClick={() => set(layout.open ? setOpen(layout, false) : show(layout, layout.active[0]))} aria-label={layout.open ? "Fold dock" : "Unfold dock"} />}>
          {layout.open ? <ChevronDownIcon /> : <ChevronUpIcon />}
        </TooltipTrigger>
        <TooltipContent>{layout.open ? "Fold into the strip" : "Unfold"}</TooltipContent>
      </Tooltip>
    </>
  )

  return (
    <div
      ref={root}
      data-slot="dock"
      {...props}
      className={cn("relative flex flex-col border-t bg-card text-card-foreground", CLEAR_OF_PANEL, layout.maximized ? "min-h-0 flex-1" : "shrink-0", className)}
      style={{ ...style, height: layout.open && !layout.maximized ? height : undefined }}
      // The dock has menus of its own; the bench's menu stays on the bench.
      onContextMenu={(e) => e.stopPropagation()}
    >
      {layout.open && !layout.maximized && (
        <Splitter orientation="horizontal" label="Resize dock" className="absolute inset-x-0 -top-1 z-10 h-2 after:inset-x-0 after:top-1/2 after:h-0.5 after:-translate-y-1/2 max-md:h-3" {...top} />
      )}
      {!layout.open ? (
        <TabStrip layout={layout} pane="all" badges={badges} onLayout={set} onReset={reset} actions={actions} cornerFree={cornerFree} />
      ) : (
        <div ref={body} className={cn("flex min-h-0 flex-1", across ? "flex-row" : "flex-col")}>
          {panes.map((p) => (
            <React.Fragment key={p}>
              {p === 1 && <RatioSplitter layout={layout} onLayout={set} container={body} />}
              <PaneView
                layout={layout}
                pane={p}
                cornerFree={cornerFree}
                badges={badges}
                onLayout={set}
                onReset={reset}
                actions={p === panes.length - 1 ? actions : null}
                style={split ? { flexBasis: 0, flexGrow: p === 0 ? layout.ratio : 1 - layout.ratio } : undefined}
              >
                {/* A fault in one tab stays in its pane; another tab picked starts it afresh. */}
                <ErrorBoundary key={layout.active[p] ?? layout.active[0]} name={`The ${TAB_LABELS[layout.active[p] ?? layout.active[0]]} tab`}>
                  {render(layout.active[p] ?? layout.active[0])}
                </ErrorBoundary>
              </PaneView>
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  )
}

/** The bar between the two panes: the first pane's share, kept with the layout. */
function RatioSplitter({ layout, onLayout, container }: { layout: DockLayout; onLayout: (l: DockLayout) => void; container: React.RefObject<HTMLDivElement | null> }) {
  const across = layout.direction === "right"
  const extent = () => {
    const r = container.current?.getBoundingClientRect()
    return Math.max(1, (across ? r?.width : r?.height) ?? 1)
  }
  const [dragging, setDragging] = React.useState<number | null>(null)
  const at = (moved: number, start: number) => start / extent() + moved / extent()
  const ratio = dragging ?? layout.ratio
  return (
    <Splitter
      orientation={across ? "vertical" : "horizontal"}
      label="Resize dock panes"
      className={cn("relative z-10 shrink-0 bg-border", across ? "w-px after:inset-y-0 after:-left-1 after:w-2" : "h-px after:inset-x-0 after:-top-1 after:h-2")}
      value={Math.round(ratio * 100)}
      min={20}
      max={80}
      start={() => layout.ratio * extent()}
      onDrag={(moved, start) => {
        const r = at(moved, start)
        setDragging(r)
        onLayout(setRatio(layout, r))
      }}
      onDrop={(moved, start) => {
        setDragging(null)
        onLayout(setRatio(layout, at(moved, start)))
      }}
      onCancel={() => setDragging(null)}
      // The keys move the bar itself: the first pane grows when the bar goes right or down.
      onStep={(d) => onLayout(setRatio(layout, layout.ratio - d * 0.05))}
      onReset={() => onLayout(setRatio(layout, 0.5))}
    />
  )
}

function PaneView({ layout, pane, badges, onLayout, onReset, actions, cornerFree, style, children }: { cornerFree: boolean; layout: DockLayout; pane: Pane; badges?: Props["badges"]; onLayout: (l: DockLayout) => void; onReset: () => void; actions: React.ReactNode; style?: React.CSSProperties; children: React.ReactNode }) {
  const [drop, setDrop] = React.useState<"center" | SplitDirection | null>(null)
  const shown = layout.active[pane]
  const zone = (e: React.DragEvent<HTMLDivElement>): "center" | SplitDirection => {
    const r = e.currentTarget.getBoundingClientRect()
    const fx = (e.clientX - r.left) / r.width
    const fy = (e.clientY - r.top) / r.height
    if (pane === 0 && !isSplit(layout)) {
      // The edge a tab is dropped on is where its new pane goes.
      if (fx > 0.7) return "right"
      if (fy > 0.6) return "down"
    }
    return "center"
  }
  return (
    <div data-slot="dock-pane" className="flex min-h-0 min-w-0 flex-1 flex-col" style={style}>
      <TabStrip layout={layout} pane={pane} badges={badges} onLayout={onLayout} onReset={onReset} actions={actions} cornerFree={cornerFree} />
      <div
        role="tabpanel"
        id={`dock-panel-${pane}`}
        className="relative flex min-h-0 flex-1 flex-col"
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
          e.preventDefault()
          setDrop(zone(e))
        }}
        onDragLeave={() => setDrop(null)}
        onDrop={(e) => {
          const tab = e.dataTransfer.getData(DRAG_TYPE) as DockTab
          const z = zone(e)
          setDrop(null)
          if (!tab) return
          e.preventDefault()
          if (z === "center") {
            const moved = layoutWithTabIn(layout, tab, pane)
            onLayout({ ...moved, active: pane === 0 ? [tab, moved.active[1]] : [moved.active[0], tab] })
          } else onLayout(splitWith(layout, tab, z))
        }}
      >
        {shown && BETA_TABS.has(shown) && <BetaNotice />}
        {children}
        {drop && (
          <div
            aria-hidden
            className={cn(
              "pointer-events-none absolute z-20 rounded-md border-2 border-primary bg-primary/10",
              drop === "center" ? "inset-1" : drop === "right" ? "inset-y-1 right-1 w-1/2" : "inset-x-1 bottom-1 h-1/2",
            )}
          />
        )}
      </div>
    </div>
  )
}

/** `tab` moved into `pane` (a no-op when it is there already). */
function layoutWithTabIn(l: DockLayout, tab: DockTab, pane: Pane): DockLayout {
  const inSecond = l.panes[1].includes(tab)
  return (pane === 1) === inSecond ? l : moveToOther(l, tab)
}

const BETA_LOOK = "border-amber-300 bg-amber-100 text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200"

const UP_TO_SIDEBAR_EDGE = "min-w-[calc(var(--spacing)*55-1px)]"

function PlainTabs({ alignedToSidebar, children }: { alignedToSidebar: boolean; children: React.ReactNode }) {
  return (
    <div role="presentation" className={cn("flex shrink-0 items-center gap-0.5 pr-0.5", alignedToSidebar && UP_TO_SIDEBAR_EDGE)}>
      {children}
    </div>
  )
}

function BetaTabs({ children }: { children: React.ReactNode }) {
  return (
    <div role="presentation" data-slot="beta-tabs" className="flex shrink-0 items-center gap-0.5 self-stretch border-l pl-2.5">
      <span aria-hidden title={BETA_NOTE} className="mr-1 cursor-default text-[0.625rem] font-bold tracking-widest text-amber-700 uppercase select-none dark:text-amber-400">
        Beta
      </span>
      {children}
    </div>
  )
}

function BetaNotice() {
  return (
    <p role="note" data-slot="beta-notice" className={cn("flex min-h-7 shrink-0 flex-wrap items-center gap-x-1.5 border-b px-3 py-1 text-xs", BETA_LOOK)}>
      <strong className="font-semibold">Beta.</strong>
      <span className="max-md:hidden">{BETA_NOTE}</span>
      <span className="md:hidden">May differ from real hardware.</span>
      <a href={reportBugUrl("Network")} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2 hover:no-underline">
        Report a problem
      </a>
    </p>
  )
}

function TabStrip({ layout, pane, badges, onLayout, onReset, actions, cornerFree }: { cornerFree: boolean; layout: DockLayout; pane: Pane | "all"; badges?: Props["badges"]; onLayout: (l: DockLayout) => void; onReset: () => void; actions: React.ReactNode }) {
  const tabs = pane === "all" ? [...layout.panes[0], ...layout.panes[1]] : layout.panes[pane]
  const activeTab = pane === "all" ? null : layout.active[pane]
  const refs = React.useRef(new Map<DockTab, HTMLButtonElement>())
  React.useEffect(() => {
    if (activeTab) refs.current.get(activeTab)?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }, [activeTab])
  const choose = (tab: DockTab) => onLayout(show(layout, tab))
  const strip = React.useRef<HTMLDivElement>(null)
  const [cut, setCut] = React.useState(false)
  const names = tabs.join()
  React.useLayoutEffect(() => {
    const el = strip.current
    if (!el) return
    const measure = () => {
      setCut(el.scrollWidth > el.clientWidth + 1)
      el.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" })
    }
    measure()
    const seen = new ResizeObserver(measure)
    seen.observe(el)
    return () => seen.disconnect()
  }, [names])
  const onKeyDown = (e: React.KeyboardEvent, i: number) => {
    const next = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null
    if (next === null) return
    e.preventDefault()
    const tab = tabs[(next + tabs.length) % tabs.length]!
    refs.current.get(tab)?.focus()
    if (layout.open) choose(tab)
  }
  const tabButton = (tab: DockTab) => {
    const i = tabs.indexOf(tab)
    const selected = tab === activeTab
    const badge = !selected ? badges?.[tab] : undefined
    return (
      <ContextMenu key={tab}>
        <ContextMenuTrigger
          render={
            <button
              ref={(el) => {
                if (el) refs.current.set(tab, el)
                else refs.current.delete(tab)
              }}
              type="button"
              role="tab"
              aria-description={BETA_TABS.has(tab) ? BETA_NOTE : undefined}
              aria-selected={selected}
              aria-controls={pane === "all" ? undefined : `dock-panel-${pane}`}
              tabIndex={selected || (activeTab === null && i === 0) ? 0 : -1}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(DRAG_TYPE, tab)
                e.dataTransfer.effectAllowed = "move"
              }}
              onClick={() => choose(tab)}
              onKeyDown={(e) => onKeyDown(e, i)}
              className={cn(
                "flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs outline-hidden pointer-coarse:h-9 pointer-coarse:px-2.5 transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                selected ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
            />
          }
        >
          {TAB_LABELS[tab]}
          {badge && badge.count > 0 && (
            <span
              title={badge.title}
              className={cn("min-w-4 rounded-full px-1 text-center text-[0.625rem] leading-4 font-semibold tabular-nums text-white", badge.error ? "bg-destructive" : "bg-primary")}
            >
              {badge.count > 99 ? "99+" : badge.count}
            </span>
          )}
        </ContextMenuTrigger>
        <TabMenu layout={layout} tab={tab} onLayout={onLayout} onReset={onReset} />
      </ContextMenu>
    )
  }
  // Maximised, the dock reaches the top-left corner where the palette's toggle floats: keep clear of it.
  const clear = layout.maximized && pane !== 1 && !cornerFree
  return (
    <div
      className={cn("flex h-8 shrink-0 items-center gap-0.5 border-b px-1 pointer-coarse:h-10", clear && "pl-9")}
      onDoubleClick={(e) => {
        if (e.target === e.currentTarget) onLayout(toggleMaximized(layout))
      }}
    >
      <div ref={strip} role="tablist" aria-label={pane === 1 ? "Dock, second pane" : "Dock"} className="flex min-w-0 items-center self-stretch overflow-x-auto [scrollbar-width:none]">
        {stripBlocks(tabs).map((block) => {
          const buttons = block.tabs.map(tabButton)
          const key = block.tabs.join()
          if (block.beta) return <BetaTabs key={key}>{buttons}</BetaTabs>
          return (
            <PlainTabs key={key} alignedToSidebar={block.tabs.length === DOCK_TABS.length - BETA_TABS.size}>
              {buttons}
            </PlainTabs>
          )
        })}
      </div>
      {cut && (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" className={cn("shrink-0", TOUCH_ICON)} aria-label="All tabs" title="All tabs" />}>
            <ChevronsRightIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuRadioGroup value={activeTab ?? ""} onValueChange={(tab) => choose(tab as DockTab)}>
              {tabs.map((tab) => (
                <DropdownMenuRadioItem key={tab} value={tab}>
                  {TAB_LABELS[tab]}
                  {BETA_TABS.has(tab) && <span className="ml-auto pl-4 text-[0.625rem] text-muted-foreground">Beta</span>}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <div className="min-w-2 flex-1 self-stretch" onDoubleClick={() => onLayout(toggleMaximized(layout))} />
      {actions && <div className="flex shrink-0 items-center gap-0.5">{actions}</div>}
    </div>
  )
}

function TabMenu({ layout, tab, onLayout, onReset }: { layout: DockLayout; tab: DockTab; onLayout: (l: DockLayout) => void; onReset: () => void }) {
  const split = isSplit(layout)
  const lone = !split && layout.panes[0].length < 2
  return (
    <ContextMenuContent className="w-56">
      <ContextMenuItem disabled={lone} onClick={() => onLayout(splitWith(layout, tab, "right"))}>
        Split right
      </ContextMenuItem>
      <ContextMenuItem disabled={lone} onClick={() => onLayout(splitWith(layout, tab, "down"))}>
        Split down
      </ContextMenuItem>
      {split && <ContextMenuItem onClick={() => onLayout(moveToOther(layout, tab))}>Move to the other pane</ContextMenuItem>}
      {split && <ContextMenuItem onClick={() => onLayout(unsplit(layout, layout.panes[1].includes(tab) ? 1 : 0))}>Unsplit</ContextMenuItem>}
      <ContextMenuSeparator />
      <ContextMenuItem onClick={() => onLayout(toggleMaximized(layout))}>{layout.maximized ? "Restore dock" : "Maximise dock"}</ContextMenuItem>
      <ContextMenuItem onClick={onReset}>Reset dock layout</ContextMenuItem>
    </ContextMenuContent>
  )
}
