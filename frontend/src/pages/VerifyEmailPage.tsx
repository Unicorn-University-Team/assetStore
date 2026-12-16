import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { apiPost } from '../api/client'
import InlineError from '../components/InlineError'
import { usePageTitle } from '../usePageTitle'

// Target of the link in the verification e-mail: /verify-email#token=... A button, not an automatic request,
// so a mail scanner that opens the link does not use the token up.
export default function VerifyEmailPage() {
  const { hash } = useLocation()
  const token = new URLSearchParams(hash.slice(1)).get('token') ?? ''
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle')
  const [error, setError] = useState('')
  usePageTitle('Confirm e-mail')

  async function confirm() {
    setState('busy')
    setError('')
    try {
      await apiPost('/auth/verify-email', { token })
      setState('done')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Something went wrong. Please try again.')
      setState('idle')
    }
  }

  return (
    <main className="verify-page">
      <h1>{state === 'done' ? 'E-mail confirmed' : 'Confirm your e-mail'}</h1>
      {state === 'done' ? (
        <Link className="button button-primary" to="/login">Log in</Link>
      ) : token ? (
        <button type="button" className="button button-primary" onClick={confirm} disabled={state === 'busy'}>
          {state === 'busy' ? 'Please wait…' : 'Confirm e-mail'}
        </button>
      ) : (
        <p>This link is incomplete. Open the whole link from the e-mail.</p>
      )}
      {error && <InlineError message={error} />}
      {error && <p><Link to="/login">Log in to get a new link</Link></p>}
    </main>
  )
}
