import React from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'

const rootElement = document.getElementById('root')

if (!rootElement) throw new Error('The application root element (#root) is missing.')

const root = createRoot(rootElement)

async function mountApplication() {
  if (import.meta.env.DEV && import.meta.env.VITE_MEDIA_PREVIEW === 'true') {
    // This separate dev-only preview imports only fictional local fixtures and does not load Auth/Supabase.
    const { MediaLibrary } = await import('./pages/MediaLibrary')
    root.render(<React.StrictMode><><div className="media-preview-banner" role="status">LOCAL PREVIEW · SYNTHETIC MEDIA ONLY · AUTH AND SUPABASE NOT INITIALIZED</div><MediaLibrary /></></React.StrictMode>)
    return
  }
  const { default: App } = await import('./App')
  root.render(<React.StrictMode><App /></React.StrictMode>)
}

void mountApplication()
