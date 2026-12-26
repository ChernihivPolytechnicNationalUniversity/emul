type LivePreview = { storyStoreValue?: { args: { get: (storyId: string) => Record<string, unknown> } } }

export function liveArgs<Args extends object>(storyId: string, rendered: Args): Args {
  const { __STORYBOOK_PREVIEW__: preview } = globalThis as { __STORYBOOK_PREVIEW__?: LivePreview }
  return (preview?.storyStoreValue?.args.get(storyId) as Args | undefined) ?? rendered
}

export function pendingPatch<Args extends object>(storyId: string, rendered: Args, corrected: Args): Partial<Args> {
  const live = liveArgs(storyId, rendered)
  const keys = Object.keys(corrected) as (keyof Args)[]
  return Object.fromEntries(keys.filter(key => rendered[key] !== corrected[key] && Object.is(live[key], rendered[key]))
    .map(key => [key, corrected[key]])) as Partial<Args>
}
