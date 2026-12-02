import { useState } from 'react'
import { supabase } from '../supabase'

export default function Login() {
  const [mode, setMode] = useState('in')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [msg, setMsg] = useState('')

  const submit = async (e) => {
    e.preventDefault()
    setMsg('')
    const { error } = mode === 'in'
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({ email, password, options: { data: { full_name: name } } })
    if (error) setMsg(error.message)
    else if (mode === 'up') setMsg('Account created. Confirm your email if asked, then sign in.')
  }

  return (
    <div className="login">
      <h2>{mode === 'in' ? 'Sign in to SM BOX' : 'Create your provider account'}</h2>
      <form onSubmit={submit}>
        {mode === 'up' && <label>Full name<input value={name} onChange={(e) => setName(e.target.value)} required /></label>}
        <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <label>Password<input type="password" minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        <button className="primary">{mode === 'in' ? 'Sign in' : 'Create account'}</button>
      </form>
      {msg && <p className="err">{msg}</p>}
      <button className="link" onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setMsg('') }}>
        {mode === 'in' ? 'New provider? Create an account' : 'Already have an account? Sign in'}
      </button>
    </div>
  )
}
