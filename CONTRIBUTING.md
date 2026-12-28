# Contributing

Run `pnpm test:rules` before you push. It checks the test rules below in a few seconds. There is no list of exceptions.

## What a test is for

**Test what the user gets, not how the code gets it.** Rename every private field and all tests stay green. Break the behaviour and one turns red.

- Keep a test only if it protects something a user needs and no other test catches the same break.
- A bug fix comes with a test that fails without the fix.
- A board's capability (power, USB, serial, Wi-Fi, Ethernet) is tested exactly once per board, through `tests/lib/board-contract.ts`. A new board without such a test fails.
- Every modelled part is held to the figures of its own datasheet, and its record names that test.

## Where it goes and what it is called

`tests/<area>/<subject>[-<aspect>].test.ts`

| Area | About |
| --- | --- |
| `boards`, `chips`, `parts` | Boards, microcontrollers, components |
| `wires`, `editor`, `projects` | Wiring, the editor, saved files and examples |
| `solver`, `net`, `tools` | Circuit solving, networking, instruments and logs |
| `looks`, `standards` | How parts are drawn and described |
| `field`, `storage`, `app` | What needs a real browser |
| `compilers` | What needs the real compilers |

The subject is a module, a part, a board or a chip. Never name a file after an occasion, such as `fixes` or `review-2`.

```ts
describe("hc-sr04", () => {
  it("keeps echo high for 58 µs per centimetre (HC-SR04 datasheet, p. 2)", () => { … })
})
```

A title says what holds, in up to 100 characters. The document cited at the end does not count. Dates, tickets and who asked for it belong in git.

## Where the expected value comes from

From a datasheet, a standard, a measurement or your own calculation. **Never from the code under test.**

- No snapshots or pictures of our own output.
- In `boards`, `chips` and `parts`, do not expect a constant imported from `src`. Write the printed number and cite the document.
- Recorded data in `tests/data` names its source in `tests/data/sources.json`.
- Comparing two paths through our code is fine when users rely on them agreeing, such as a drag preview and the result.

## What is refused

| Not allowed | Do this instead |
| --- | --- |
| Reaching into private fields | Read voltages, serial output or public status. For the chip on a running board, use `tests/lib/core-on.ts` |
| Replacing our own modules with mocks | Fake only the network, the clock or the browser. A fault no input can cause goes in `tests/lib/faults.ts` |
| A test that asserts nothing, `expect` inside `if`, `continue` in a loop of assertions | Filter the cases first and check how many are left |
| `skipIf`, `runIf`, `.skip`, `.only` | Tag what the test needs: `/** @module-tag needs-stm32 */` |
| Waiting a fixed time, `Math.random()` | Wait for the event, use a seeded generator |
| `toThrow()` with no error named | Name the error |
| Reading `src` as text, outside `tests/standards` | Test the result |
| The same helper in two files | Keep one in `tests/lib` |
| More than 100 cases in a file | Loop inside one test and name the failing case |

Tests do not depend on each other: the nightly run shuffles them. The whole suite has a ceiling, `MOST_TESTS` in `scripts/test-rules.mjs`. If you need more, raise it in the same pull request and say why.

## When tests run

| Tag | Runs |
| --- | --- |
| none | On every pull request |
| `slow` | At night, and on a pull request that edits the test |
| `timed` | At night: it depends on how fast the machine is |

On a pull request, **Do the tests notice?** breaks your changed lines one at a time and warns about breaks that no nearby test caught. It never blocks a merge. To run it yourself: `pnpm test:break --since origin/main`.

## When you change a part

Read its docs page in both languages and correct it. Then run `pnpm docs-read <part>`. CI fails until you do.

## If a rule is wrong

Do not work around it. Leave the test as it is and say in the pull request what the rule breaks and what you would write instead.
