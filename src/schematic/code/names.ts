type Naming = { readonly within?: Name; readonly given?: string; readonly prefix: string; readonly what: string; readonly hint?: string }

export class Name {
  readonly naming: Naming
  readonly givenInside: Name[] = []
  settled?: string

  constructor(naming: Naming) {
    this.naming = naming
  }

  get label(): string {
    return this.settled ?? `the ${this.naming.what}`
  }

  get text(): string {
    if (this.settled !== undefined) return this.settled
    const { within, given, what, hint } = this.naming
    if (given !== undefined && within) return within.text
    throw new Error(`the ${what} gets its name when the circuit is finished${hint ? `: ${hint}` : ""}`)
  }
}

const inside = (scope: Name | undefined, name: string) => (scope ? `${scope.settled}.${name}` : name)

const givenUnder = (name: Name, text: string): string[] => [text, ...name.givenInside.flatMap((child) => givenUnder(child, `${text}.${child.naming.given}`))]

export class Names {
  private readonly automatic: Name[] = []
  private readonly taken = new Set<string>()

  name(naming: Naming): Name {
    const { within, given } = naming
    const name = new Name(naming)
    if (given === undefined) this.automatic.push(name)
    else if (within && within.settled === undefined) within.givenInside.push(name)
    else this.settle(name, inside(within, given))
    return name
  }

  finish() {
    const counts = new Map<string, number>()
    for (const name of this.automatic) {
      const stem = inside(name.naming.within, name.naming.prefix)
      let next = counts.get(stem) ?? 0
      do next++
      while (givenUnder(name, `${stem}${next}`).some((text) => this.taken.has(text)))
      counts.set(stem, next)
      this.settle(name, `${stem}${next}`)
    }
  }

  private settle(name: Name, text: string) {
    name.settled = text
    this.taken.add(text)
    for (const child of name.givenInside) this.settle(child, `${text}.${child.naming.given}`)
  }
}
