export type Lesson = { id: string; title: string; n: number }

export function lessons(body: string | undefined): Lesson[] {
  return [...(body ?? "").matchAll(/<Example\b([^>]*?)\/?>/g)]
    .map((m) => ({ id: /\bid="([^"]+)"/.exec(m[1])?.[1], title: /\btitle="([^"]+)"/.exec(m[1])?.[1] }))
    .filter((l): l is { id: string; title: string } => !!l.id && !!l.title)
    .map((l, i) => ({ ...l, n: i + 1 }))
}

export const numbered = (l: Lesson) => `${l.n}. ${l.title}`
