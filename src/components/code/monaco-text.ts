import { monaco } from "./monaco"

export function putText(model: monaco.editor.ITextModel, text: string) {
  const old = model.getValue()
  if (old === text) return
  const shorter = Math.min(old.length, text.length)
  let head = 0
  while (head < shorter && old[head] === text[head]) head++
  let tail = 0
  while (tail < shorter - head && old[old.length - 1 - tail] === text[text.length - 1 - tail]) tail++
  const range = monaco.Range.fromPositions(model.getPositionAt(head), model.getPositionAt(old.length - tail))
  model.pushEditOperations([], [{ range, text: text.slice(head, text.length - tail) }], () => null)
  if (model.getValue() !== text) model.setValue(text)
  const at = model.getPositionAt(text.length - tail)
  for (const editor of monaco.editor.getEditors()) {
    if (editor.getModel() !== model) continue
    editor.setPosition(at)
    editor.revealPositionInCenterIfOutsideViewport(at)
  }
}
