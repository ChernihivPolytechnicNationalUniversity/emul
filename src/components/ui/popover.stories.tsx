import { expect, screen } from 'storybook/test'
import preview from '../../../.storybook/preview'
import { Button } from './button'
import { Popover, PopoverContent, PopoverTrigger } from './popover'

function OpenablePopover() {
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="outline">Pin details</Button>} />
      <PopoverContent aria-label="Pin details">PA5, push-pull output</PopoverContent>
    </Popover>
  )
}

const meta = preview.meta({
  title: 'UI/Overlays/Popover',
  component: OpenablePopover,
  parameters: { controls: { disable: true } },
})

export const Playground = meta.story({})

export const Open = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Pin details' }))
    await expect(await screen.findByRole('dialog', { name: 'Pin details' })).toHaveTextContent('PA5, push-pull output')
  },
})
