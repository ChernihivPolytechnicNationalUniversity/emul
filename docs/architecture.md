# Architecture

## Layout

- `src/mcu/` — the emulator: `cpu.ts`, `decode.ts`, `jit.ts` (blocks compiled to JavaScript), `scs.ts` (NVIC/SysTick/SCB), `mpu.ts` (the MPU and the unprivileged PPB rule, checked in front of the bus only while they can refuse something), `bus.ts`, `periph/*`, `chip.ts` (profiles), `supply.ts` (the supply-current tables a profile may carry: base by HCLK, per-peripheral µA/MHz, low-power and VBAT rows), `stm32f429.ts` (the SoC class `Stm32`), `debugger.ts` (breakpoints and stepping, beside the core), `core-worker.ts` (one core in a worker of its own); `riscv/` is the RISC-V core (`decode.ts`, `timing.ts`, its own JIT) and `rp2350/` the chip of the Pico 2 around it (`mcu.ts`, `image.ts` for ELF, UF2 and the IMAGE_DEF, `rom.ts` for the boot ROM's functions, `periph/*`), `bl616/` the chip of the M0S Dock around the same core
- `src/sim/` — analog engine (`engine.ts`), netlist, the current on wires and in pin leads (`flow.ts`), the co-simulation loop (`loop.ts`) and its worker, `core-host.ts` (a core in this thread or in a worker, over a SharedArrayBuffer), digital parts (`digital.ts`), the graph's runs (`transient.ts`, `graph-curve.ts`)
- `src/schematic/` — component definitions (`components/*`, each file loaded the first time one of its parts is wanted: listed in `parts.ts`, named in the generated `catalogue.gen.ts` that the palette and search run on; `pnpm catalogue` after changing a part or an example, a test fails while it is stale), examples, `mcu-model.ts`, and the schematic model:
  - `wires/` — wiring stored as segments on the half-cell lattice: `segment.ts` (the segment, exact integer geometry at any angle), `normal-form.ts` (the normal form after every edit, and `commitEdit`'s delta), `graph.ts` (nets, junction dots, dangling ends and the pin partition, updated from each delta), `sheet.ts` (the index of segments and pins by row, column and slope), `drag.ts` (the rubber band: a plan at pointer-down, a frame per offset, the release audit), `router.ts` (A* over whole cells and headings: the completion while drawing, re-route, the upgrade) with `headers.ts` (a board header's sides and printed names), `lattice-route.ts` (a dragged wire's private run laid again), `clear-path.ts` and `conductors.ts` (the half-cell search that lays a wire clear of other nets), `relay.ts` and `pressed-route.ts` (the board step's wires: each net keeps the segments that still fit and is joined up again by a search from both ends at once over 32 × 32 tiles made only where it passes, and in the last resort, `set-out.ts`, from one end; nets that want the same place push one another aside at a rising price), `overlay-map.ts` (immutable layered maps for the kept indexes)
  - `code/` — [circuits in code](circuits-in-code.md): every example and the schematic of an imported CubeMX project is written through `circuit()`, checked by the rules in `rules.ts`, drawn by `draw.ts` and compared with its drawing
  - Wires at a header. `sockets.ts` says which pins are sockets: every pin of a board with `pinsAreSockets`, and on any other part the pins of one connector that stand one behind another. `wires/router.ts` routes on whole cells with a half-cell slip. When that finds nothing, or a way more than 8 cells longer than the direct one, `wires/header-route.ts` searches the half-cell lattice near the header, and `boxedIn` tells at once when an end has no way out. A route that passes over a contact of another socket (`contactsPassed`) is compared with one searched clear of contacts, in the lanes between them or round the header; that one is laid when it is at most 8 cells longer and has no more than 4 bends, or no more than the direct one, runs at most 2 cells further over a board and covers no more of its parts and printed names (`isAFairDetour`, `board-face.ts`). The contacts straight ahead of an end in its own row do not count: an inner socket still leaves over its outer neighbour. If a socket is still shut in, `wire-draw.ts` (`boxingRuns`, `planMoving`) lays the wires in its way anew, first one at a time, then together; `previewOf` shows them moving and the click lays the same. After a drop, `wires/rejoin.ts` lays again every wire that came off, and keeps the result only if every net is the same. When a turn or a mirror still loses a wire or joins two nets, or a drop shorts a part by its own wire, `relaid` lays all the wires of the moved parts from nothing under the same condition.
  - `circuit.ts` — runs (chains of segments), the flow graph and the `Circuit` the solver takes: the pin partition, the wired pins, the flow graph
  - `wire-edits.ts` (connect, tap, delete, move, turn, copy, `withSegments`, and `wiringOf`: the runs, routes, net map, dots and circuit a commit derives, net by net), `wire-draw.ts` (drawing as a pure state: ends, posture, line modes 90°/45°/any, completion, refusals, shortening), `rubber-band.ts` (`PartDrag`, `SegmentDrag`, `TurnRun`, flips: the rubber band on documents), `wire-select.ts` (what a click and the marquee select, and the selection carried through edits), `junction-tool.ts` (`J` on a crossing), `splice.ts` (a two-pin part dropped into a wire), `body-crossing.ts` (no wire through a part's body), `conflict-marks.ts`, `wire-look.ts` (turns at pins, rounded run paths), `wire-colors.ts` (palette, shortcuts, the automatic rule)
  - `geometry.ts` (orientation, the 3 × 3 diagonal, pin placement, boxes and paths), `pin-index.ts` (placed pins kept per object), `placement.ts` and `body.ts` (a part occupies its drawn body and leads; where it may land), `fields.ts` (designator and value as fields, KiCad's autoplacer), `checker.ts` (the light ERC behind the explorer's Problems), `contacts.ts` (pins on pins), `spatial.ts` (bucket indexes), `field-state.ts` (the commit pipeline the store and the benches share), `use-schematic.ts` (the document, selection and undo)
  - `migrate.ts` (version steps on load), `migrate-lattice.ts` (old parts onto the pin lattice), `migrate-wires.ts` and `freeze.ts` (old pin-to-pin wires frozen into segments), `migrate-pins.ts` (contacts that moved or went), `migrate-boards.ts` (version 6: boards and modules moved to their layouts, docked parts and wires with them; it reads the old geometry from `former-boards.ts` and nothing else does. A part whose pins, size or outline change after a release needs its entry in `VERSION_5_PARTS` there: `pnpm former-part <id>` prints it from the newest release, and `migrate-pins.test.ts` fails without it). The board step tries a ladder of placements and stops at the first that keeps every net: the boards where they stand, more room round what is blocked, the boards that lost a net on free space, every board there. `board-places.ts` finds the places (`covering.ts` says what a part covers), `board-wires.ts` lays the wires, and `set-out.ts` is the last resort: the connected parts in a row beside the drawing, a column for each wired pin and a row for each net. The work is counted in search states, one allowance for a document (`statesFor`) and one for the row that grows with its pins (`statesToSetOut`), so the result does not depend on the machine. `colours-kept.ts` paints the wires that were laid again with the colours the net had. The notes are written from the drawing that came out, not from the attempts before it. `topology.ts` compares the nets before and after, loose wires included, and `rewired.ts` names the parts whose nets differ from the saved ones. An `Upgrade` carries `rewired` and `setOut` (parts whose places were given up); a caller replaces a saved original by itself only when both are empty
  - `boards/` — the layouts. `boardDef(layout, spec)` in `board-def.ts` is the only way to make a board definition: the layout gives the size, contacts, controls and silhouette, the specification gives the electrical side and may state nothing else, a chip symbol or a readout included. The pad classes of the board's MCU go into the circuit before it is sealed, so the registry keeps the very definition it admitted, and it refuses one made any other way (`seal.ts`). `model.ts` lists every board and module definition, for the tests and Storybook. Code the page starts with takes its types and helpers from `layout.ts` and `headers.ts`, so a definition loads only when a schematic wants it. To move a contact, record its old position in `former-boards.ts`, add a migration step, raise the format version and record the new positions in `tests/data/board-contacts/`
  - `nets.ts` — the net map's type and the old model's nets, which only the upgrade reads
- `src/components/` — the React UI; `field/` is the schematic field (`DotField.tsx` and its layers: `WireLayer.tsx`, `PinLayer.tsx`, `SelectionLayer.tsx`, `FieldCanvas.tsx` with `field-paint.ts` for the canvas band and the PNG export, `rubber-band-layer.ts` for a drag frame written straight to the DOM, `move-drag.ts`, `wire-flow.ts`, `wire-paths.ts`, `wire-plate.ts`, `FieldToolbar.tsx`), `code/` is the editor panel (Monaco, explorer, tabs, build output), `debug/` its debugger toolbar and panes
- `src/lib/telemetry/` — [performance telemetry](telemetry.md): `report.ts` (the queue, safe to import in workers), `faro.ts` (the sender), `device.ts`, `frames.ts` and `blame.ts` (the machine, the frames and the verdict); `src/sim/load-profile.ts` divides the simulation's time by phase
- `src/debug/` — the debugger's reading of an image: `dwarf/*` (DWARF 2–5: units, line programs, range and location lists, call frame information, expressions, macros), `lines.ts` (the line table, shared by the core and the editor), `info.ts`, `unwind.ts`, `values.ts` and `eval.ts` (values and C expressions over a stop's memory), `disasm.ts`, `sources.ts` (where a file the image names comes from); `session.ts` is the UI's controller for the whole bench
- `src/project/` — a board's firmware project: file operations that mirror the API's rules, the template, the build-service client, and the STM32 project import and export (`cubemx.ts` reads the `.ioc` and decides what to keep; `entries.ts` turns a picked folder, a drop or a `.zip` into files, `.zip`s through `src/lib/zip.ts`; `cubeide.ts` makes an STM32CubeIDE project from a board's code, its `.cproject` and `.project` from the templates in `cubeide/`, the drivers and the build service's files from the site's `/st/` through `st-sources`' index)
- `firmware/` — test firmware and HAL apps (`hal/Src/main.c` blink, `square.c`, `pwm.c`, `uart.c`, `spi.c`, `spi-slave.c`, `i2c.c`, `dma.c`, `adc.c`, `wdg.c`), the lab's CubeIDE project (`lab1/`), the Open746I-C demos (`lcd/`), the ADC benches (`adc/`: an idle core for register-level tests, the sample-and-hold scan, the lecturer's F767 ADC exemplar ported), the labs' variants (`labs/`), and their built images in `examples/` for the test scripts; the site bundles the sources as the examples' projects (`src/schematic/projects.ts`)
- `scripts/` — the test drivers above
- `src/docs/` and `.storybook/` provide the [Storybook library](storybook.md). Component stories live beside the components. The [document template](storybook-presentation.md) uses native Canvas and Controls. The interactive board editor runs in its own Storybook story. The [shared part contract](part-standard.md) separates author settings, direct actions, view settings and device bindings.
- Board layouts, their reader, printing and the [placement standard](board-standard.md) live under `src/schematic/boards/`, the renderers under `src/components/field/board/` and the [viewer](board-assembly.md) in `src/docs/BoardAssembly.tsx`. `src/schematic/detail.ts` holds every drawing threshold and `src/schematic/focus.ts` ranks the parts of any scene by role. The Storybook entry point imports a checked layout per top face and resolves the selected board against its schematic definition. The optional Core746I substrate reuses PCB and PinHeader. The temporary P15 adapter places the existing field outline and Pin outside the carrier. Every populated board example uses the same viewer. Focus caches the neighbourhood, clearance and reveal thresholds per layout and model. It evaluates opacity from projected size and pin selection. The viewer keeps the preview state of the controls. The camera transforms the whole board. The board and module definitions of the application are built from the same layouts.
- [BicolourLed](bicolour-led.md) shares the SmdLed lens, palette and light response. The two preview inputs stay outside the solver. [Soon](soon.md) reserves a drawing area. Its editor supplies a list of simple shapes. The SVG preview and the field canvas share the blur scale and inset rule. The approved LED can enter a reviewed layout. The area marker is drawn on the field too. Neither adds a simulated device.
- [AddressableLed](addressable-led.md), [DisplayPanel](display-panel.md) and [UltrasonicTransducer](ultrasonic-transducer.md) keep their sizes in a catalogue under `src/schematic/`. The LED colour and the glass tint are CSS variables, and the picture is a child of the panel, so live data can reach all of them without rendering the part again.
- [Trimmer](trimmer.md), [PushEncoder](push-encoder.md), [Membrane and MembraneKey](membrane-keypad.md), [SealedProbe](sealed-probe.md), [InstrumentCase](instrument-case.md) and [FfcTail](ffc-tail.md) describe their drawing as a list of [shapes](../src/schematic/part-shape.ts) with one [renderer](../src/components/field/PartShapes.tsx). Press and turn gestures share [one input module](../src/components/field/turn-input.ts).
- `src/schematic/pcb.ts` defines millimetre profiles and cuts. `src/components/field/PCB.tsx` renders them in [Field / Boards / PCB](pcb.md). The Storybook examples keep mechanical data separate from schematic contacts.
- [Mounted parts](mounted-parts.md) expose independent components for fixed board devices. The shared renderer and print fitting serve both boards and modules. Only the preview chooses an example and inspection scale.
- [SlideSwitch](slide-switch.md) models two or three stable positions. [SolderBridge](solder-bridge.md) and [zero-ohm chips](zero-ohm.md) have separate public components for joining pads, removing a chip and moving a chip. [IcPackage](ic-package.md) keeps the physical pin count independent from the spacing and number of marks in the drawing. IcSymbol remains responsible for schematic symbols.
- [Silkscreen](silkscreen.md) renders inside the PCB cut mask. [Jumper](jumper.md) derives post positions and cap pairs from the bank layout. [PushButton](push-button.md) and Jumper share [label placement](../src/schematic/part-label.ts). [Joystick](joystick.md) implements a five-way switch. Its Open746I-C example binds the contacts to KEY JMP and GPIO. These previews have no worker connection.
- `backend/` — the services below: `api/`, `worker/` (firmware builds, and HDL synthesis in a second image), `shared/`

