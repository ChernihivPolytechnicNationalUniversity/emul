import { describe, expect, it } from "vitest"
import { rustName } from "@/mcu/rust-symbol"

describe("rust-symbol", () => {
  it.each([
    ["_RNvNtCs1234_7mycrate3foo3bar", "mycrate::foo::bar"],
    ["_RNvNtCs4zmfHJ4lVDM_11arduino_hal5delay8delay_ms", "arduino_hal::delay::delay_ms"],
    ["_RNvMs_NtCskJ7VrxGKFX9_10atmega_hal4portNtB4_4Pins3new", "atmega_hal::port::Pins::new"],
    ["_RNvXs1_NtCs8cHP8YATUCP_15avr_hal_generic5delayINtB5_5DelayNtNtB7_5clock5MHz16EINtNtNtCs9wAoaEekr4J_12embedded_hal8blocking5delay7DelayUstE8delay_us", "avr_hal_generic::delay::Delay::delay_us"],
    ["_RINvMNtCs66qKydZuC8N_4core3cmpNtB3_8Ordering9then_withNCNvXs0_NtNtB5_5panic8locationNtBY_8LocationNtB3_3Ord3cmp0EB5_", "core::cmp::Ordering::then_with"],
    ["_RINvMNtCs66qKydZuC8N_4core5sliceSINtNtNtB5_3mem12maybe_uninit11MaybeUninithE13get_uncheckedINtNtNtB5_3ops5range9RangeFromjEEB5_", "[core::mem::maybe_uninit::MaybeUninit]::get_unchecked"],
    ["_RNCNCINvMNtNtCs66qKydZuC8N_4core3net6parserNtB7_6Parser12read_decimaltE00Bb_", "core::net::parser::Parser::read_decimal::{closure}::{closure}"],
    ["_RINvMNtCs66qKydZuC8N_4core6optionINtB3_6OptionRDNtNtB5_5error5ErrorEL_E8and_thenBI_NvYBJ_BK_6sourceEB5_", "core::option::Option::and_then"],
  ])("reads %s as a path, without hashes and generic arguments (Rust RFC 2603)", (symbol, name) => {
    expect(rustName(symbol)).toBe(name)
  })

  it("leaves C, C++ and broken names as they are", () => {
    for (const name of ["main", "_ZN4Lab14tickEv", "_Reset", "_RNv", "_RNvB9_3foo", "_RNvC5ab"]) expect.soft(rustName(name)).toBe(name)
  })
})
