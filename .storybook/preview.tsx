import a11y from '@storybook/addon-a11y'
import docs from '@storybook/addon-docs'
import themes, { withThemeByClassName } from '@storybook/addon-themes'
import { definePreview } from '@storybook/react-vite'
import '../src/index.css'

export default definePreview({
  addons: [docs(), a11y(), themes()],
  tags: ['autodocs'],
  parameters: { a11y: { test: 'todo' }, layout: 'centered' },
  decorators: [withThemeByClassName({ themes: { light: '', dark: 'dark' }, defaultTheme: 'light' })],
})
