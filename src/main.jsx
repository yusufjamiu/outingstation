import React from 'react'
import ReactDOM from 'react-dom/client'
import './index.css'
import './dark.css'
import { applyTheme, watchSystemTheme } from './utils/theme'
import App from './App'
import { HelmetProvider } from 'react-helmet-async'

applyTheme()
watchSystemTheme()

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <HelmetProvider>
      <App />
    </HelmetProvider>
  </React.StrictMode>,
)