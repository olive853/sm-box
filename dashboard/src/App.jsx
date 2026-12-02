import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import Login from './pages/Login'
import Overview from './pages/Overview'
import Patients from './pages/Patients'
import PatientDetail from './pages/PatientDetail'
import Database from './pages/Database'
import QuickSchedule from './pages/QuickSchedule'

export default function App() {
  const [session, setSession] = useState(undefined)
  const [page, setPage] = useState({ name: 'overview' })

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])

  if (session === undefined) return null
  if (!session) return <Login />

  const go = (name, id) => setPage({ name, id })
  return (
    <div className="shell">
      <nav className="rail">
        <h1 className="brand">SM BOX</h1>
        <button className={page.name === 'overview' ? 'on' : ''} onClick={() => go('overview')}>Overview</button>
        <button className={page.name === 'schedule' ? 'on' : ''} onClick={() => go('schedule')}>Set medicine time</button>
        <button className={page.name === 'patients' || page.name === 'patient' ? 'on' : ''} onClick={() => go('patients')}>Patients</button>
        <button className={page.name === 'database' ? 'on' : ''} onClick={() => go('database')}>Database</button>
        <button className="out" onClick={() => supabase.auth.signOut()}>Sign out</button>
      </nav>
      <main>
        {page.name === 'overview' && <Overview />}
        {page.name === 'patients' && <Patients go={go} session={session} />}
        {page.name === 'patient' && <PatientDetail id={page.id} go={go} />}
        {page.name === 'database' && <Database />}
        {page.name === 'schedule' && <QuickSchedule />}
      </main>
    </div>
  )
}
