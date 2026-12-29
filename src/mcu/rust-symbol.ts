const BASIC: Record<string, string> = { a: "i8", b: "bool", c: "char", d: "f64", e: "str", f: "f32", h: "u8", i: "isize", j: "usize", l: "i32", m: "u32", n: "i128", o: "u128", s: "i16", t: "u16", u: "()", v: "...", x: "i64", y: "u64", z: "!", p: "_" }
const MOST_STEPS = 2_000

class Reader {
  private at = 0
  private steps = 0
  private readonly text: string
  constructor(text: string) {
    this.text = text
  }

  private peek = () => this.text[this.at] ?? ""
  private next = () => this.text[this.at++] ?? ""
  private took = (c: string) => this.peek() === c && !!this.next()

  private base62(): number {
    if (this.took("_")) return 0
    const from = this.at
    while (/[0-9a-zA-Z]/.test(this.peek())) this.at++
    const digits = this.text.slice(from, this.at)
    if (this.next() !== "_") throw new Error("not a base-62 number")
    const value = (c: string) => (c <= "9" ? Number(c) : c >= "a" ? c.charCodeAt(0) - 87 : c.charCodeAt(0) - 29)
    return [...digits].reduce((n, c) => n * 62 + value(c), 0) + 1
  }

  private identifier(): string {
    if (this.took("s")) this.base62()
    this.took("u")
    const from = this.at
    if (!this.took("0")) while (/\d/.test(this.peek())) this.at++
    const length = Number(this.text.slice(from, this.at))
    this.took("_")
    const name = this.text.slice(this.at, (this.at += length))
    if (name.length !== length || this.at === from) throw new Error("not an identifier")
    return name
  }

  private back<T>(read: () => T): T {
    const to = this.base62()
    const here = this.at
    if (to >= here) throw new Error("not a reference back")
    this.at = to
    const found = read()
    this.at = here
    return found
  }

  private list(): string[] {
    const out: string[] = []
    while (!this.took("E")) out.push(this.argument())
    return out
  }

  private argument(): string {
    if (this.took("L")) return `'${this.base62()}`
    return this.took("K") ? this.constant() : this.type()
  }

  private constant(): string {
    if (this.took("p")) return "_"
    if (this.took("B")) return this.back(() => this.constant())
    this.next()
    const from = this.at
    while (this.peek() && this.peek() !== "_") this.at++
    const digits = this.text.slice(from, this.at)
    this.next()
    return digits.startsWith("n") ? `-${parseInt(digits.slice(1) || "0", 16)}` : String(parseInt(digits || "0", 16))
  }

  path(): string {
    if (++this.steps > MOST_STEPS) throw new Error("too long")
    const kind = this.next()
    switch (kind) {
      case "C":
        return this.identifier()
      case "M":
      case "X": {
        if (this.took("s")) this.base62()
        this.path()
        const type = this.type()
        if (kind === "X") this.path()
        return type
      }
      case "Y": {
        const type = this.type()
        this.path()
        return type
      }
      case "N": {
        const space = this.next()
        const parent = this.path()
        const name = this.identifier()
        if (space === "C") return `${parent}::{closure}`
        return name ? `${parent}::${name}` : parent
      }
      case "I": {
        const generic = this.path()
        this.list()
        return generic
      }
      case "B":
        return this.back(() => this.path())
      default:
        throw new Error("not a path")
    }
  }

  private type(): string {
    if (++this.steps > MOST_STEPS) throw new Error("too long")
    const c = this.peek()
    if (BASIC[c]) return BASIC[this.next()]!
    if (/[CMXYNI]/.test(c)) return this.path()
    this.next()
    switch (c) {
      case "B":
        return this.back(() => this.type())
      case "A": {
        const of = this.type()
        return `[${of}; ${this.constant()}]`
      }
      case "S":
        return `[${this.type()}]`
      case "T":
        return `(${this.list().join(", ")})`
      case "R":
      case "Q":
        if (this.took("L")) this.base62()
        return `${c === "R" ? "&" : "&mut "}${this.type()}`
      case "D": {
        if (this.took("G")) this.base62()
        const bounds: string[] = []
        while (!this.took("E")) {
          bounds.push(this.path())
          while (this.took("p")) {
            this.identifier()
            this.type()
          }
        }
        if (this.took("L")) this.base62()
        return `dyn ${bounds.join(" + ")}`
      }
      case "F": {
        if (this.took("G")) this.base62()
        this.took("U")
        if (this.took("K") && !this.took("C")) this.identifier()
        const from = this.list()
        const to = this.type()
        return `fn(${from.join(", ")})${to === "()" ? "" : ` -> ${to}`}`
      }
      case "P":
        return `*const ${this.type()}`
      case "O":
        return `*mut ${this.type()}`
      default:
        throw new Error("not a type")
    }
  }
}

export function rustName(symbol: string): string {
  if (!/^_R[A-Z]/.test(symbol)) return symbol
  try {
    return new Reader(symbol.slice(2)).path()
  } catch {
    return symbol
  }
}
