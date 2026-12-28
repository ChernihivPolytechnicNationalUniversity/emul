# Joystick

[Field / Controls / Joystick](http://localhost:6006/?path=/docs/field-controls-joystick--docs) lets you configure a five-way switch, try the contacts and inspect simulated bounce. The standalone preview works without a board or wiring.

## Read a contact

Use the arrow keys or press a direction on the drawing. Space, Enter and a press on the middle close CTR. Let go to return to neutral. The Open746I-C example keeps the most recent contact in view. Before the first action it shows CTR. Choose a direction in Controls to start with it held.

## Input and artwork

[Joystick](../src/components/field/Joystick.tsx) takes a direction, detail level, geometry, markings and optional change handler. Its origin is the shaft centre. Coordinates are millimetres. The 7.35 × 7.5 mm chamfered case at 45° follows the [SKRH drawing, figure 1](https://tech.alpsalpine.com/cms.media/product_catalog_mu_02_skrh_en_34aeb8c2e3.pdf#page=1). These proportions describe one housing style.

The [input rules](../src/components/field/joystick-input.ts) keep cap diameter and centre hit radius independent. The controls accept 2–4 mm for the cap and 1–3 mm for the target radius. They start at 3.2 mm and 2 mm respectively. The radius grows toward six screen pixels when zooming out, capped at 3 mm to leave room for the four directions. Tilt moves the cap by 0.72 mm. A centre press fills it and scales it to 78%. These dimensions describe the illustration.

Rotate the switch clockwise by quarter turns. Each printed name follows its contact and stays upright. Direction and the arrow keys follow the screen. After a 90° turn the original top contact A is on the right. The centre stays in place.

Turn arrows and labels on or off separately. Give each direction up to six characters. Empty text hides that name. Label size sets the font size in millimetres from 1.2 to 3.2, with 2.32 as the initial value. The preview makes room for longer names without shrinking the case. The [Qwiic navigation switch](https://docs.sparkfun.com/SparkFun_Qwiic_Navigation_Switch/single_page) illustrates the words-only style.

Label gap moves each name radially outward from its normal position. Its 0–10 mm editor range follows the shared label gap. Turning off labels hides the names, size and gap controls while retaining the values.

Only one contact closes at a time. The larger displacement chooses the axis, with vertical winning a tie. Crossing the centre while dragging between directions gives neutral. A new press at the centre selects CTR. The most recently held arrow wins and releasing it restores the previous held key. Escape, focus loss, pointer cancellation and lost capture clear the input.

| Field detail | Pixels per cell | Visible features |
|---|---:|---|
| Full | 12 and up | Case, terminals, collar, cap, arrows and letters |
| Simple | 5 to below 12 | Case, recess and cap |
| Silhouette | Below 5 | Outline and moving cap |

## Contact bounce

The [Bounce example](http://localhost:6006/?path=/story/field-controls-joystick--bounce) shows both edges of the centre switch. It and the Open746I-C example call [the simulator's generator](../src/sim/bounce.ts) for each make and break. Each contact has its own repeatable sequence. Press number 1 uses transition indices 0 and 1 for that contact. The next press uses 2 and 3. This reproduces the same burst for the same contact, cycle and limit. Turning bounce off gives one edge in each plot.

The preview starts at a 6 ms upper bound. Change the limit from 0.1 to 50 ms and choose press 1 through 100. These are display settings. Each plotted burst begins with the requested transition. A pair of additional edges represents each re-strike. At 6 ms the generator fits three to nine re-strikes. The shortest interval is three solver steps, or 60 µs. Smaller time limits can fit fewer re-strikes or none.

Each plot starts at its own transition. The charts omit hold time, solver stepping, pull-up voltage and firmware filtering. The [simulation loop](../src/sim/loop.ts) holds short presses for at least 50 ms of simulated time. The [firmware tests](../tests/parts/bounce-joystick.test.ts) check this separately against the running-light lab's 20 ms debounce window.

## Board example

[Open746I-C](http://localhost:6006/?path=/story/field-controls-joystick--open-board) uses the S1 connections on the Waveshare board. Hold a direction or press the centre, release it and toggle its KEY JMP link. Each of the five settings persists independently while the example is open. This changes only the preview. The existing schematic, its five buttons and saved documents stay unchanged.

| Direction | S1 terminal | GPIO | Header pin | KEY JMP | Schematic ID |
|---|---|---|---|---|---|
| Up | A, 1 | PG2 | P20-14 | 1–2 | JOY_A |
| Right | B, 4 | PG3 | P20-15 | 3–4 | JOY_B |
| Left | C, 3 | PD4 | P12-8 | 5–6 | JOY_C |
| Down | D, 6 | PD5 | P12-10 | 7–8 | JOY_D |
| Centre | CTR, 2 | PI11 | P18-13 | 9–10 | JOY_CTR |

The [Waveshare schematic, sheet 2](https://files.waveshare.com/upload/1/12/Open746I-C-Schematic.pdf#page=2) connects common terminal 5 to ground. Terminals 7 and 8 are shield connections. A fitted JMP4 link lets a closed switch ground its GPIO. A released switch leaves the input undriven, so the firmware needs a pull-up. Removing the selected link isolates that GPIO. The contact can still bounce. The chart shows the switch contact independently of the link or firmware.

The [adapter](../src/components/field/joystick-open746.ts) resolves the button, GPIO, pin, jumper and bounce defaults from the [board definition](../src/schematic/components/open746i-c.ts). [Tests](../tests/looks/joystick-input.test.ts) check each against an independent table and verify both switches in series.

This example seeds its two traces with the board reference U1 and each schematic contact ID. The upper bound of 6 ms comes from the board definition. It is an estimate based on [Ganssle's switch survey](https://www.eng.utah.edu/~cs5780/debouncing.pdf). The fitted S1 part number and its actual bounce time remain unconfirmed.
