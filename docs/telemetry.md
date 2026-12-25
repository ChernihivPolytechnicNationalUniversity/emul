# Performance telemetry

εmul can report how fast it loads and runs, and what broke, so that we know what to make faster and on which machines. The code is in `src/lib/telemetry/`, sent with [Grafana Faro](https://github.com/grafana/faro-web-sdk) to an OpenTelemetry collector.

It is off unless `/config.json` names a collector, so a copy you host yourself sends nothing:

```json
{ "version": "1.0.0", "telemetry": { "url": "https://collector.example/v1/logs", "sampling": 1 } }
```

`sampling` is the share of visits reported, all by default. It also stays off with Do Not Track or Global Privacy Control, and when the visitor unticks **Help → Send performance data**. Unticking stops it at once and forgets the visit's id.

## What is sent

Every 5 seconds, and when the page is hidden. A batch the network loses is not sent again.

| Record | What it says |
|---|---|
| `load-stage`, `load-piece`, `load-files`, `load-file` | When each stage of the load was reached, how long each part's file and the example's firmware took, and the 20 slowest files |
| `run-start`, `run-stop` | The example's id or `project`, the chips, the number of parts and wires, the speed asked for, whether it started by itself |
| `sim-second` | One a second while the bench runs on screen: the speed reached and asked for, frames drawn, how busy the simulation thread was and which share went to `cores`, `digital`, `solver`, `bench` and `snapshot`, the heaviest part by its catalogue id |
| `device`, `device-details`, `device-load`, `device-memory` | Browser, system, processor cores, memory, graphics card, screen, battery, network, and how loaded the machine is |
| `route` | Country and Cloudflare site, without the address |
| `first-action`, `leave` | What part of the page was used first, and how long the page was looked at |
| Errors | The message and stack of what broke, and where |

`blame` in `sim-second` is the verdict: a phase when the bench is behind its speed on a busy thread, `starved` when it is behind on an idle one, `page` when the bench is on time but few frames are drawn, `none` otherwise.

## What is never sent

The schematic, code, firmware, names of projects and files, links to shared benches and rooms, what is typed. Error messages lose everything in quotes and every share or room id before they leave the page (`scrub.ts`). The visit's id is random and ends with the tab.

## Reading it

In VictoriaLogs, the speed and the cause by example:

```
{service.name="emul-web"} _msg:="sim-second"
| stats by ("faro.measurement.context.from", "faro.measurement.context.blame")
    quantile(0.5, "measurement.values.rate") speed, count() seconds
```
