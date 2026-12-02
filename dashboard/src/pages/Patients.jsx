import { useEffect, useState } from 'react'
import { supabase } from '../supabase'

export default function Patients({ go, session }) {
  const [list, setList] = useState([])
  const [f, setF] = useState({ full_name: '', phone: '', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })
  const [err, setErr] = useState('')

  const load = async () => {
    const { data } = await supabase.from('patients').select('id,full_name,phone,medicines(count)').order('full_name')
    setList(data || [])
  }
  useEffect(() => { load() }, [])

  const add = async (e) => {
    e.preventDefault()
    const { error } = await supabase.from('patients').insert({ ...f, provider_id: session.user.id })
    if (error) return setErr(error.message)
    setErr('')
    setF({ ...f, full_name: '', phone: '' })
    load()
  }
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })

  return (
    <>
      <div className="head"><h2>Patients</h2></div>
      {list.length === 0 && <p className="muted">No patients yet. Add the first one below.</p>}
      <ul className="plain">
        {list.map((p) => (
          <li key={p.id} className="item">
            <button className="link" onClick={() => go('patient', p.id)}>{p.full_name}</button>
            <span className="muted">{p.medicines?.[0]?.count ?? 0} medicines</span>
          </li>
        ))}
      </ul>
      <section className="sec">
        <h3>Add a patient</h3>
        <form className="inline" onSubmit={add}>
          <label>Full name<input value={f.full_name} onChange={set('full_name')} required /></label>
          <label>Phone<input value={f.phone} onChange={set('phone')} /></label>
          <label>Time zone<input value={f.timezone} onChange={set('timezone')} required /></label>
          <button className="primary">Add patient</button>
        </form>
        {err && <p className="err">{err}</p>}
      </section>
    </>
  )
}
