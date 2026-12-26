import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { closeMenusAfterCommands, holdBrowserNavigationKeys } from './lib/keys'
import { dismissBootSplash } from './lib/boot-splash'
import { startAnalytics } from './lib/analytics'
import { startTelemetry } from './lib/telemetry'
import { stage } from './lib/telemetry/report'
import { watchFiles, watchVisit } from './lib/telemetry/visit'

stage('script')
watchFiles()
watchVisit()
void startTelemetry()
startAnalytics()
holdBrowserNavigationKeys()
closeMenusAfterCommands()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

dismissBootSplash()
