import { expect, fn, screen } from 'storybook/test'
import preview from '../../../.storybook/preview'
import { WhatsNew } from './WhatsNew'
import { FEATURES, type Feature } from './features'

const more: Feature[] = [
  { id: 'logic-analyser', date: '2026-12-12', title: 'Logic analyser decodes UART', text: 'Clip the probes on TX and RX and read the bytes as text, with the baud rate found for you.', action: { label: 'Try it', example: 'nucleo-serial' } },
  { id: 'faster-sim', date: '2026-12-05', title: 'Circuits run twice as fast', text: 'Big boards with many LEDs now keep real time on a laptop.' },
]

const meta = preview.meta({
  title: 'UI/Overlays/WhatsNew',
  component: WhatsNew,
  tags: ['overlay', '!autodocs'],
  args: { features: FEATURES, onClose: fn(), onAction: fn() },
})

export const One = meta.story({
  play: async ({ args, userEvent }) => {
    await userEvent.click(await screen.findByRole('button', { name: 'Got it' }))
    await expect(args.onClose).toHaveBeenCalledOnce()
  },
})

export const Several = meta.story({
  args: { features: [...FEATURES, ...more] },
  play: async ({ userEvent }) => {
    await userEvent.click(await screen.findByRole('button', { name: 'Next' }))
    await expect(await screen.findByText('Logic analyser decodes UART')).toBeTruthy()
    await userEvent.keyboard('{ArrowRight}')
    await expect(await screen.findByRole('button', { name: 'Got it' })).toBeTruthy()
  },
})
