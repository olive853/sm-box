import { useEffect, useState } from 'react'
import { supabase } from '../supabase'

const ago = (iso) => {
  const m = Math.round((Date.now() - new Date(iso)) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  if (m < 1440) return `${Math.round(m / 60)} h ago`
  return `${Math.round(m / 1440)} d ago`
}

export default function Overview() {
  const [notes, setNotes] = useState([])
  const [devices, setDevices] = useState([])
  const [week, setWeek] = useState({ taken: 0, partial: 0, missed: 0 })
  const [phone, setPhone] = useState('')
  const [saved, setSaved] = useState(false)

  const load = async () => {
    const since = new Date(Date.now() - 7 * 864e5).toISOString()
    const [n, d, l] = await Promise.all([
      supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(40),
      supabase.from('devices').select('id,name,last_seen_at,patients(full_name)'),
      supabase.from('intake_logs').select('status').gte('due_at', since),
    ])
    setNotes(n.data || [])
    setDevices(d.data || [])
    const t = { taken: 0, partial: 0, missed: 0 }
    ;(l.data || []).forEach((r) => {
      if (r.status === 'taken') t.taken++
      else if (r.status === 'missed') t.missed++
      else t.partial++
    })
    setWeek(t)
  }

  useEffect(() => {
    load()
    supabase.from('providers').select('phone').single().then(({ data }) => setPhone(data?.phone || ''))
    const ch = supabase
      .channel('notes')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications' }, load)
      .subscribe()
    return () => supabase.removeChannel(ch)
  }, [])

  const markRead = async () => { await supabase.from('notifications').update({ read: true }).eq('read', false); load() }
  const savePhone = async (e) => {
    e.preventDefault()
    const { data } = await supabase.auth.getUser()
    await supabase.from('providers').update({ phone }).eq('id', data.user.id)
    setSaved(true)
    setTimeout(() => setSaved(false), 2500)
  }
  const unread = notes.filter((n) => !n.read).length

  return (
    <>
      <div className="head"><h2>Overview</h2></div>
      <div className="stats">
        <div><b>{week.taken}</b><span className="muted">doses taken in the last 7 days</span></div>
        <div><b>{week.partial}</b><span className="muted">partial or extra</span></div>
        <div><b>{week.missed}</b><span className="muted">missed</span></div>
      </div>

      <section className="sec">
        <div className="head">
          <h3>Alerts and updates</h3>
          {unread > 0 && <button className="ghost" onClick={markRead}>Mark {unread} as read</button>}
        </div>
        {notes.length === 0 && <p className="muted">Nothing yet. Alerts appear here when a box reports a dose.</p>}
        <ul className="plain">
          {notes.map((n) => (
            <li key={n.id} className={`item ${n.level} ${n.read ? '' : 'unread'}`}>
              <span className="msg">{n.message}</span>
              <span className="when">{ago(n.created_at)}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="sec">
        <h3>Boxes</h3>
        {devices.length === 0 && <p className="muted">No boxes registered. Open a patient and register their box.</p>}
        <ul className="plain">
          {devices.map((d) => {
            const online = d.last_seen_at && Date.now() - new Date(d.last_seen_at) < 15 * 60000
            return (
              <li key={d.id} className="item">
                <span>{d.patients?.full_name}</span>
                <span><span className={`chip ${online ? 'ok' : 'bad'}`}>{online ? 'Online' : 'Offline'}</span>{' '}
                  <span className="when">{d.last_seen_at ? `seen ${ago(d.last_seen_at)}` : 'never connected'}</span></span>
              </li>
            )
          })}
        </ul>
      </section>

      <section className="sec">
        <h3>Where should we send text alerts?</h3>
        <form className="inline" onSubmit={savePhone}>
          <label>Your phone number<input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+country code and number" /></label>
          <button className="primary">Save number</button>
          {saved && <span className="muted">Saved</span>}
        </form>
      </section>
    </>
  )
}