## Services

The site is static. Work that needs a machine — building firmware — goes through two more containers,
each from its own Dockerfile and built in parallel by CI:

- `api/` — Fastify, on the site's host under `/api`. `POST /api/jobs` takes `{kind, target, files: [{path, content}], options?: {opt}}`, stores the
  project in S3 and enqueues; `GET /api/jobs/:id` reports the state and, once done, the job's files as presigned S3 URLs (15 min) —
  the browser fetches them from the store directly, the bucket stays private. `/healthz` is 503 while Redis is down.
  `POST /api/shares` takes a zstd `.emul` project (`application/zstd`, 60 per IP an hour), stores it and returns an 8-character id;
  `GET /api/shares/:id` serves it back. The site opens `/s/<id>` as a read-only view of that project.
- `api/src/collab.ts` — live sessions, a second process from the same image (`pnpm collab`, port 8788), on the site's host
  under `/collab`. Hocuspocus over WebSocket: one Yjs document per room (`/r/<10 chars>`), the bench split into one entry
  for each thing two people can change apart, one writer wins per entry ([Live rooms](#live-rooms)). Rooms are kept in
  Redis for 7 days and fanned out across replicas through Redis. Cursors, names and in-progress drags travel as
  awareness, never as document edits.
- `worker/` — BullMQ consumer; one handler per job kind in `worker/src/handlers.ts` (`echo` lists the project back, `build` compiles it),
  each leaving files in `out/` and saying whether the project passed; a compile error is a completed job with `ok: false` and a log,
  only the service's own failure fails the job. The worker holds **no store credentials**: each job carries presigned GET URLs for its
  sources and presigned PUT URLs for its outputs (an hour), because it runs a compiler over code it did not write and a
  `.incbin "/proc/1/environ"` must find nothing worth taking; the compiler also gets an empty environment.
- `shared/` — the contract between them: job types, the S3 layout, the queue, Redis and S3 clients, env config.

One prefix per job in the bucket, expired by a lifecycle rule after 7 days (ids are ULIDs, so they sort by time and never repeat):

```
jobs/<id>/input/project.json   target, options, createdAt, files with size and sha256
jobs/<id>/input/src/<path>     sources as sent; paths relative, plain characters, source extensions only
jobs/<id>/out/<name>           firmware.elf, firmware.map, build.log, …
jobs/<id>/result.json          ok, artifacts, finishedAt, durationMs — kept after Redis forgets the job
```

Shared projects sit under `shares/<id>.emul` and are not expired (the lifecycle rule covers `jobs/` only).

Both read `REDIS_URL`; the API also `S3_BUCKET`, `S3_ENDPOINT` (MinIO; unset for AWS), `S3_PUBLIC_ENDPOINT` (the host browsers reach, presigned URLs are signed for it), `S3_REGION`, `S3_FORCE_PATH_STYLE`,
`S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY` (unset: the SDK's default chain), and a missing bucket fails it at start; the worker `WORKER_CONCURRENCY`.
Locally: `pnpm api`, `pnpm worker`; the Vite dev server proxies `/api` to the API. The editor's completions come from
`public/symbols/<chip>.json` (`scripts/symbols.ts` over the staged ST sources: `sh backend/worker/toolchain/stage-st.sh /tmp/st && pnpm symbols /tmp/st public/symbols`);
the site image does this at build time, a dev checkout without it has the project's own symbols only. The debugger's ST
sources (`public/st/`, the files the images name as `/opt/st/…`, the build service's own files with its linker scripts and `target.json`, and an `index.json` listing them, which the STM32CubeIDE export packs from) and peripheral register maps
(`public/peripherals/<chip>.json`, from the CMSIS device headers) come the same way: `pnpm st-sources /tmp/st public/st && pnpm peripherals /tmp/st public/peripherals`.

## Projects in the browser

`src/project/storage.ts` is the only code that touches IndexedDB (`emul`), `src/hooks/use-projects.ts` decides when, `src/project/project-store.ts` reads and writes `.emul` files and shares.

| Store | Key | What |
|---|---|---|
| `projects` | id | name, times, thumbnail |
| `docs` | id | the schematic as text, with its `version` |
| `originals` | `[project, version, saved at]` | the project as it was before an update replaced it, byte for byte |
| `prefs` | `last` | the project to open next |

**An upgrade never costs the original.** A project of an older version is upgraded in memory. Opening it writes nothing; the first real edit does. `writeProject` puts the old text into `originals` in the transaction that replaces it, so a tab that dies leaves both or neither. The original stays until its project is deleted, and Undo brings both back. A duplicate takes a copy along. In the project list, Before the update opens it as a new project (stored as it was, so opening it does not upgrade it again) or saves it as a file an older εmul can read. A file or share of an older version keeps its original the same way once it becomes a project.

**A part belongs to the project it was put into.** A paste, or a part from the palette, may wait for the part's file. Opening another project, or leaving a room, first waits for `settled()` of the field: everything queued has landed, is drawn, and has been reported to the store and the room. Any number of callers may wait at once. A wait starts over only for what this tab queues meanwhile, not for another wait and not for a collaborator's change, so it always ends; what was queued before the call is on the field when it does.

**The PNG export reads the simulation once.** `lampsNow` (`board/live-board.ts`) takes each board's state from `SimStore.latestOf` at the moment of the export, so boards off the screen or painted on the canvas show their lamps and displays too. It subscribes to nothing: the field itself still builds a view only for the parts it has mounted.

**The upgrade runs on the page's own thread, under a notice.** Most documents take a fraction of a second, the slowest recorded one several. `whileUpdating` (`src/lib/while-updating.ts`) shows “Updating the schematic…”, waits until it is painted, and only then starts. Until the new drawing is up, or a second has passed without one, it swallows clicks, keys, paste and drop, because the browser queues them during the freeze and would hand them to whatever comes next. A file the page itself saves is let through, and a project that is only read, to be saved to a file, gives the page back at once. Each update holds the page on its own, so the drawing of one never lets go of the page for another. A change made after that second is saved to the project that is still on the screen. Projects, files and shares go through it in `project-store.ts`; a document of the current version shows nothing. When several projects are asked for before the first has opened, the last one asked for stays.

**A project whose circuit comes out different is never replaced.** The upgrade names the parts whose connections changed (`rewired`) and the parts it had to set out beside the drawing for want of room, still connected (`setOut`). When it names any, the stored project stays as it is, and the updated one becomes a project of its own, “X updated” (`updatedFrom` in its row), with the parts to check in the message. The next visit to X opens that one again instead of making another.

**Every part has an id of its own.** Old files can hold two parts with one id, and a room, which keeps a part under its id, would keep only one of them. `eachPartWithItsOwnId` (`src/schematic/own-ids.ts`) settles this in one place, before anything else in `upgraded()`, for files of every version and for clips. The last part with an id keeps it, the ones before it become `U1~2`, `U1~3`. An id that a wire, a saved state or a bus tap mentions is never given out, so a state left behind by a deleted part stays without one. The taps and the wires of old files go to the part that has the pin, a switch's state to every part that has the switch, both looked up with the document's own HDL library. A document whose ids are all different is returned as it is.

**Two tabs on one project never overwrite each other.** Every row carries the time of its last save. `writeProject` gets the time this tab last saw and compares it inside the write transaction. If another tab has saved since, the write is refused, and this tab's version goes on as “X copy” with a message. This tab becomes the copy first and stores it second: if the copy cannot be stored, the tab goes on as an unsaved project of its own, and nothing it does reaches the other tab's version. Save to file, Rename, Duplicate or Delete act on the project that was on the screen when they were asked for and follow it to the copy (`onScreen` in `src/hooks/use-projects.ts`). Saves run one after another. A drawing counts as saved only after its transaction has completed, so a failed save is tried again every 5 s, with the next edit, on leaving the page and before another project opens. If it fails before another project opens, the user decides whether to go on without it.

There is no expiry, because a browser never evicts part of an origin: ["all of its data, not parts of it, is deleted at the same time"](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria). A quota is a share of the disk (up to 60 % in Chrome and Safari; in Firefox 10 % or 10 GiB, whichever is less, before `persist()` is granted), so originals of a few megabytes rarely matter. When a write does exceed it, the whole transaction aborts. The document stays as it was, and the user chooses: free some space, or take the original out to a file and go on without it here.

**The database's number carries the schematic's version**: `SCHEMATIC_VERSION * 100` plus the layout of the stores. A tab with an older schematic version is cut off at the moment a newer one opens, and cannot open the database again. It can still save to a file. This version first saves what is pending when a newer one asks for the storage, then says it can no longer save. Released versions up to 1.54 close at once without saving, so the first visit after them waits 0.8 s before it takes the storage: longer than their 0.5 s save delay. Raise the layout number when the stores change and the schematic does not.

**A document newer than the running version is refused** and left alone: a project, a file, a share, a room, the clipboard. Files and shares of this version are named `emul-project-2`, because released readers check the name and not the version. Every reader keeps accepting `emul-project`.

### Rolling a release back

Roll forward if at all possible. After a release that raised the schematic version:

- **The previous build as it was** finds a database it cannot open. It shows no projects and warns that nothing is saved. Nothing is damaged, and the next build that knows the version shows everything again.
- **The previous build with only its database number raised destroys schematics.** It takes a newer document for a current one, draws it with the old pins and stamps it with the old version, and the next release upgrades it a second time.
- **A rollback build that is safe** needs three changes on the old code: the raised database number, a refusal of any document whose `version` is above its own in `parseProject` and `readProjectBytes`, and the `emul-project-2` name in its reader so the refusal can say why. Projects not edited since the release open as before. The others are refused until the release returns; `originals` still holds what they were.

`scripts/two-versions.ts` runs this against a real released build.

## Live rooms

`src/collab/cells.ts` turns a drawing into cells and back, `src/collab/older-elements.ts` reads the drawings of older releases, `src/collab/room.ts` reads and writes a room, `src/collab/session.ts` is one tab in a room, `src/collab/crossed.ts` finds what two people's wiring left connected by nobody, `src/collab/stacking.ts` gives the stacking places, `src/collab/use-live.ts` holds the connection and the messages.

| In the room | What |
|---|---|
| `meta` | `name`, `format` (the schematic version, read by every release since 1.46), `shelf@6` |
| `elements@6/<digest>` | a drawing of version 6 as it was published. `<digest>` is the digest of its content. Nothing in it is ever changed or deleted |
| `edits@6/<digest>` | every change made to that drawing since |
| `elements@5`, `elements@4`, `elements` | the drawings of older releases. This version never writes to them |

**What two people can change apart has a cell of its own.** The cells of a part: that it exists, its kind, its place, its turn, its stacking, the place of each of its two labels, each property, the firmware image, the debugger settings and each source file of its project. A module has one for each of its files. A wire has one for being there, one for each end, one for its stacking and one for its colour. So a value typed by one person and a move by another both stay, whichever comes last. Two changes of one cell at the same moment keep one of the two, the same one in every tab. A part is there only while its first cell is, and only adding or deleting the part writes that cell: a part deleted by one person while another moves it is gone whole, never half there. The same goes for a wire.

**Moving one thing to the front writes one cell.** Stacking places are numbers with gaps between them. The longest run that is still in order keeps its numbers, and what moved gets one between its new neighbours. So two people who move different parts to the front both keep it. Everything is numbered again only when no number is left between two neighbours.

**A tab sends what its user changed, never its own way of drawing.** Opening a drawing can join segments or drop a wire to a pin this build does not know. As long as the user changes nothing, none of that is sent. Tabs with different sets of parts used to rewrite each other's wires for ever.

**Two people on the two ends of one wire.** Each end is a cell, so both moves stay. A straight wire dragged along its own line by both holds. A free drag of both ends can leave a gap, and the circuit is then neither the one nor the other. The tab whose changes were not confirmed yet when the other's came in compares the nets before, with either change and with both. When pins that somebody had connected are apart, or pins that nobody connected are together, it names the parts in a message, and so does every other tab in the session. Every two pins of a net are compared, not each with the first, without going through the pairs (`src/collab/crossed.ts`). Of what came apart, all the parts away from the largest piece are named and one part of that piece. Nothing is repaired by itself: a value that lost is no longer in the room.

**Undo takes back your own steps.** Every step in the history carries what others have changed since, and an undo or a redo puts those changes on top (`src/schematic/history.ts`). A trimmer turned on its board is not a step. It stays where it was turned to, unless the step taken back is the one that typed its value in the inspector. A host whose project gave way to the room's drawing starts with an empty history, so it cannot undo its own project into the session.

**What a tab cannot show, it leaves alone.** A cell without its part, an element that cannot be read, and a bus or a module of a kind this build does not know are not among the cells the tab has agreed on, so its own edits never delete them. The same goes for the buses past the 16 a schematic shows, when two people each add the last one: every tab shows the same 16, and the next one appears when one of them is removed.

**A room is updated once, whoever does it.** Every tab that updates a room publishes its result under the digest of its content and names that digest in `shelf@6`, in one transaction. Tabs that updated the same drawing get the same digest, write the same values and are on the same drawing from the start, so an edit made with any of them is there for all. The maintainer of Yjs advises that ["You can only have one instance running the migration at the same time"](https://discuss.yjs.dev/t/pause-observers/1047), and to let the server do it. Our server cannot: it does not have the parts, and released tabs would not wait for it. A fixed client id, the other common answer, is [ruled out by him](https://discuss.yjs.dev/t/initial-offline-value-of-a-shared-document/465) and by the [Yjs FAQ](https://docs.yjs.dev/api/faq): it can damage a document for good.

**Two tabs that updated different drawings** (an older tab drew something in between) have two digests. A Yjs map keeps one value per key, the same one for everybody, so all tabs end on one of the two. Edits made on the other one are not mixed in. Every tab in the room, and every tab that comes later, sees that the other drawing has edits and offers it as a file, even when the person who made them has left.

`shelf@6` also holds the digests of the older drawings at that moment. If an older drawing no longer matches, an older tab has gone on drawing. Every tab of this version says so and offers that drawing as a file.

**Joining is looking first.** Until the user has let go of the project on screen, a tab only reads: nothing is observed and nothing is written. The parts are loaded for the drawing that is updated, and it is checked again right before it is published. While an older drawing is brought up to date the tab shows "Updating the schematic…" and takes no input; what arrives in the room before that step is read by it. A room that does not answer in 15 s, a newer room and an older drawing with an element that cannot be read all end the connection with a message. If the update would change the wiring, the tab disconnects, shows the result, and publishes it only on Update the session.

**The field knows whose drawing it shows.** The state of the field has an `origin` next to the document. Only entering a room sets it, and loading a project clears it. A change goes to the room only with that room's origin, and a room's change lands only on it, whatever order things finish in. The origin also remembers the cells the tab and the room last agreed on. A tab sends the difference to those, so it cannot delete a part it has not been shown yet. A guest's field shows the room's drawing before the session begins, and it gets its origin the moment the tab enters: what the guest changes before the first merge goes into the room and counts as unsent until the server has confirmed it.

**While the field shows a room, the list of projects leaves it alone.** A save in another tab is read when the session is over. If another drawing does take the field, the tab leaves the session and says so instead of showing it as live.

**A room belongs to one project.** The tab remembers which one it hosts (`emul-live-project` next to `emul-live-room`, both in the tab's session storage). When that project has been deleted, or another one opens instead, the session is not opened again: the page says so and offers to join it as a guest. A tab that comes from a release without this takes the project it had open.

**A host that comes back gets the room's drawing.** The project in its browser may have changes the room never got. If it differs from the room's drawing, it is offered as a file. A page that is only reloaded says nothing: the tab remembers the digest of the drawing it closed with, as long as everything was sent.

**Nothing is thrown away unsent.** A guest's drawing is stored nowhere but in the room. A tab that leaves waits up to 2 s for the server to confirm the guest's changes, and offers them as a file if they did not arrive. The automatic reload for a newer εmul waits in the same way and does not happen if they cannot be sent. The browser asks before a guest closes a tab with unsent changes. A session that is gone when a guest wants to update it is said to have ended, and the drawing stays on the screen.

**Too big for a session.** The server closes the connection on a message over its limit. The page then says that the drawing is too big for a live session and keeps the drawing.

**What nobody needs is cleared by whoever is alone.** A change to a part that someone deletes at the same moment leaves a cell without its part. A tab that has been the only one in the room for 5 s removes such cells. The marks of deleted things stay until the room expires, 7 days after its last use.

**An empty room is empty.** A drawing with a format or a shelf is there even with nothing in it. A host coming back to a cleared room gets the empty drawing and can save its own copy to a file.

**Older releases that stay connected** see `format` 6, reload themselves once, and warn if the page they get is still the old one. Nothing in the room can stop them from drawing on `elements@5`, and they do not see this version's edits. If such a tab closes before anyone saves the old drawing, it stays in the room for as long as the room does, 7 days after its last change.

`scripts/live-versions.ts` runs a released build and this one in one room.

## The build

Every build and synthesis runs in a Firecracker micro-VM of its own (`worker/src/vm.ts`), because libraries bring code that runs while they compile.
The VM has no network, a read-only image of the tools (`worker/vm/`) and one disk that is thrown away. The host needs `/dev/kvm`; the worker
stops at start without it. Only the worker outside downloads: archives of the Arduino index checked by SHA-256 and crates by `cargo vendor`.
It keeps finished results (`known-results.ts`) and disks with a project's libraries compiled (`prepared.ts`). A worker without the VM image
(a plain checkout, CI) builds in its own process and refuses crates.

`worker/src/build.ts` compiles a project the way STM32CubeIDE would, with GNU Arm Embedded (Debian's `gcc-arm-none-eabi`, newlib nano, libnosys for the system calls a project leaves out):
the project's `.c`/`.cpp`/`.s` files, every folder holding a header on the include path and the one above it when a file includes `"folder/name.h"`, ST's HAL and CMSIS, `-g3 -Wall
-ffunction-sections -fdata-sections` at the optimization level the job names (`options.opt`: `-O0`, `-Og`, `-O1`, `-O2`, `-O3` or `-Os`;
`-O2` when it names none, while the editor asks for `-O0` unless the board says otherwise), `--gc-sections`, one `firmware.elf` plus
`firmware.map`. `-g3` at every level keeps the macros for the debugger's expressions. What a CubeMX project has and a
bare one does not — the "batteries" — comes from `worker/targets/<chip>/`: the linker script, `startup_*.s`, `system_*.c`, `*_it.c`,
`*_hal_msp.c`, `*_hal_conf.h` (every module on) and, for all chips, `targets/common/syscalls.c` (weak `_write`, `_sbrk`, …). A project
file with the same name replaces the battery, so a CubeIDE export drops in as is (`firmware/lab1` is one); a project's own `startup_*.s` replaces the
battery's whatever it is called (CubeIDE names it after the part, `Core/Startup/startup_stm32f746igtx.s`), and of several linker scripts the `_FLASH` one links. The HAL is compiled once
per chip into `libhal.a` when the image is built (`worker/toolchain/`: ST's repos at pinned tags; `-O2` whatever the project asks), so a build takes about a second;
a project with its own `stm32f7xx_hal_conf.h` (or `f4`, `l4`) gets the HAL compiled from source against it instead (~10 s). 120 s and 4 MB of log
are the limits. `targets/<chip>/target.json` names the chip, CPU flags, defines and linker script; adding a chip of a family that is there is
adding a folder, and a new family is also its two repositories in `toolchain/stage-st.sh`, each pinned to a tag and the commit it names.

`worker/src/esp8266.ts` builds ESP8266 sketches (`esp8266ex`) with the ESP8266 Arduino core 3.1.2 and its own GCC 10.3, with the switches
of the core's `platform.txt` for `nodemcuv2`. `toolchain/stage-esp8266.sh` fetches the pinned core, compiler and libraries;
`scripts/prepare-esp8266.ts` compiles the core and every library once. A build (`worker/src/prepared-core.ts`, shared with the Pico 2)
finds its libraries by asking the preprocessor which header is missing, compiles the project's files and links; debug sections are stripped. The core carries Espressif's
closed-source SDK; an image built with `--build-arg ESP8266=0` leaves the core out, and the build answers that it is not installed.

`worker/src/rp2350.ts` builds sketches for the Pico 2 and Pico 2 W (`rp2350a`) the same way, with arduino-pico 6.5.0, its own GCC 16.1
and the choices the Arduino IDE starts with: 150 MHz, no file system in flash, IPv4 without Bluetooth, no FreeRTOS. A header
that asks for another choice is refused by name. The bare RP2350A and RP2354A get the Pico 2's build. It is for the Arm cores unless the
job's `arch` is `riscv`, which the editor asks for beside the optimization level. The core and its libraries are compiled once for each
board and kind of core by `scripts/prepare-rp2350.ts`; they keep their call frame rules (`.debug_frame`), so a stop inside `delay()`
shows its caller. The RISC-V compiler's newlib reads words at any address, which Hazard3 traps, so `toolchain/hazard3-strings.c` stands in for
its nine functions that do. An image built with `--build-arg RP2350=0` leaves it all out.

The service has no target for the BL616. The editor hides Compile for an M0S Dock and asks for a file. The programs
of the docs pages of these boards are built from `site/src/data/firmware/pico-2-*.c` with `firmware/pico/CMakeLists.txt` and the Pico SDK (`-DPICO_BOARD=pico2_w` for `pico-2-w-*.c`, `-DRM2=ON` for `rm2-*.c`), and from
`m0s-dock-*.c` with `firmware/m0s/lessons/build.sh` and the Bouffalo SDK. They are served from `site/public/firmware/`.

## HDL components

A component can be described in VHDL or Verilog: File › New VHDL/Verilog component, or Import VHDL / Verilog… for existing files.
The sources live in the schematic (`Schematic.library`, one `HdlModule` per component, with the top unit and generic values), so a
saved file carries its components and every placed instance shares one definition. Build sends a `synth` job to the `hdl` queue,
which a second worker image (`backend/worker/Dockerfile.hdl`, Debian trixie with GHDL 5 and Yosys, `WORKER_QUEUE=hdl`) takes:

- VHDL goes through GHDL inside Yosys (ghdl-yosys-plugin, built in the image at a commit pinned for GHDL 5), `--std=08 -fsynopsys --latches`,
  retried as VHDL-93 when 2008 fails; Verilog goes to `read_verilog -sv`. The top is the one asked for, else the unit with ports that
  nothing else instantiates (a testbench has no ports, and what it instantiates does not count).
- Yosys runs twice over an RTLIL snapshot: `proc; flatten; tribuf; memory -nomap` first, so a memory over 16 Kbit is refused in a
  fraction of a second instead of being mapped to flip-flops for a minute; then `synth -flatten`, flip-flops and latches legalised to
  `$_DFF_P_`, `$_DFFSR_PPP_`, `$_DLATCH_P_`, `$_DLATCHSR_PPP_`, and the JSON packed into `netlist.json` (`backend/shared/src/hdl.ts`:
  nets as integers, 0 and 1 the constants). VHDL port ranges (`0 to 7`, `8 downto 1`) are restored from the source.
- Only synthesisable code is accepted: `wait for`, `after`, `report` and file I/O are testbench constructs with no hardware behind them.

The netlist is saved with the module, so a schematic runs without the service. `src/schematic/hdl.ts` turns it into a symbol (inputs
left, outputs and inouts right, VCC and GND; 7 V and 25 mA per pin absolute maximum) and `src/sim/hdl.ts` simulates it as a digital
part: event-driven, combinational cells settle first and every flip-flop then samples at once, `inout` pins drive through their
tri-state buffers and release otherwise (several on one net resolve together, low winning a conflict), and a loop that never settles is reported on the inspector instead of hanging the step.
Inputs arrive from the digital nets like any digital part's, so a clock from a pulse source is resolved to the analog step (20 µs)
and one from an MCU pin exactly. A rebuild replaces the part on the running bench with the new netlist, starting from power-on with
the levels its nets have now. Cost is per clock edge and grows with the flip-flop count: about 3 µs for a UART, 9 µs for a small
8-bit CPU, 1.3 ms for a 2 KB RAM (53 000 cells).

## Switching inside a step

The analog step is fixed at 20 µs (under the fixed timing; see Adaptive timing), which is fine for an RC network and far too coarse for a latch: a 555 at
4.8 kHz switching only on step boundaries would be off by tens of per cent. A latched element (`TMR`, the
NE555) therefore switches where its comparator actually crosses. `Engine.step` solves the step with the states
it starts with, finds the earliest crossing of any timer by interpolating each comparator's margin across the
step (`findTimerEvent`), re-solves up to that instant and refines it by regula falsi until the margin is within
1 µV (`settleEvent`), commits that part of the step, flips the latch and solves the rest — repeating for every
crossing, up to sixteen per timer a step. Trial solves are transactional: an arc a discarded trial struck is put
back before the step is solved again. After a flip the step goes on in controlled sub-steps, each twice the last:
the first, 2 % of the step, by backward Euler so the capacitor current from before the switch does not leak into
the step after it; the next ones by the θ-method, except while some capacitor would settle faster than the next
sub-step (its capacitance over the conductance its nodes see on the last Jacobian) and its present current would
give the trapezoidal rule a kick over 50 mV — then backward Euler again, because the trapezoidal rule integrating
a node that has already settled from the current it had while settling throws it past the supply (1 nF on a 555's
output read 5.3 V on 5 V, 100 nF 26 V). Control ends once a sub-step would reach the whole step or three steps
after the switch. The control carries over into the next step when a switch lands at the
end of one. The latch states are part of the switch mask, so the operating-point memo and the settled path see a
flip as a change of circuit. `onTimer` reports every output transition with its exact time.

An adaptive step ends at the crossing instead (`switchLatches`), and the next one takes the flip as it takes a
pad's edge, so what the output does to a quick circuit behind it is followed from the flip on. Such a step can be
far longer than what brings the crossing about, a stray capacitance or the edge it began with. So the crossing is
refined until it is placed to `precision.gap`, and a step that began with a change is tried at its very start first.
A latch that switches itself back at once, a 555's output wired to its own inputs, would let no time pass: after
sixteen flips in a row it is left as it is for a window (`countFlip`), its reading says that it is too fast for the
solver, and a graph run names it with the time (`Engine.outrun`).

Where a digital part goes by a voltage of the circuit's own, an input that nothing drives digitally or its supply,
an adaptive step ends as that voltage passes the level the part reacts at, placed like a latch's (`Engine.setCrossings`,
`findCrossing`), and the part answers from there. A part of no delay that chases its own output through a resistor
is counted, left alone for a lead and named in the same way (`countCrossing`).

A pad or a switch changing state between steps is the same kind of edge. The θ-method carries the last step's
current into the next, and a capacitor a 25 Ω pad has just charged carries a large one; when the pad lets go the
next step — a reset, a power-up — that memory has nothing to flow into but the capacitor and throws the node: a
piezo's 5 nF on a Nucleo pin, charged as the USB came back and released by the reset, jumped to 6.2 V and burnt
the pin (`tests/parts/nucleo-f429zi-pin-faults.test.ts`, a capacitor on a PWM pin through USB replugs). A capacitor still charging
needs its memory: without it every change on the bench costs it half a step's charge. So the fixed step asks the
circuit as it was before the change (`restartStiffCapacitors`). A capacitor quicker than a step by its
capacitance over what its nodes see on the last matrix (as above) is only a candidate, because one in parallel
with another or behind a closed switch looks that quick whatever charges it. Two more steps of the old circuit,
a solve each on the factorization at hand, show where a candidate's current was going. One that runs on is kept: it
bends over the two by no more than one settling with a time constant of a step (`SMOOTH_BEND`), as a resonance's
does from ten steps a period. A leftover, which turns round at every step, is replaced by the mean current of its
next step, so the memory never moves a node further than the old drive would have. Just after a timer's flip the
matrix at hand is of a shorter step, and both are scaled to it (`tests/solver/engine-restart.test.ts`, and a 555
beside a square wave in `tests/parts/ne555.test.ts`). An adaptive step takes a change by backward Euler, which
remembers no current.

Digital parts with a supply of their own (the 74HC595) declare its model nodes (`supply`) and get `sense` called
each step with their VCC and their pin voltages: power-on and power-off, VCC out of range, an input sitting
between VIL and VIH. On a net nothing drives digitally, such a part reads the voltage against its own
`thresholds` instead of the generic 3.3 V levels (0.3 and 0.7 of 3.3 V) the loop uses for other parts — an MCU pad
reads against its own chip's thresholds at its own supply (`ChipElectrical.inputThresholdsOfVdd`); on a net an MCU or another part
drives, it gets the exact-time edges like any digital part — unless the voltage there, held for two steps, says
the opposite of what the driver claims (a 2 V chip's high on a 6 V chip's input), in which case it takes the
voltage and warns. Its pins are GPIO elements switching to its internal VCC and GND rails, with a drive resistance
that scales with its supply, rated against its own ground.

A digital net is one wire seen from one set of joined grounds: `mapInputs` makes a `DigitalNet` for each pair of a
wire and a return class, and `returnPaths` joins two grounds through whatever conducts between them, except a pad's
own protection diode. A net all of whose parts stand on the same ground node works on levels alone. One that spans
several ground nodes (`spansGrounds`, a resistor or an ammeter in a ground lead) has the circuit solved by a second
`Engine` (`edgeReader`) at each edge of its driver, and every reader compares the voltage with its own ground. While
the solver holds a pad at another level than its core drives (a duty sample), the reader keeps to the core's level
(`circuitBehind`).

The 74LS TTL parts (`src/sim/ttl.ts`, `src/schematic/components/ttl.ts`: the 7400, 7404, 7408, 7432 and 7486 gates,
the 7474 and 7476 flip-flops, the 7490 and 7493 counters, the 7447 decoder) are such parts, built after TI's sheets
and its "Designing With Logic" (SDYA009C) for what the family shares. An input is the sheets' equivalent circuit in
elements: a pull-up of the sheet's Req into a node two base-emitter drops above ground (a diode of emission 2),
a Schottky diode to the pin and a clamp from ground, so an open input floats at 1.15 to 1.3 V, a grounded one sources
IIL, and a resistor must be small to pull it low: 4.7 kΩ on a 20 kΩ input is still a low, 10 kΩ is not. The part
reads against 1.0/1.05 V, the family's threshold (1.0 V in Motorola's DL121, table 2-1).
A totem-pole output is a GPIO whose high side is an internal node behind 56 Ω and a Darlington's two drops (about
3.5 V behind 100 Ω and 33 mA into a short, SDYA009C Table 2), its low side 44 Ω to ground; the 7447's segment
outputs only sink. A live resistor (`icc`) draws what the pin models do not, so ICC comes to each sheet's typical.
The gates of one chip differ by up to 0.05 ns: a gate whose rise is late has its fall early. With equal gates a pulse
caught in a loop of an even number of them would run round it for ever, one gate shortening it by the nanosecond the
next one gives back; with these it dies out, and the loop comes to rest in one of its two states.
Each output changes a typical propagation delay after its cause, and a change that the cause undoes before the
delay is up is withdrawn: the part re-drives the pin's old level at once, and the loop drops what it had planned
for that pin from then on — the planned edges still deferred, and those already released into the queue of the
instant being dispatched (two gates racing within one window). A net tied to ground is low whatever drives it, so
an output shorted to ground sinks its short-circuit current there instead of flipping every input on the ground
net. A pulse source or a switch into a TTL input is sensed, not driven on the exact-time path (the input's diodes
are more than a pad): at the fixed step its edge counts at the end of the 20 µs it came in, and a pulse shorter than
a step can pass unseen; adaptive timing lands on the source's edges and hands each one over at its own time.
Chip-to-chip edges keep their nanoseconds either way.

At power-up each gate comes alive at its own moment within a nanosecond, drawn from the power-up's seed, and drives
what its inputs ask for then, those the loop senses at that instant included. Two gates cross-coupled into an SR
latch then fall into one state, which can differ from one power-up to the next as on a bench. If the gates woke
together, both outputs would leave power-up in step and toggle together every 19 ns for ever. A net a part reads by
its own thresholds can float where the part and the net disagree: an open TTL input's 1.17 V is high to the chip but
below the loop's generic high, so the net keeps its old low. Such a net is marked `sampled`, as a microcontroller
pad's floating net is, so the first drive on it reaches the part even when the net's level stays the same.
Otherwise the latch's first low drive went unheard, and fixed timing held both outputs low
(`tests/parts/ttl.test.ts`, "an SR latch of two 74LS00 gates").

An MCU pad on a net nobody else drives on the exact-time path reads its own drive change at
once, inside the core's run, rather than a solver step later: its driven level, or, released, the
level its net settles to (`src/sim/readback.ts`). The loop works that release level out per pad
and per kind of release (pulled up, pulled down, floating) from the solver's last step that left
the pad released that way, or from the pad's own pull on a net with nothing else on it, and only
for a net that settles within 1 µs — a floating net, a slow one and a level inside the Schmitt
band keep the input as it was. The core then drops a solver sample taken while the pad drove
otherwise. A net the logic analyser watches is such a net too: watching it changes nothing the
firmware reads. Nets with another driver on them get each edge resolved by the loop, as above.

Edges digital parts produce carry their propagation delay, so they are dispatched in time order: while a level is
being delivered (and while the loop thresholds analog nets or senses supplies), a part's new edges wait in a queue
sorted by time and go out once the delivery is over. A clock shared by two chips reaches both before either one's
delayed output reaches the other. Edges an MCU makes a few nanoseconds apart are still delivered one by one, each
with whatever its parts answer, so a part's reply can overtake a second MCU edge less than its propagation delay
behind the first.

## When Newton does not settle

The device models carry no charge of their own — a BJT has no junction capacitance — so a latch tipping over
(two transistors cross-coupled through capacitors, an astable multivibrator) is a jump, an impasse point of the
circuit's equations (Chua & Deng, 1989). Where the loop gain passes one, the step's equations fold: the branch the
circuit was on ends partway through the step, and the only root left is on the other branch, volts away. Newton
from the step's start cannot get there — near the fold the Jacobian is all but singular, the iterates chatter and
the junction limiting keeps each one within a few VT of the last. ngspice has the same trouble on the same netlist
(`tests/data/multivibrator/`): with the trapezoid it gives up at the first switch ("timestep too small",
1.25·10⁻¹⁸ s, node b1), with Gear it spends thousands of sub-nanosecond steps at every switch until an iterate
happens to land on the far branch. Cutting the step does not help a fixed-step engine: a shorter step still has to
cross the same fold.

A step whose Newton iteration runs out (60 iterations) on a matrix that is not singular is therefore solved again
by pseudo-transient continuation (`pseudoTransient`; Kelley & Keyes, 1998; Coffey, Kelley & Keyes, 2003, for
DAEs): every node is tied through a conductance g to an anchor — the companion of a capacitor to ground in a
pseudo-time — and Newton solves the anchored step. A pseudo-step that settles within 10 iterations (SPICE's ITL4)
moves the anchor to its solution and divides g by 4; one that does not is retried from the anchor with g sixteen
times larger (SPICE cuts a time step that fails by 8). It starts at 1 S from where the span began and stops once g
is below GMIN, the leak every node already has, after 200 pseudo-steps (twice the most a switch of the astable took),
or when a pseudo-step fails below 100 · GMIN — there a node held by GMIN alone, a floating subcircuit, is as badly
conditioned with the anchor as without it, and more pseudo-steps change nothing. Newton alone (10 iterations) then
solves the step from the last anchor; failing that, the step keeps its least-moving iterate as before. The anchors are the parasitic capacitance the model leaves out, and where a circuit missing it
jumps is defined by what small parasitic capacitances would do (Sastry & Desoer, 1981); at the end they carry no
current, so the result is a root of the step's own equations. The switch lands in the step the fold falls in,
which places the edge to within a step, and a step Newton settles is not touched.

Before, such a step kept the iterate that had moved least, which is no solution: the capacitors took their charge
and current from it, the next step started from the last operating point that had settled (the memo, from before
the switch), and the transistor astable of `tests/parts/engine-multivibrator.test.ts` drifted by +19…+405 µs a
half-period and sometimes switched back; an NE555 with TRIG left open held it at 5000 V (0.5 µA into GMIN). A
switch now costs about 250 factorizations, fewer than the six failed steps of 60 iterations it used to take; a
floating circuit whose failures the fallback cannot cure pays about a tenth more (`tests/parts/diode-bridge.test.ts`, the
regulator grounded while it runs).

Adaptive timing gives the switch a step to itself. The step it falls in changes a capacitor's current by far more
than its error allows, and is solved again, shorter ([below](#adaptive-timing)), until the switch costs no more
charge than any step may. Up to the fold, though, both states solve the equations of a short step, and Newton
settles into the one it starts from. So every attempt starts from where the step began, not from what a longer
one came to, nor from the operating point kept of it: the astable flipped as soon as a step could reach the
switch, up to 0.3 ms early. Only when the start has led nowhere in 15 iterations (`FAR_ITER`) is the far side
tried, which a longer attempt has found by then (`fromDiscarded`), so that the continuation runs about once a
switch and not at every length. The half-periods are ngspice's to 0.15 % from Normal on and to 1 % in Draft; they
were up to 7 and 10 % off.

An adaptive step that is not solved even so is cut shorter, to an eighth at a time (`REDO_LOST`). There too each
attempt starts from where the step began, its currents and regions included: what the failed one left may be tens
of volts off, and an attempt begun there fails like the one before.
A D1 R2 with a program on it never started at Normal that way: its steps went down to 10⁻²⁶ s
(`tests/boards/esp-boards.test.ts`). Nor is a latch's switching point placed at a length without a solution: the
crossing is looked for further on (`settleEvent`).

An attempt that fails at 1 ps, the least the loop moves on by, does not fail for its length, and nor does the
first default step to fail, whose length is fixed. Newton is going round in circles there, between two parts that
each answer the other's last move. The step is tried once more with each iterate going half the way that Newton
sends it, then a fifth (`solveEased`). That is slow, and finds most of what there is to find: an NE555 with its
output on its trigger came up low at 9 V and stayed low, its trigger at 0 V (`tests/parts/ne555.test.ts`), and of
2,000 circuits put together at random the default step is left with 4 that it does not solve throughout, from 11.
A solution with voltages beyond all that the sources could add up to is not taken for one unless a coil can have
made them (`withinReach`).

If that fails too, the circuit keeps the state the last solved step left, for a capacitor would take its charge
from an iterate that solves nothing, and time moves on in steps four times longer each (`stayPut`). The first to
be solved is taken whatever its error. Until eight in a row have been, one that is not solved is not cut short
either, and the circuit goes on from the iterate it came to, if that is within reach: what stands in the way may
be a state that only a step taken changes, such as a charger's, and would do so for good. The graph's note on
steps that did not settle counts all of these (`tests/chips/timing.test.ts`: circuits wired wrongly).

Nor may time creep. Where only a picosecond's step has a solution, because next to nothing changes in it, the
next longer one fails again, and the bench would stand still. After 40 failed attempts within a nanosecond
(`PATIENCE`) the step is taken as one that fails at any length, and after half as many the next time, until the
circuit is through (`outOfPatience`).

Two more rules hold in adaptive timing only, whose steps can be that short:

- **Every capacitor has a stray capacitance to ground** at both ends, a hundred-millionth of its own and 10 pF at
  most (`STRAY_SHARE`), less than a real one has. What else holds a part that nothing ties to ground, as behind a
  transformer or a bridge that is off, is the solver's leak of 10⁻¹⁰ S. In a picosecond 5000 µF are 5·10⁹ S, and
  rounding loses the leak beside them: the whole part went up and down by hundreds of volts from one iterate to
  the next, and no step was solved. It shows only where a coil's current has nowhere else to go, for picoseconds.
- **A junction that conducts must have settled within a tenth of its thermal voltage** (`junctionsLag`). The
  iteration ends once every voltage moves by less than a thousandth of itself, which says little where an iterate
  has thrown a node far off: a MOSFET's drain with nothing on it stood at 117 V in a 3.3 V circuit, its body diode
  still on the way down by one thermal voltage an iterate.

The same continuation takes a step whose iteration stops on a singular matrix after its first iterate
(`strayedSingular`). The step's own matrix factorized, but an iterate strayed to where the circuit's does not. A
guess volts past a junction's knee is enough: a MOSFET's body diode 2.56 V forward is a pair of 1.4·10¹⁹ S
conductances, beside which the rest of its two rows is lost in a double's sixteen digits. In exact arithmetic that
matrix is regular; in doubles nothing left of it after elimination is above the 10⁻¹⁸ `sparse-lu.ts` takes for a
pivot. The continuation starts again from the span's first point, and its anchors keep each guess near the last one
that settled. A matrix that is singular from the step's start (a loop of voltage sources) is still given up at
once: no anchor makes that circuit solvable. The transistor-logic example shows the case: 24 MOSFETs and no
capacitor, so every step is a DC solve, the first from every node at 0 V. Its eighth or ninth iterate would not
factorize, and the first two steps kept non-solutions: NOR's output at 0.74 V where it is at 4.99 V, then 72 V and
−62 V on a 5 V circuit. Adaptive timing held the wrong state for 3 ms. Now the first step takes 23 pseudo-steps,
about a hundred factorizations, none of which fails, with no guess past 12 V where the free iteration had reached
37 V (19 ms, once: the steps after it reuse its operating point), and every output is at its logic level
from the first sample (`tests/parts/logic-power-up.test.ts`). Across the examples' first
hundred steps and the example's 128 input combinations, no other step takes this path.

## Buzzers

Every preset in `BUZZER_PRESETS` (`src/sim/buzzer.ts`, with the physics) is a datasheet and a
palette entry of its own: `src/schematic/components/buzzer.ts` builds one `ComponentDef` per
preset, id `buzzer-<preset id>`, carrying only its kind's model elements and inspector fields (the
four kinds' circuits have nothing in common), with the preset's values as the fields' placeholders.
`buzzerSpec(preset, props)` lays the overrides over the preset; `createDigitalPart` finds the preset
from the def id (`buzzerOfDef`). The symbol is 4 × 5 cells with both pins at the bottom; the
reference and, under it, the preset's `badge` (muted) sit above the bowl, on the side away from the
pins, so no wire runs through them in any rotation, and `+` is text, so it stays upright.

Every number a preset carries is read off its manufacturer's datasheet, and where a datasheet gives
both, the typical value rather than the guaranteed minimum or maximum: a simulated part should do
what a real one on the bench does. The sources, the readings and what is inferred are listed per
preset in the coursework's knowledge base (`docs/emul-buzzer/research/preset-verification.md` and
`sheets/`). Each preset also says whether its rated level is A-weighted (`ratedWeighting`), as its
datasheet measured it.

- **Passive magnetic**: the coil's resistance (rated for the power a 50 % square at the top of the
  operating range puts into it, heating with a 3 s time constant, failing open) in series with its
  inductance. No manufacturer publishes the inductance; it is the value that makes a coil switched
  at the rated voltage and frequency through a freewheeling diode draw the datasheet's mean current
  (1.65 mH for the CEM-1203(42), 2.48 mH for the AT-1224, 0.28 mH for the CMT-0904).
- **Passive piezo**: C0 between the pins and a Butterworth–Van Dyke motional branch through two
  hidden nodes: Cm a tenth of C0 (audible sounders' resonance and anti-resonance put the ratio at
  0.1–0.17), Lm resonating with Cm at the part's resonance, Rm setting its Q. The datasheet's
  capacitance is what a meter reads at its measuring frequency (1 kHz for the PKM13, 120 Hz for the
  PKM17), where the motional branch adds Cm / (1 − (f/f0)²), so C0 is solved for that reading to come
  out exact (4.97 nF for the PKM13's 5.5 nF). The datasheet's maximum input is a drive rating: over
  it, judged on the drive's amplitude (Vo-p, as the sheet defines it) rather than an instantaneous
  peak, the part warns; the ceramic depolarises, and C0 fails open, only at twice it, an inference
  from PZT's coercive field over a thin disc, since no maker publishes a destruction voltage.
  Operating-range warnings, here and for the other kinds, allow 2 % so that a part on exactly its
  limit through a switch's few millivolts does not warn.
- **Active** (magnetic or piezo): one resistor whose value the part answers live (`$osc`). Its
  oscillator starts at 0.8 × the bottom of the operating range and stops 10 % lower — no datasheet
  states either — and then switches the load between V / (2·I(V)) and 100 kΩ at the tone, half a
  period each, so the supply sees the ripple a blocking oscillator makes and its mean current is the
  datasheet's at whatever voltage it is on. Level, tone and current follow the datasheet's curves
  against the supply (`supply` on the preset, points read off the curves): an SDC1610M5-01 goes from
  89.3 dB(A), 2468 Hz and 15.9 mA at 4 V to 91.8 dB(A), 2340 Hz and 24.5 mA at 7 V, as TDK draws it.
  A part whose maker publishes no curves borrows the shape of the nearest one that does, scaled to
  its own rated point. Reversed it is 1 MΩ, and beside it runs a hidden reverse path from
  pin 2 to pin 1, the way a blocking oscillator (an NPN with the coil in its collector) conducts
  reversed: a 7 V zener (the transistor's emitter–base breakdown, typical for a small NPN), a diode
  (its base–collector junction, forward) and the oscillator's on-resistance standing for the coil.
  Up to 7 V reversed it draws nothing. Past that it clamps: a passive coil's kick on a shared rail
  (the "Buzzers on DC" example, where releasing SW1 drove the node to −8.5 V and an instant
  `reverse` rating used to kill the TMB12A05) now stops near −8 V and puts µJ into the junction.
  The zener is rated 0.15 W with the coil's 3 s heating time constant, so a sustained reverse is a
  matter of power and time: a stiff 12 V reversed drives 42 mA, 0.3 W, and the part dies in about
  2 s; the threshold for the TMB12A05 is about 9.9 V. An active piezo's driver IC gets the same
  path for want of its schematic (its 375 Ω on-resistance puts its threshold near 16 V).

The `Buzzer` digital part (`createDigitalPart`) runs beside the circuit. Each step it reads the
drive off the solved nodes (`senses` may name an internal node: the loop falls back to the netlist's
`nodeNet`): the coil current (V(1) − V($m)) / R, or the voltage across a piezo, or for an active
part its supply, from which its own oscillator makes a square at the tone, each step sampled as
the share of the step it is high. The drive goes through the sounder's response as a force, and
the pressure that comes out is both what the inspector reads and what the speaker plays. Each
resonance is the acceleration of a driven mass on a spring, s² / (s² + s·ω/Q + ω²); a part has one
or several (`frequency`/`q` and `modes`, relative to the first), and an enclosed sounder may add a
cavity high-pass of the same form (`cavity`), which gives the steeper fall below resonance its
Helmholtz cavity makes. Several modes are summed in power, Σ g²·|r_k|², because a coherent sum puts
notches between them that no datasheet curve shows (13 dB deep at 3.6 kHz for the CEM-1203(42)).
That magnitude is realised as one causal, minimum-phase filter: its zeros are the left-half-plane
square roots of the roots of Σ g_k² Π_{j≠k} D_j(s)D_j(−s), a polynomial in s² found by
Durand–Kerner in frequency normalised to the first mode (`src/sim/polynomial.ts`). Every pole and
zero is carried to the 20 µs step by z = e^{sT} and the gain matched at the first mode; that keeps
the response within 0.1 dB of the analog fit up to 12 kHz for every preset, where per-section
prewarped bilinear biquads were 0.4–1.9 dB out. The modes are fitted to each part's published
frequency response: a magnetic part's to its square-wave sweep, through the coil current a square
makes in R–L with a freewheeling diode, with the rated point held exact; a piezo's to its
square-wave sweep the same way where the maker publishes a consistent one (the PKM13, 0.9 dB rms),
otherwise to its sine sweep (the transfer function itself), peak by peak, with the half-power width
for Q (the fits and the digitized curves are kept in the coursework's knowledge base,
`docs/emul-buzzer/`). The peaks a
square drive makes at f1/3 and f1/5 come out by themselves. When the part is configured, a quarter of a second of its
datasheet's rated drive is run through the same filters and the scale set so that it reads the
rated level, A-weighted or flat as the datasheet measured it. An active part's oscillator drive is
scaled so that the level, through the same filters, lands on its datasheet's level-against-supply
curve at the tone it is then making. A magnetic part's force is its coil current (the magnet's bias
makes it linear), so a part driven under its operating range is quieter in proportion and nothing
more; no datasheet gives a steeper fall. The level is an A-weighted mean square over 5 ms (a 52 ms beep reads its level, and its tail is gone within 30 ms); the drive's
frequency comes from its rising crossings. The snapshot holds the level and tone of the last beep
for 1.5 s, and warns — after 50 ms, or 0.5 s for DC — about DC through a coil or across a piezo, a
drive outside the operating range, an active part below its start voltage, reversed (past its breakdown: the current it conducts and
whether that kills it), over its maximum, or switched on and off more than 50 times a second (it can only gate its own tone). The sound
arcs on the symbol (`PartDef` `sound`) take the level, 50 dB(A) dark to 100 dB(A) full, in tenths, so
the field re-renders only when they visibly change.

**Sound.** With a sounding part on the bench, the first Run creates an `AudioContext` (a user's
click, so the browser lets it play) and an AudioWorklet (`src/sim/audio-worklet.ts`), and hands the
simulation worker one end of a `MessageChannel` whose other end is the worklet's: the samples never
pass through the page. The loop adds up the parts' `pressure()` after every step and the worker sends
them each tick with the loudest part's pitch. `SoundStream` (`src/sim/sound-stream.ts`) keeps them in
a ring, low-passes them below the output's Nyquist and reads them out at the context's rate with
cubic interpolation, aiming at 60 ms of backlog: under 25 ms it jumps back, over 150 ms forward, by
whole periods of the pitch, crossfaded over 4 ms. A tone therefore plays at its true pitch whatever
the simulation's speed; only its duration follows the speed, as the toolbar's rate already says
(a pitch that followed the speed would make the metronome's PITCH knob lie). 90 dB SPL at 10 cm is
full scale (a 12 mm buzzer at its rating is louder still, and a `tanh` softens it); pausing fades out over 20 ms. The toolbar's
speaker sets a volume (squared, as loudness goes) and mute, kept per browser in `localStorage`.

The palette's MOSFETs avalanche: the body diode breaks down at 1.2 × the rated Vds (V(BR)DSS is a
minimum; parts break down above it), and its heating time constant is EAS / Pmax, so a pulse
shorter than that fails it once its energy passes the datasheet's single-pulse avalanche energy,
and a longer one is held against Pmax. No instantaneous power breaks it: 25 A at 66 V is 1.6 kW, and the IRLZ44N
is rated for it. The breakdown is limited in Newton as a junction of its own, and a step is taken only once
every conducting junction stands within 0.045 of a thermal voltage of its tangent (`junctionsHeld`): the node
test alone, 0.1 % of 66 V, leaves the current thirteen times off. A coil let go without a flyback diode is clamped instead of
killing the part on its Vds rating. A buzzer coil's kick lasts L·I / (V(BR) − Vdd) ≈ 2 µs, inside
one step: the step's share of it is what the solver sees.

## Op amps

Every preset in `OPAMP_PRESETS` (`src/sim/opamp.ts`) is one datasheet's typical figures at 25 °C
and a palette entry of its own, `opamp-<preset id>` (`src/schematic/components/opamp.ts`): the
generic "Op amp", an ideal amplifier with rails whose figures the inspector sets, and the LM358,
LM741, TL072, MCP6002 and LMV358, which have no settings. A symbol is one amplifier with its supply pins
drawn on it, the way a schematic draws a dual's two halves; the inspector names the package pins.

The `OPAMP` element is a single-pole macro-model with an unknown of its own beside the node
voltages: the output's target T. Its row is the input stage. Linear, it is T integrated by backward
Euler, (1 + leak)·T − k·(V(IN+) − V(IN−)) − leak·(V(V+) + V(V−)) / 2 = held + k·VOS with
k = 2π · GBW · dt and leak = k / gain: the target moves 2π · GBW volts a second per volt of drive
and settles at the open-loop gain times it, around mid-supply. Otherwise the row fixes it: slewing
(held ± SR · dt) or at a rail (V+ less the unloaded swing, V− plus it). The output stage drives T
through the output resistance, or past the short-circuit current holds that current; what it
sources comes from V+ and what it sinks goes to V−, beside the quiescent current from V+ to V− and
the bias currents (from V+ out of a PNP input, into an NPN or JFET one and on to V−). Both are
piecewise linear, and a Newton iteration moves either only to a region next to the one it solved
in: at a saturated guess the linear target is the open-loop gain on a stale drive, and a
negative-feedback loop thrown from rail to rail on it never converges. With T an unknown, a step
starts from the output stage where the last one left it rather than from the target that stale
drive would put it at.

Backward Euler is what makes a negative-feedback loop solvable at 20 µs a step — a follower's
closed-loop pole is a few hundred nanoseconds — but it damps a growing mode as surely: an op amp
with positive feedback (a Schmitt trigger, an astable) would settle on its unstable equilibrium and
stay. So after each solve, an op amp left linear has its loop measured through the factors
(`opampFeedback`: a unit in its target's row moves the drive at its inputs and the target, and
their ratio is the circuit's own feedback, whatever the row's gain). Past one over a whole step, it
tips over (`OA_TIP_*`) the way its drive pointed as the span began, and the span is solved again
with it slewing. A tipping op amp that reaches its rail is held there (`OA_HELD_*`) while its loop
would still tip, and the margin of a held one — its drive towards that rail — is an event like a
555's comparator (`findTimerEvent`): the step is solved up to the crossing and refined there,
committed, and the rest solved with the op amp tipping the other way, in the controlled sub-steps
a 555's switch gets. An astable whose half-period is 5.49 steps keeps it within 0.2 %. A free op
amp at a rail with no positive feedback, a clipping amplifier or an open-loop comparator, simply
moves between its regions. The latch is left out of the switch mask: holding changes no stamp, and
a step that starts with the mask changed restarts every capacitor the last sub-step's matrix makes
look stiff, the timing capacitor of an astable among them.

That puts the output right where a step ends and says nothing of the way there. Adaptive steps
follow it (`Engine.outputsWithin`). To them T is a capacitor of 1 / (2π · GBW) farads, with the time
constant its loop leaves it (`loopTau`), the trapezoid where a step resolves that, and a part of its
own in the error estimate.

- **Slewing** has no error on the way, so one step goes all of it. The next lands on the exponential
  the loop settles with, as far into it as the precision's volts allow. One that comes to a rail ends
  there.
- **On positive feedback** the output runs away from the few microvolts it is past its threshold by,
  e-fold every `loopTau`. A step takes a quarter of that at most (`OA_GROWTH`), and only an output in
  exact balance is tipped.
- **Held at a rail** by its feedback, it ends a step as a 555's latch does.
- **A false solution.** Over a long step the loop may go through more regions than Newton can sort
  out, and it then settles on an output outside the region it was solved in. Such a step is taken
  again, shorter (`outputsFit`).
- **After a change** a node stands, as a rule, where the change put it, from the start of the step. An
  output that slews does not, nor does what it drives. Probes, a digital input's threshold and a
  buzzer take those from where they were, less what else the change did to them (`startOf`; the
  output's own share comes from the unit that measured its loop, `goesWith`).
- **For the graph**, which draws straight lines from step to step, an output slews in steps short
  enough for the curve of what hangs on it, a diode for one. One that bends without slewing keeps
  within 1/2000 of its range of its line, and a step ends where the output comes to its current limit
  or off it.

The inspector reads the region (linear, slewing, saturated, current limited, held there by its
positive feedback), IN+ − IN−, a supply outside the specified range and inputs outside the
common-mode range or past the absolute maximum. The supply past its absolute maximum or the
package past its dissipation (a thermal time constant of 1 s) destroys the die, which shorts its
rails; a hidden substrate diode from V− to V+ burns on a reversed supply, and the MCP6002's input
diodes to VSS past the 2 mA its sheet allows.

## The linear solve

Each Newton iteration factors the MNA matrix and substitutes through it (`src/sim/sparse-lu.ts`). The matrix is
stamped dense, but every stamp goes through `Engine.cell`, which marks the entry in the factor's structural
pattern, so the pattern is every entry any stamp has touched, zero or not, as SPICE's `spGetElement` allocates
it. The first factorization orders the pivots the way Sparse 1.3 does in ngspice (`spOrderAndFactor` with
`DIAGONAL_PIVOTING`): the smallest Markowitz product (r − 1)(c − 1) among the diagonal entries that pass the
threshold, the whole matrix only when none does, a pivot accepted when it is at least 10⁻³ of the largest entry
left in its column (ngspice's `PIVREL`) and above 10⁻¹⁸. It records the fill-in, and every later factorization
walks only that pattern in that order. The order is redone when a stamp lands outside the pattern or when a
reused pivot falls under the threshold against its column, a stricter test than ngspice's `spFactor`, which
reuses the order until a pivot is exactly zero; KLU's guide recommends a check of this kind after `klu_refactor`.
On the examples the order is redone one to seven times in two simulated seconds.

A linear circuit keeps its factorization from step to step while nothing that is stamped into the
matrix changes. What can change is keyed in one number: every switch, arc, live resistance, tripped
polyfuse, battery step, controller and regulator state, pulse level and every pad's state and drive
step, folded into two 32-bit lanes (FNV-1a and a multiply-xorshift) and joined into 53 bits. A live
resistance goes in as its float's 64 bits, not rounded to whole ohms. The pads' share is rehashed only
when a pad's state or drive step was written. A base-31 sum, which this replaced, took
`(pad low, 1 Ω)` and `(pad high, 32 Ω)` for one circuit and solved the second on the first's factors
(`tests/solver/engine-lu-key.test.ts`).

The dense factorization this replaced cost O(n³) every step. On the metronome (53 unknowns, 115 elements) a 20 µs
step took 113 µs in Node, 46 of them in the factorization; it now takes about 45. Measured in headless
Chromium on the same machine, the metronome ran at 0.12× real time and now runs at 0.62×, the NE555 flasher at
1.3× and now 3.8×, the charge-and-boost board at 1.2× and now 3.4×. The rest of that gain came from walking
per-kind index lists instead of every element (strike checks, the switch mask, the Newton stamps), reusing the
operating-point memo's arrays, caching each part's heating factor per step length, and caching a wire's marker
speed while its current holds within 0.1 %.

Pads toggling into listen-only loads skip the solve too. A *leaf* is a pad's node with nothing but
fixed resistors, capacitors and pads on it, every other end on ground or on a node that is not a
leaf (an LCD's input with its pull-up and the pins' capacitance). Once the circuit has settled, a
step whose only change is pads on leaves is taken in closed form (`Engine.takeLeaves`): each leaf's
voltage from its conductances to its rails as they stand, its elements' readings with it, and the
change in current it puts on each rail summed since the last full solve, which, times that rail's
resistance through the circuit (`sourceAt`), must stay within 1 mV (`LEAF_DV`); a leaf whose own RC
is not done within 5 % of the step, or an element on it that would fail, declines too. A full solve
after that keeps the circuit settled as soon as what is left of the leaves' load step (node changes,
and a capacitor's current by the resistance it sees) is within the same millivolt. Against the same
circuit solved in full every step, nodes agree within 1.5 mV and currents within 1 % + 40 µA, with a
fifth of the factorizations (`tests/solver/engine-leaf.test.ts`); a Nano writing a parallel 1602 runs
2.4 times as fast (0.54× → 1.3× real time in Node, one thread).

Capacitors still easing off a load step settle the circuit too, once what they have left to move
any node by is under 10 µV (`SETTLED_TAIL`, `Engine.tailUnder`). With the circuit linearized where
the step left it, conductances G and the capacitors' currents J, the operating point they head for
is v − e with G e = −J, G being the step's matrix without the capacitors' companions: one more
factorization per factorization the step took, then a substitution per check — exact for a linear
circuit whatever the time constants and however capacitors share charge (an estimate per capacitor
through the step's matrix sees its neighbours as near shorts and misses a slow common mode). The
strict rule alone (every node within 1 µV a step, every capacitor drifting under 1 mV/s) holds a
pin's 10 pF to 10 fA and waited out a Nano's DTR-to-RESET 100 nF for some sixteen steps after every
PWM edge. A leaf-settled circuit uses the same solve with `LEAF_DV`. Against the strict rule, nodes
agree within 50 µV and currents within 1 % + 5 µA, a 1 s RC is never frozen on its way, and a Nano's
rail under a 490 Hz LED takes under a third of the factorizations (`tests/solver/engine-tail.test.ts`).
With the AVR's supply current no longer moving with the rail (it was scaled with VCC and then drawn
through a resistor, VCC² and a new resistor every step), the Nano dimmer went from 0.86× to 1.47×.

The same factors give the ADC its source. An ADC-capable pad's driving-point resistance is one
substitution with a unit vector at its node (`Engine.sourceAt`), less the companion conductance of
the capacitors on that node, whose capacitance is reported beside it; the loop hands both to the
core with the pad's voltage (`CoreHost.setAnalogSource`, two more sections of a worker's command
bank) whenever the factors change, at most once a millisecond on a nonlinear circuit. The ADC
charges its sampling capacitor through them in closed form over the sampling time (`heldVolts`
in `src/mcu/periph/adc.ts`), so a source impedance the solver sees only at 20 µs still acts
within the sub-microsecond window.

The pad's voltage itself is the solve's, a step old at most, which a pulse source wired straight
to an ADC pad would reach the samples with only: each edge up to a step late, and a pulse shorter
than a step and in phase with the steps never (a 50 kHz meter's 5 µs pulses were invisible, and
45 kHz read as 5 kHz). Where the source's net settles within 10 ns of an edge (its internal
resistance times the net's capacitance, against the 83 ns of the shortest sampling window), the
core samples the pad at the level the exact-time edges have left it in (`CoreHost.setAnalogLevels`,
two more sections of a worker's command bank). The volts of each level are still the solver's:
the level the step's solve was for as solved, the other the source's swing away from it through
the net's driving-point resistance over the source's own, which is all a level no step ends at
ever gets. A slower net, and a pad the core drives itself (an output, an alternate function, the
DAC), keep the solve's voltage (`tests/chips/adc-pulse-edges.test.ts`).

## Busy-waits

Firmware spends most of its time waiting: `HAL_Delay` calls `HAL_GetTick` and compares until the
SysTick handler has moved `uwTick` far enough, some 20 cycles a pass, nine thousand passes a
millisecond at 180 MHz; a main loop calling a function that returns at once until an interrupt
sets its flag (the Open746I-C's touch demo) is the same with a push, a pop and a table copied
onto the stack. The compiled core takes such a loop at once (`Cpu.spinCheck`): passes back to
an anchor block (a loop of up to eight blocks) that ran nothing but branches, loads, stores and
register-list pushes and pops (`pollPrefix`: a block whose rare path does more counts while the
pass ends before it) are watched after a few, and two passes in a row that leave every register,
flag and FP register as they were, store nothing that changes memory (`Bus.spyStores`, on only
for those two passes), touch no peripheral (`slowAccesses`), see nothing come due (`serviced`)
and cost the same cycles will repeat exactly until something outside the loop moves. Nothing does before the next deadline — SysTick, a peripheral event, the end of the
slice — since only events change memory or raise an exception, so the passes up to just before
it are counted (cycles, instructions) without running them, and the pass that reaches it runs as
usual: the interrupt finds the core at the same instruction and cycle as without the skip
(`tests/chips/stm32-busy-wait.test.ts`, against the interpreter after every slice of uneven length).
A loop polling a peripheral (a UART flag, `DWT->CYCCNT`) is run pass by pass. In Node the
Nucleo blink went from 0.98× to 6–7× real time, the serial example from 0.85× to 5×, I²C and
ADC from about 0.7× to 2.1–2.5×, the PWM example from 0.39× to 0.9× (a core alone in a lockstep
group now runs to the end of the step, stopping at its own edges, instead of 1 µs at a time),
the Open746I-C's touch demo from 0.86× to 1.26× and its lab 1 from 1.5× to 2.5×.

## Adaptive timing

The bench keeps time one of two ways (`src/sim/timing.ts`, chosen per browser in the speed menu and
sent to the worker as `timing`). **Fixed**, the default, is the 20 µs step above: every core runs a
step ahead of the solver, a pad's change reaches the circuit at the step's end, a PWM pad is
sampled at a random instant of each step. A digital part's output is drawn, each step, as the step
leaves it. One that changes faster than the steps can follow (a change under 25 steps after the
one before last) is drawn in the state that has had least of the time it is owed, so the circuit
keeps its average while its edges stay on the grid (`PulsedOutput`): a 20 kHz, 30 % PWM through a
74LS04 is high 70 % of the time in the circuit too, where the step's end alone, two and a half
steps to the period, made it 60 %. **Adaptive** drops the step:

- **Edges at their time.** Every pad wired to an analog net (not a pure digital net, which is exact
  already) is watched like a digital one: the core hands each change over with its time
  (`digitalOut`, the AVR's and PIC's with the pad's whole drive), the loop queues it, and the solver
  ends a step on it and takes the new drive from the next (`SimLoop.solveWindow`). A pulse source's
  edges, a part's own events (`quietUntil`), a terminal's bits and the loop's own (a held release, a
  bounce) are steps' ends the same way. A step reads a pulse source in its middle, so the level is
  the one it spans.
- **Windows.** The cores run first, up to `precision.lead` ahead of the solver (what an input they
  read may lag by: an ADC sample, a threshold crossed); the solver then crosses the window landing
  on each edge, and the cores read what it left. A circuit at rest with one core lets the core run
  on in leads until it changes something (`quietLead`, as `quietSteps` for the fixed step). A core
  looks at its RESET only as a window begins, so the end of the pulse that the PC's DTR gives an UNO,
  which holds RESET low for less than a millisecond, begins one (`tests/boards/arduino-dtr.test.ts`).
- **Steps between edges** are sized from the local truncation error of every capacitor, inductor and
  op amp output (`Engine.adaptiveEstimate`): one the step resolves is trapezoidal (second order), one
  quicker than half the step is backward Euler (it settles within the step and cannot ring), and
  one quicker than `precision.resolve` is backward Euler too and left out of the estimate. Each
  step may leave `precision.share` of the precision's volts (or amps, for a coil), and ten times that
  on a pad's own picofarads (`QUICK_ERROR`), which every edge on a bus charges anew; held so, an RC
  behind a 7 kHz square stays within each preset's volts (`tests/chips/timing.test.ts`), and
  a buzzer's coil current and sound are the same at every preset. No integrator is exact on a
  curve, hence the precision slider; edges need none. A sine source is followed to the same volts,
  and in no fewer than `precision.perSine` steps a period: behind an amplifier its microvolts are
  volts.
- **Time constants** (`Engine.refreshTaus`). A capacitor's is C/G and an inductor's L·G, against
  what its nodes see, unless that comes out too quick for the step to follow. It takes the nodes
  beside as standing still, so a capacitor behind its ESR or a closed switch, or in parallel with
  another, comes out quicker than any step, and with all of them left out of the estimate nothing
  would limit the step. The time constants are then raised to what the solution shows: how far a
  capacitor's voltage or a coil's current still has to go (one solve, the capacitors open and the
  coils shorted) over how fast it is going. What moves together has the same one however it is
  wired, and what is moving away from where it will end is not quick at all.
- **The first step after a change**, a latch's flip included, is backward Euler, cut to `precision.first` of the time constants
  near what changed (`firstStepAfter`). Those are the circuit's before the change, so the step is
  then held to the error it shows (`Engine.firstStepWithin`): half the difference between what it moved
  an element by and what a second one as long would, one more solve on the same factorization. More
  than twice as long as that allows, it is solved again shorter, as when a MOSFET closes a buzzer's
  coil onto its supply, or an RC's 100 µs hid behind the 100 ms of the RC it feeds. Where only pads
  changed and nothing but capacitors stores, it may also be longer than that share: the last edge
  into the same state says how far a step can reach with an error under a hundredth of a step's own
  share, and the solve is checked against it. A DS18B20's line under 4.7 kΩ moves a Nano's 100 nF by
  microvolts: one or two steps an edge, no further from Very fine than before
  (`tests/solver/engine-tail.test.ts`). Where a latch or a digital part's level cuts it short, what follows is a
  first step as well: the trapezoid would carry on a current that belongs to the part before the cut alone.
- **Every step after it** is held to the error it shows as well (`Engine.within`). One more than 1.5
  times longer than that allows is solved again (`REDO_SHARE`), because the steps before it have no
  sign of a transistor about to saturate or to tip over. Taken as it was, it would carry the current it
  began with to its end: an NPN emptying 100 nF pulled its collector to 4.8 V below ground
  (`tests/chips/timing.test.ts`).
- **A converter's mode** (regulating, limited, idle: a regulator, a charger, a boost chip) is chosen
  anew in the backward Euler step that replaces a trapezoidal one it changed in, not kept from it
  (`conductionChanged`, `fromStart`). The current carried over had put it there: a boost chip with
  100 nF at its output idled as soon as it had raised it, every 20 ns. Its modes must also meet, or
  no step short enough has a solution: current limiting ends where regulating asks for less. And a
  limit with no headroom left passes nothing whatever the voltage: with the slope it has above that,
  a charger's step had no solution when its USB was unplugged (`tests/parts/charge-boost.test.ts`).
- **Ringing.** The trapezoid carries each element's current over from step to step, and nothing
  damps one left going round a loop of capacitors, or on a node that has turned stiff since. It
  flips at every step while the voltages stay smooth, and the estimate shrinks the steps until the
  flipping no longer counts. Once the element that limits the step has flipped by as much three
  times running, one step of backward Euler for all of them, which carries nothing over, ends it.
- **A coil let go with nothing to catch it** (`Engine.releaseCoils`). A transistor that switches a
  relay off without a diode ends the coil's current within the first step, at hundreds of volts, and
  those are gone with the current. The trapezoid after it would hold half of them on over its own
  step: 95 mA through 10 mH turned into −185 mA. So a coil that would all but stand still in one more
  step like the first starts the next from the voltage it has there.
- **Loads that follow a part's state** (a live resistor: a WS2812's supply as its PWM share of
  each step, an MCU's) are a change only when they move by a fifth or more (`LOAD_EDGE`); smaller
  moves are left to the error estimate, as a cut after each would move them again.
- **At rest** is judged against the precision, not the fixed step's microvolt: once what the
  capacitors still have to move any node by (`tailUnder`) is under a quarter of it, the circuit is
  settled at once, the step that took the change included. Settled steps cost no solve, so a PWM
  into an LED costs one solve an edge. The factorization for it is kept per switch and pad state, a
  live load within a tenth of its value counting as the same state. A transistor may have come out
  of saturation since, which hardly shows in the matrix: its answer is put to the circuit as it is
  now, and counts if that is no more than a tenth off (`solveOpen`).
- **What samples at a rate** keeps it: a buzzer's filters run on 20 µs, so it is sensed at each
  20 µs point a step crosses, its nodes interpolated along the step (`senseGrid`). Probes and the
  oscilloscope weigh each step by its length, and a trace bucket a step crosses is interpolated;
  a wire's mean current takes from each step what moved the capacitors in it, the mean of the
  step's two ends for the trapezoid and its end for backward Euler (`Engine.stepStraight`);
  the eye's cascade behind an LED's brightness is stepped in closed form (`seeExact`), exact for
  a step of any length.
- **A long window** (a circuit at rest) ends after the lead in which the core made an edge. A core
  with a digital part on its nets stops at the edge itself, so it is run on to the window's end:
  behind the solver, its next edge would reach a part late, and a DS18B20's 30 µs answer would be
  over before the core read the line (`tests/boards/ds18b20-boards.test.ts`).
- **Digital parts.** A part's clock is read a hair before each step's end, as the fixed step reads
  it at the end (its next event ends the step), and never goes back when the solver cuts a step
  short. On a net no pad drives (a pulse source into a 74HC595, an RC into a Schmitt input) a step
  ends as the node passes a level one of its parts switches at, and so it does at the supply a part
  wakes up at (`SimLoop.mapCrossings`): the part hears it there, to `precision.gap`, and its answer
  is its propagation delay later in the circuit as in the logic. Between such levels the steps are
  as long as anywhere else, so a part's supply and strapped pins cost nothing. Reads
  come at uneven times, so a part measures seconds, never reads (`hc595.ts`): it sees its pins
  before the level that crossed in the same step is handed over; a line every part has let
  go of is such a net again (a PING)))'s SIG after its echo), in both timings, once the circuit has
  reached the level it was let go to, or at once where no core is on it and the solver stands at that
  instant. A drive a part has planned (an echo, a 1-Wire slave's hold)
  ends a step and reaches the circuit at its own time, however long the window, and so does what a part makes of a
  core's edge inside it (a PWM through a 74LS04), on a net with no pad and with anything but
  digital parts on it; a pulse source driving a part's net ends a window on each edge, since a part
  takes an edge as it comes where a core schedules it. A pad's own net keeps its level from the
  core's edges (a released I²C line is high the instant it lets go) until the release has settled in
  the circuit; from then until somebody drives it, the pad samples the voltage at a window's end by its
  own thresholds, and the parts hear it as on a net without a pad.
- **What an adaptive window still blurs.** A net with only chips on it is drawn once a window, by the
  shares of `PulsedOutput`: its average holds, its edges are up to a window off. One shared by a core's
  pad and a part is drawn as the window ends. The logic on both is exact, and a graph run draws them
  exactly where a curve shows them ([below](#the-graph)). A core reads a pin that only the circuit
  drives up to `precision.lead` late.
- **A line that a capacitor holds back.** The exact-time path joins the nets on either side of a small
  series resistor, and what one part drives the others hear at once. With a capacitor behind the
  resistor, or straight on the output, the circuit follows later. So the nets are joined only while R·C is
  shorter than may pass unheard (`SimLoop.lagsAllowed`): half a fixed step, or what the precision
  resolves. Otherwise the parts behind it go by the circuit (`joinNets`, `DigitalNet.slow`). Where a
  core listens, or answers through a part, it may be a lead: off the circuit the core would hear it a
  lead late anyway. A resistor to a supply is a pull-up and joins nothing.
- **Ratings.** The fixed step's 20 µs lets by what is faster than that — the inrush into a rail's
  capacitors through a supply's 0.1 Ω, tens of amps for a microsecond — and the ratings a part
  breaks at at once (a surge, a voltage, a current far past its own) were set against what it
  shows. Adaptive steps resolve it, so such a rating breaks a part once it has been past it for
  20 µs without a break (`Engine.instant`); ratings that heat a part were timed already. The
  running averages (RMS readings, the eye) start from the circuit after its first 20 µs too, at rest
  or not, and a tripped polyfuse walks up to its hot branch a step per 20 µs, as the fixed step walks
  it: each step reads the voltage the last left across it, which the rail behind takes that long to
  give up.
- **Determinism.** A tick stops after `ADAPTIVE_STEP_BUDGET` × the fixed step's steps, never on the
  wall clock, so a run is the same on a busy machine; every window and step moves time on by at
  least a picosecond (more where a run is long enough for a picosecond to round away).

Adaptive cores run in the simulation worker: a pipelined worker would hand its edges over a step
late. With every bench forced adaptive the suite's checks pass but for the ones that pin the fixed
step's own arithmetic (its quiet stepping, a core in a worker, the voltage a limit reads at the
instant it trips, which of two limits trips first on a rise the fixed step takes in one), and the
ones that read what the fixed step smears: a coil's kick through a reverse path is −13.6 V
resolved (−9.6 V at 20 µs), a buzzer's drive-level warnings read its peak and mean on the 20 µs
grid, where an edge off the grid lands differently, and an op amp's output checked against its
input once per 10 ms lands on another phase of their 1 kHz.

What adaptive costs is counted in solver steps, which no other load on the machine changes (Normal
precision, per simulated second, against the fixed step's 50 000): nucleo-pwm, a 20 kHz PWM into
an LED, takes 100 200 steps, 74 300 factorizations against 65 100; nucleo-melody, a piezo's
resonance resolved to the precision, about 151 000 to 158 000 steps and 300 000 to 314 000
factorizations: a resonator rings through every step, and an error held to a millivolt takes about
forty of them a cycle. A Nano reading a DS18B20 takes 24 000 steps. An UNO's pin 13 lights its LED
through an op amp, whose 5 µs from rail to rail are followed: sixteen steps an edge. A step's own cost grows with
the circuit: the Nucleo's solder bridges took its model from 44 unknowns to 57, and each of its
steps with them. In real time, `pnpm bench <id> 3 --speed=100 --adaptive` on 12th Gen Intel(R)
Core(TM) i7-12650H under WSL2, Node 26.8.1, one bench at a time with a dev server idling beside
it, December 2026: nucleo-blink 11.8×, lab1-f746 6.2×, nucleo-i2c 2.1×, nucleo-adc 1.5×,
nucleo-pwm 0.35×, nucleo-melody 0.16×. `EMUL_TIMING=adaptive` runs the test suite with every bench
adaptive (`scripts/lib/adaptive-preload.ts`).

## The graph

The dock's Graph tab (`src/components/graph/`) shows curves of a circuit that are calculated rather
than watched. *Transient* goes from power-on to a chosen time, at the solver's own pace, every point
it took; it is what this section is about. *DC sweep* is one of the [DC analyses](#dc-analysis), and
*AC* takes a [small signal](#ac-analysis) through a range of frequencies. Each keeps its curves and
its view in a store of its own (`graph-store.ts`) while another is shown; what they are of, the
channels, is one list.

- **A bench of its own.** `TransientRun` (`src/sim/transient.ts`) gives the circuit to a second
  `SimLoop`, firmware and digital parts included, and runs it from power-on (`SimLoop.runTo`) under
  adaptive timing at Fine, whatever the bench on the field is set to. That one is not touched, and may
  run on meanwhile. The switches stand where they stood when Run was pressed, and stay there. An
  ESP8266 is told that its edges are looked at, as under the scope (`SimLoop.observed`), and finds no
  Wi-Fi: its networks are the page's, which no run waits for. The tab says so (`TransientRun.offline`).
- **In a worker of its own** (`transient-worker.ts`), one a run; Stop ends the worker. It loads part
  files and the ESP8266's core as the bench's worker does. It reports ten times a second by the wall
  clock, but where it pauses moves no step: a window is limited in simulated time and in steps
  (`RUN_WINDOW`, `RUN_WINDOW_STEPS`), so one drawing has one set of curves on any machine.
- **Nothing breaks** (`SimLoop.partsBreak` off). An element past a rating is named once, with the time
  the bench would have burnt it at, and works on without its ratings (`Engine.spare`). A voltage past
  one counts however short it was (`Engine.peaksCount`): on the bench it must last 20 µs.
- **Diodes and transistors take time to switch**: they are [SPICE's](#semiconductors-in-the-graph),
  at the temperature set in the tab.
- **Every instant the solver accepts** is a point (`SimLoop.onInstant`). `SimLoop.curveReader` reads a
  voltage off the nodes, and a current from the terminals' sums the wires are animated by.
- **Every edge on a line it shows.** What a live window draws once, the lines between chips and those a
  core shares with one, a run draws edge by edge where a curve hangs on them (`SimLoop.drawnNets`): by
  way of anything that passes a current on, except a supply, and through what the chips that drive a line
  read off the circuit. The other lines stay as they are on the bench, or every bit of a bus nobody looks
  at would be solved: at 400 kHz each edge takes some 26 steps.
- **Jumps stand upright** (`graph-curve.ts`). Where something changes at once, the solver has the value
  before and the one at the end of the step that took the change (`Engine.stepBroke`). That step goes at
  most a tenth of the way to the next event, and the one after it, carried back over it, tells how
  much of the way was gone at once (`landing`): all of a gate's edge, none of a capacitor's voltage. A
  charge that was over within the step is drawn as a needle (`spent`), and so is the voltage a contact
  gap broke down at (`Engine.strikeVolts`).
- **What it cannot follow, it names**: a 555, an op amp or a logic chip that switches itself back faster
  than the precision resolves, with the time from which the curves may be wrong (`TransientNews.outrun`).
- **Thinned.** A point is left out where the line between its neighbours passes within 1/100,000 of
  what the curve spans, so a rail at rest costs two. A run keeps up to 2,000,000 points in all its
  curves, 32 MB, and stops there and says so.
- **Drawn** at most four points to a column of pixels (`curve-math.ts`: where the curve enters, its
  lowest, its highest, where it leaves), so a million points cost what a few thousand do and no needle
  is lost between two pixels. Volts and amps have a pane and a scale each over one axis. Zoom,
  cursors and CSV read the same points; nothing is calculated again.
- **Channels.** Voltages are the scope's own probes; currents are clamps on a pin or a wire
  (`clamp.ts`), which follow their wire through an edit. Both come out of one pool of eight colours.

## DC analysis

The circuit where it stays once everything that takes time is over (`src/sim/dc.ts`): one *operating
point* shown on the drawing (D), or a *DC sweep*, 501 of them over the range of one setting, in the
Graph tab. Like a transient run, each is a `SimLoop` of its own in a worker (`dc-worker.ts`), on
which nothing burns; the bench on the field is not touched.

- **At rest** (`atDc`, `Engine.dc`). A capacitor is open. A coil is a branch with a current of its own
  and 1 µΩ: as a conductance it would drown the 10 GΩ leak that holds a node with nothing else on it.
  A sine source stands at its offset and a pulse source at its low level. A battery has its voltage
  under the load for good, both diffusion pairs charged, and keeps the charge it was given; a
  resettable fuse has tripped if the load would trip it.
- **In rounds** (`Engine.restRound`, `SimLoop.settle`). A round solves the circuit with its latches as
  they are, to 1 µV and a ten-millionth, then switches every latch the solution switches: a 555, a
  protection, an op amp held at a rail by its feedback. The logic chips answer in between, one gate
  deep a round. It is over once a round changes nothing.
- **Never at rest.** An output or a latch that has switched more than 32 times will not stop: a 555
  left to run, a ring of gates. 48 more rounds are watched then, and what moves in them has no value:
  NaN, "varies" on the field, a gap in a curve. What stands still beside it is still read.
- **Hard to find.** Newton gets 200 iterations, the regions freezing after 80, then the
  pseudo-transient above. Where an op amp's gain throws both from rail to rail, the op amps walk there
  as they do on the bench (`walkOpamps`): from the last solution in spans from 0.1 µs, each twice as
  long as the last, slewing. A regulator that is on pulls its own input down and one that is off lets
  it back up; if that input is also its enable pin, it rests in between (`REG_STARVED`).
- **What has no DC state is held** (`HeldPins`). A microcontroller's pins are where its firmware has
  put them, and a counter or a terminal remembers. The analysis asks the bench what each of their pins
  drives and draws at that instant and solves the circuit around that. Gates and decoders answer from
  their inputs alone (`DigitalPart.combinational`) and are solved with it. Before the bench has run
  there is nothing to hold: the chips power up in the analysis, and a board's pins are open.
- **A sweep** (`SweepRun`) changes the values of the circuit's sources, resistors and batteries and
  nothing else (`Engine.retune`), so the netlist is built once, and each point starts from the one
  before. A Schmitt trigger therefore shows the branch it is on; sweeping from the higher value to the
  lower shows the other. `sweepOptions` (`sweeps.ts`) lists the settings that qualify by trying them: a
  source's voltage, a resistance, a wiper, a battery's charge. Power symbols that are set the same are
  one supply and change together.
- **On the field** (`use-operating-point.ts`) the answer takes the place of the bench's voltages and
  currents, so the labels beside the wires, the pointer's card, the inspector, the probe and the
  parts' looks all read it. It is solved again when a part, a wire or a switch changes. Opening it
  pauses the bench; running the bench closes it.

## AC analysis

How the circuit answers a small signal of one of its sources, by the signal's frequency
(`src/sim/ac.ts`): *AC* in the Graph tab, a gain and a phase to every curve, worked out in the DC
analyses' worker.

- **About the circuit at rest.** It is first brought to its DC operating point as above, with the same
  things held. There every part is replaced by what it is to a signal too small to move it: a diode by
  its slope, a transistor by the current it gives for a change at its base. That is the matrix Newton
  solves with, so `Engine.smallSignal` takes it as it stands (*g*) and writes beside it what the rest
  left out, all that goes with the frequency (*c*): capacitors, coils, the lag of an op amp behind its
  gain-bandwidth, a battery's two diffusion pairs, a junction's charge. What the DC analysis adds is taken out: a coil's
  1 µΩ, and the 10 GΩ leak of a node that the circuit holds, which would load a quartz crystal.
- **One source is the signal** (`acInputs` in `sweeps.ts`), 1 V at a phase of 0 whatever it is set to;
  power symbols that are set the same are one. The other sources stand still and so do logic levels:
  an output is the resistance of its driver.
- **Solved once a frequency**: (g + jωc)·x = b, by complex elimination (`complex-solve.ts`). A current
  is what an ammeter in the pin's lead reads, a source of 0 V added to the netlist (`metered`).
- **Points where the curves need them.** Ten a decade and one between each two, and halves of that
  wherever a straight line would miss a gain by 0.01 dB or a phase by 0.1°. A resonance may be
  narrower than any spacing and show at neither point beside it. The angle of the determinant turns
  by half a turn over it, however narrow it is: more than 1.5 rad between two points, and there is one
  to look for. A watch crystal's is a 46,000th of its frequency wide, and its peak is found.
- **In decibels and degrees**: of the input's 1 V, a current's of 1 A for each volt of it, and a phase
  that goes on past ±180° instead of jumping back. On a logarithmic axis the store keeps the logarithm
  of the frequency; the ticks, the cursors and the CSV have the frequency itself.
- **What it says besides.** Parts without a bandwidth of their own (regulators, converters, a diode or
  a transistor whose charges are set to 0) pass any frequency here, so the tab names those the signal
  goes through. It names curves that nothing of the input arrives at, rather than draw the solver's leak
  at −200 dB. A circuit that never rests has no answer; what keeps it moving is named.

## Semiconductors in the graph

On the bench a diode, a transistor and a MOSFET are the current they conduct and switch at once, which
is what lets 20 µs steps keep up with the clock. The graph's analyses and the operating point have
SPICE's models of them. A temperature is what asks for them (`SimLoop.celsius`): with one,
`buildNetlist` puts `realDiode`, `realBjt` and `realMos` in place of the bench's
(`src/sim/semiconductor.ts`), in boards and modules too.

- **The laws** (`src/sim/devices.ts`) are the ones LTspice was measured to have: Berkeley SPICE's diode
  with its breakdown, recombination and high injection; the Gummel–Poon transistor with avalanche in
  the collector's junction and a breakdown of the emitter's; and VDMOS, LTspice's power MOSFET, whose
  body diode is a diode of its own. The fields have SPICE's names.
- **The figures** come from a `.model` card pasted into the part (`model-card.ts`), which stands for the
  whole device; what it leaves out is SPICE's default. It reads diodes, bipolar transistors of level 1,
  VDMOS, and MOSFETs of levels 1 and 3. Without a card they are the bench's own, so that both agree at
  rest, and what the part adds (`Element.spice`, `spice-figures.ts`): the capacitances, times,
  breakdown and drift its datasheet gives. A blank field is the typical figure of the part it is drawn
  as, which the inspector shows in its place, and 0 is none of it.
- **What is inside a device is in the circuit.** Its series resistances are resistors and its charges
  capacitors, elements like any other but `hidden`. The device works out its charges at every iteration
  (`Resolved.charge`, `stampCharge`), and a companion is made of the coulombs, (Q − Q₀)/(θ·dt), so none
  is lost however far the capacitance moves in a step. A transistor's emitter charge goes by its
  collector's voltage as well (`crossed`).
- **Steps** are adaptive timing's, with two things added. Their error is counted in a device's charge
  too, not in its volts alone (`CHARGE_SHARE`): a junction that conducts holds e times as much 26 mV
  further up, and how long it takes to be rid of it is what counts. And a device's capacitances are
  followed 10,000 times further down than the circuit's (`QUICK_RESOLVE`), through the picoseconds in
  which a power MOSFET's nanofarads fill through its milliohms.
- **An averaged chip stays averaged.** A bare boost converter's current is that of many cycles, so the
  diode at its switch pin holds no charge. In its place the chip draws a little more the further its
  pin stands above its input, and less below (`boostHold`): no jump in the coil's current takes the
  pin below ground, on the bench either.
- **One temperature** for all of them, 27 °C unless the Graph tab says otherwise. It moves the thermal
  voltage, the saturation currents, gains, thresholds, breakdowns and capacitances, as SPICE has it.
  Resistors, op amps, regulators and logic chips stay as they are.

## Threads

The UI thread draws; the simulation worker runs the analog solver, the digital parts and the
loop; and, when the page is cross-origin isolated (the dev server and nginx send the COOP/COEP
headers), every MCU core runs in a worker of its own, pipelined one 20 µs step ahead of the
solver — pad and pin levels cross with 20 µs of latency, which the inspector says ("Runs:
worker (pipelined)"). Every family runs there: the worker drives the same in-process host the
loop would (`LocalCore`, `AvrCore`, `PicCore`). A core with a digital part on its nets that can
answer (an I²C EEPROM, the GT911; not an LCD whose R/W is grounded) must run in step with the
loop, since the first exchange already needs its answer in time, and so must a core with two of
its own pads on one net. A worker in step waits on the loop every step and measured 2–3 times
slower than the same core in the simulation worker (Chrome: nucleo-pwm 0.16× against 0.49×,
open746-lcd 0.82× against 1.67×), so such a core runs in the simulation worker from the start;
one already running in its worker when the part is wired stays there, in step, since a move
reloads it (`tests/chips/core-placement.test.ts`). Two cores sharing a net stay in the solver's
thread in lockstep. Without isolation everything runs in the simulation worker.

The loop waits on a worker's answer with `Atomics.wait`, so a worker that never answers would
freeze the whole bench: no time, no Pause, no Start over. Two things keep that from happening.
An error inside a run — the emulator's own, not the firmware's — halts that core with
"emulator error: …" as its reason, in a worker or in this thread, and the worker answers as
usual. And a worker that still does not answer within 10 s is given up on: its core halts as
"the core's worker stopped answering" and stays halted, and the bench runs on without it
(`tests/chips/core-failure.test.ts`). A core is not run at all until its worker has started
(`ready`): a browser cannot start a nested worker while its parent is blocked, which is how
Compile on a running board deadlocked before.

## The debugger

Breakpoints and steps are the core's business: `src/mcu/debugger.ts` sits beside the CPU in whichever thread runs it and
resolves breakpoints (a source line, a function, an address) against the image's own line table (`src/debug/lines.ts`, the code
the editor marks lines with). A compiled block ends where a breakpoint is, so the JIT keeps its speed between them. A line step
runs until a statement of another line starts, with blocks split at line boundaries while it lasts; step over and step out run
to the return address under a temporary breakpoint, the stack pointer checked so a recursive call does not end them early; an
interrupt taken mid-step runs to its return. A fault stops the core as it is entered (vector catch, on unless the board turns it
off), and so does a `BKPT`.

The unit knows a core only through `DebugTarget` (in `debugger.ts`): byte addresses, the stack pointer, the interrupt context,
which instructions are calls and where a call returns to. The Cortex-M `Cpu` implements it itself; `src/mcu/avr/debug.ts` adapts
the AVR core, whose program counter counts words and whose calls leave the return address on the stack. The UI's half takes
what differs between images from `src/debug/arch.ts`: pointer width, and how a pointer the program holds maps onto the one
address space the debugger reads (identity on ARM; avr-gdb's flash at 0, data space at 0x800000, EEPROM at 0x810000 on the
AVR). Registers come as `ArmRegisters | AvrRegisters`, the unwinder and the registers pane branch on `arch`.

A probe on a real board halts the core while the world runs on; here the bench is one machine. A stop on any core ends the
solver step it happened in and pauses the loop (`SimLoop.debugStops`), so the circuit freezes with the program, and a step takes
the whole bench along for as long as it runs: stepping over `HAL_Delay(500)` runs the circuit 500 ms. A core in a worker reports
its stop in the output bank of its SharedArrayBuffer. Registers and memory are read at a stop by message (`inspect`) and never
disturb a peripheral: a USART's DR or an I²C status register is peeked, not read.

The UI's side is `src/debug/session.ts`. At a stop it fetches the registers and the chip's RAM, unwinds the stack through the call
frame information and the exception frames (a handler shows what it interrupted), and evaluates what the views ask for: variables
through their location lists, C expressions over the program's types, the macros (`GPIOB->ODR`). Memory it does not have is
fetched, and the view is read again. A value set from the views (`src/debug/assign.ts`) becomes writes that travel with an
`inspect`: the core makes them first and the reply reads the state after them. Memory is stored as the core's own stores
would be (a peripheral register does what a store to it does; flash and ROM refuse), a caller's register goes to the stack
slot its callee saved it in, and a member of a struct the compiler split into registers sends the whole struct back. The
DWARF reader and the evaluator come with the code panel's chunk, not the page's. A file
the image names is shown from the board's project when the image was built from it (Compile records the files' hashes on the
board, so a file edited since the build is flagged), from a read-only source added for the debugger and saved with the
board, or from the site's `/st/`. Failing all of those, the disassembly is the view; it is one click away for any image, HEX and
BIN included.
