import { Play } from 'lucide-react'
import { expect, fn } from 'storybook/test'
import preview from '../../../.storybook/preview'
import { Button } from './button'

const meta = preview.meta({
  title: 'UI/Actions/Button',
  component: Button,
  parameters: { controls: { include: ['Label', 'Variant', 'Size', 'Disabled'] } },
  args: { children: 'Run', size: 'default', variant: 'default', disabled: false, onClick: fn() },
  argTypes: {
    children: { name: 'Label', control: 'text', description: 'Use a short action verb.' },
    variant: { name: 'Variant', description: 'Choose emphasis based on the action.', control: 'select', options: ['default', 'outline', 'secondary', 'ghost', 'destructive', 'link'] },
    size: { name: 'Size', description: 'Adjust the space around the label.', control: 'select', options: ['default', 'xs', 'sm', 'lg'] },
    disabled: { name: 'Disabled', description: 'Prevent activation by pointer or keyboard.', control: 'boolean' },
  },
})

export const Playground = meta.story({
  play: async ({ globals, args, canvas, userEvent }) => {
    if (!globals.exercise) return
    await userEvent.click(canvas.getByRole('button', { name: 'Run' }))
    await expect(args.onClick).toHaveBeenCalledOnce()
  },
})

export const Outline = meta.story({ args: { variant: 'outline' } })

export const Destructive = meta.story({
  args: { variant: 'destructive', children: 'Delete' },
})

export const Icon = meta.story({ name: 'Icon only', args: { size: 'icon', 'aria-label': 'Run', children: <Play /> } })

export const Disabled = meta.story({ args: { disabled: true } })
