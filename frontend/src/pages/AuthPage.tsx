import { useCallback, useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { ApiError, apiPost } from '../api/client'
import { useAuth } from '../auth/auth-context'
import ConfirmDialog from '../components/ConfirmDialog'
import FormField from '../components/FormField'
import GoogleSignIn from '../components/GoogleSignIn'
import InlineError from '../components/InlineError'
import { usePageTitle } from '../usePageTitle'

type AuthMode = 'login' | 'register'

export default function AuthPage({ mode }: { mode: AuthMode }) {
  const navigate = useNavigate()
  const location = useLocation()
  const { user, status, refreshUser } = useAuth()
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [discardPath, setDiscardPath] = useState<string | null>(null)
  // The address that still has to be confirmed: after registration, or when login is refused for that reason.
  const [unverified, setUnverified] = useState('')
  const [resent, setResent] = useState(false)
  const isRegister = mode === 'register'
  usePageTitle(isRegister ? 'Create account' : 'Log in')

  function leave(path: string) {
    if (username || email || password) setDiscardPath(path)
    else navigate(path, { state: location.state })
  }

  const cancelLeave = useCallback(() => setDiscardPath(null), [])
  function discardAndLeave() {
    if (discardPath) navigate(discardPath, { state: location.state })
    setDiscardPath(null)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setUnverified('')
    setResent(false)
    const cleanEmail = email.trim()
    if (isRegister && !username.trim()) { setError('Enter a username.'); return }
    if (isRegister && username.trim().length > 50) { setError('Username must be 50 characters or fewer.'); return }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) { setError('Enter a valid e-mail address.'); return }
    if (isRegister && password.length < 8) { setError('Password must be at least 8 characters.'); return }
    if (!isRegister && !password) { setError('Enter your password.'); return }

    setBusy(true)
    try {
      if (isRegister) {
        const created = await apiPost<{ verificationRequired: boolean }>('/auth/register', { username: username.trim(), email: cleanEmail, password })
        if (created.verificationRequired) {
          setUnverified(cleanEmail)
          setPassword('')
          return
        }
        await apiPost('/auth/login', { email: cleanEmail, password })
      } else {
        await apiPost('/auth/login', { email: cleanEmail, password })
      }
      await refreshUser()
      navigate(pathAfterAuth(location.state))
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'emailNotVerified') setUnverified(cleanEmail)
      setError(cause instanceof Error ? cause.message : 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  async function resend() {
    setError('')
    try {
      await apiPost('/auth/resend-verification', { email: unverified })
      setResent(true)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Something went wrong. Please try again.')
    }
  }

  async function signInWithGoogle(credential: string) {
    setError('')
    setBusy(true)
    try {
      await apiPost('/auth/google', { credential })
      await refreshUser()
      navigate(pathAfterAuth(location.state))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  // Already logged in: nothing to do here. Not while this form is logging in, it navigates on its own.
  if (status === 'ready' && user && !busy) return <Navigate to={pathAfterAuth(location.state)} replace />

  return (
    <main className="auth-page">
      <div className="auth-top"><Link className="brand dark-brand" to="/" onClick={(event) => { event.preventDefault(); leave('/') }}><span className="brand-mark" aria-hidden="true"><i /><i /><i /></span><span>assetStore</span></Link><button className="back-link" type="button" onClick={() => leave('/')}>← Back to the catalogue</button></div>
      <div className="auth-layout">
        <section className="auth-pitch"><p className="eyebrow">A home for game makers</p><h1>Share your<br />assets with<br /><span>the world.</span></h1><p>Downloading needs no account. With one you can publish your own models, maps and sounds, rate and review what you used, and keep collections for each game.</p><div className="auth-pitch-art" aria-hidden="true"><span>✳</span><i /><i /><i /></div></section>
        <section className="auth-form-wrap">
          <div className="auth-switch"><span>Welcome to assetStore</span><div><button type="button" className={!isRegister ? 'active' : ''} onClick={() => leave('/login')}>Log in</button><button type="button" className={isRegister ? 'active' : ''} onClick={() => leave('/register')}>Create account</button></div></div>
          <p className="eyebrow">{isRegister ? 'Join the community' : 'Good to see you again'}</p><h2>{isRegister ? 'Create your account' : 'Welcome back'}</h2><p className="auth-subtitle">{isRegister ? 'New accounts get the user role.' : 'Log in to share and review game assets.'}</p>
          <form className="auth-form" onSubmit={submit} noValidate>
            {isRegister && <FormField id="username" label="Username" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="Your username" maxLength={50} required />}
            <FormField id="email" label="E-mail" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" maxLength={254} required />
            <FormField id="password" label="Password" type="password" autoComplete={isRegister ? 'new-password' : 'current-password'} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={isRegister ? 'At least 8 characters' : 'Your password'} minLength={isRegister ? 8 : 1} required />
            {error && <InlineError message={error} />}
            {unverified && (
              <div className="auth-notice" role="status">
                <p>{resent ? 'If the account needs it, a new link is on its way to' : 'Open the link we e-mailed to'} <strong>{unverified}</strong>. Check the spam folder too.</p>
                <button type="button" onClick={resend}>Send the link again</button>
              </div>
            )}
            <button type="submit" className="button button-primary auth-submit" disabled={busy}>{busy ? 'Please wait…' : isRegister ? 'Create account' : 'Log in'} <span>↗</span></button>
          </form>
          <GoogleSignIn onCredential={signInWithGoogle} />
          <p className="auth-switch-note">{isRegister ? 'Already have an account?' : 'New here?'} <button type="button" onClick={() => leave(isRegister ? '/login' : '/register')}>{isRegister ? 'Log in' : 'Create an account'}</button></p>
        </section>
      </div>
      {discardPath && <ConfirmDialog title="Discard your changes?" message="The information you entered will be cleared if you leave this page." confirmLabel="Discard changes" cancelLabel="Keep editing" onCancel={cancelLeave} onConfirm={discardAndLeave} />}
    </main>
  )
}

// Publish sends a signed-out visitor through login; afterwards they should land on the page they asked for.
function pathAfterAuth(state: unknown): string {
  if (!state || typeof state !== 'object' || !('from' in state)) return '/'
  const from = state.from
  if (typeof from !== 'string' || !from.startsWith('/') || from.startsWith('//')) return '/'
  if (from === '/login' || from === '/register') return '/'
  return from
}
