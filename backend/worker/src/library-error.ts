export class LibraryError extends Error {
  readonly log: string
  constructor(message: string, log = "") {
    super(message)
    this.log = log
  }
}
