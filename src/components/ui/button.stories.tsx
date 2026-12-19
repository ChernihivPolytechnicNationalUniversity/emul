import { Play } from 'lucide-react'
import { expect, fn } from 'storybook/test'
import preview from '../../../.storybook/preview'
import { Button } from './button'

const meta = preview.meta({
  title: 'UI/Button',
  component: Button,
  args: { children: 'Run', onClick: fn() },
  argTypes: {
    variant: { control: 'select', options: ['default', 'outline', 'secondary', 'ghost', 'destructive', 'link'] },
    size: { control: 'select', options: ['default', 'xs', 'sm', 'lg', 'icon', 'icon-xs', 'icon-sm', 'icon-lg'] },
    disabled: { control: 'boolean' },
  },
})

export const Default = meta.story({
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Run' }))
    await expect(args.onClick).toHaveBeenCalledOnce()
  },
})

export const Outline = meta.story({ args: { variant: 'outline' } })

export const Destructive = meta.story({
  args: { variant: 'destructive', children: 'Delete' },
  parameters: { a11y: { test: 'todo' } },
})

export const Icon = meta.story({ args: { size: 'icon', 'aria-label': 'Run', children: <Play /> } })

export const Disabled = meta.story({ args: { disabled: true } })
