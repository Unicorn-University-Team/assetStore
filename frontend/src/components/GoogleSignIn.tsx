import { useEffect, useRef, useState } from 'react'
import { apiGet } from '../api/client'

// Google Identity Services, the part used here: https://developers.google.com/identity/gsi/web/reference/js-reference
type GoogleId = {
  initialize: (options: { client_id: string; callback: (response: { credential: string }) => void }) => void
  renderButton: (parent: HTMLElement, options: Record<string, unknown>) => void
}
declare global {
  interface Window { google?: { accounts: { id: GoogleId } } }
}

const SCRIPT_URL = 'https://accounts.google.com/gsi/client'
let loading: Promise<void> | null = null

function loadScript(): Promise<void> {
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = SCRIPT_URL
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => { loading = null; script.remove(); reject(new Error('Google did not load')) }
    document.head.append(script)
  })
  return loading
}

// Google's own button. Shows nothing when the server has no client id (or Google is blocked).
export default function GoogleSignIn({ onCredential }: { onCredential: (credential: string) => void }) {
  const container = useRef<HTMLDivElement>(null)
  const handler = useRef(onCredential)
  const [clientId, setClientId] = useState('')

  useEffect(() => { handler.current = onCredential })

  useEffect(() => {
    const controller = new AbortController()
    apiGet<{ googleClientId: string }>('/auth/config', controller.signal)
      .then((config) => setClientId(config.googleClientId))
      .catch(() => undefined)
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (!clientId) return
    let cancelled = false
    loadScript()
      .then(() => {
        const google = window.google?.accounts.id
        if (cancelled || !google || !container.current) return
        google.initialize({ client_id: clientId, callback: (response) => handler.current(response.credential) })
        google.renderButton(container.current, { theme: 'outline', size: 'large', text: 'continue_with', width: 300 })
      })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [clientId])

  return clientId ? <div className="google-signin" ref={container} /> : null
}
