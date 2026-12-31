# Silicon errata and known board faults

An errata sheet is the maker's own list of what a released chip does differently from its manual. ST calls it
"Errata sheet" (ES…), Microchip "Silicon Errata" (DS80…), Arm "Software Developer Errata Notice" (SDEN).
Firmware that is right by the manual can still fail on the bench because of one, so εmul has to know them.

## The rule

A chip or a board is not finished until every known fault of it has a row in a file here.

1. Take the current sheet from the maker's site, write down its number, revision and date, and check that the revision
   covers the silicon we model. Add the core's own errata from Arm and the board manual's product history and limitations.
2. Give every item, down to the last one, one status:

   | Status | Means |
   |---|---|
   | Modelled | εmul misbehaves the way the chip does, and a test checks it |
   | Reported | εmul detects the trigger at run time and the inspector names the erratum |
   | Function absent | the item concerns a function εmul does not have, and the inspector says so when firmware uses it |
   | Not reproduced | neither; the row says why |
   | Not applicable | the part, package or silicon revision does not have it |

3. A repeatable fault with a known result is modelled. A fault with a detectable trigger and an unspecified or
   occasional result is reported. Only a fault that needs something εmul does not simulate stays "Not reproduced".
4. The text in the inspector carries the sheet's number and the section, for example `silicon erratum ES0298 2.2.10`.
5. Faults from forums and issue trackers are kept apart from the maker's, with a link and a note on whether the maker confirmed them.
   They are never modelled as fact. The one exception is a published measurement that states its setup and repeat counts and came out
   the same every time. It may be modelled if its row, and any note in the inspector, say who measured it and that ST has not confirmed it.
6. When a newer revision of a sheet appears, compare it with the file and update both.

## Files

| Part | Sheet | File |
|---|---|---|
| STM32F446RE, NUCLEO-F446RE | ES0298 Rev 8 | [stm32f446.md](stm32f446.md) |

The other chips do not have a file yet. What is modelled for the ATmega328P, PIC16F62x and ENC28J60 is in [coverage.md](../coverage.md).
