import { useEffect, useState } from 'react'
import { supabase } from '../supabase'

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const dayText = (d = []) => (d.length === 7 ? 'every day' : d.map((x) => DAYS[x - 1]).join(', '))
const ago = (iso) => {
  if (!iso) return 'never connected'
  const m = Math.round((Date.now() - new Date(iso)) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  return m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`
}

export default function QuickSchedule() {
  const [patients, setPatients] = useState([])
  const [pid, setPid] = useState('')
  const [rows, setRows] = useState([])
  const [device, setDevice] = useState(null)
  const [f, setF] = useState({ medicine: '', time: '08:00', dose: 1 })
  const [days, setDays] = useState([1, 2, 3, 4, 5, 6, 7])
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => {
    supabase.from('patients').select('id,full_name').order('full_name').then(({ data }) => {
      setPatients(data || [])
      if (data && data.length) setPid(data[0].id)
    })
  }, [])

  const load = async () => {
    if (!pid) return
    const [s, d] = await Promise.all([
      supabase.from('schedules')
        .select('id,time_of_day,dose_units,days_of_week,medicines!inner(id,name,patient_id)')
        .eq('medicines.patient_id', pid).order('time_of_day'),
      supabase.from('devices').select('id,device_key,last_seen_at').eq('patient_id', pid).limit(1),
    ])
    setRows(s.data || [])
    setDevice(d.data && d.data[0] ? d.data[0] : null)
  }
  useEffect(() => { setMsg(''); setErr(''); load() }, [pid])

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const toggle = (d) => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort())

  const registerBox = async () => {
    await supabase.from('devices').insert({ patient_id: pid, device_key: crypto.randomUUID().replaceAll('-', '') })
    load()
  }

  // Finds (or creates) the medicine for this patient, then adds the dose time.
  const save = async (e) => {
    e.preventDefault()
    setErr(''); setMsg('')
    const name = f.medicine.trim()
    if (!name || !days.length) return
    const found = await supabase.from('medicines').select('id').eq('patient_id', pid).ilike('name', name).limit(1)
    let medId = found.data && found.data[0] ? found.data[0].id : null
    if (!medId) {
      const used = await supabase.from('medicines').select('compartment').eq('patient_id', pid)
      const taken = (used.data || []).map((u) => u.compartment)
      const free = [1, 2, 3, 4, 5, 6, 7, 8].find((n) => !taken.includes(n))
      if (!free) return setErr('This patient already has 8 medicines.')
      const ins = await supabase.from('medicines')
        .insert({ patient_id: pid, name, compartment: free, unit_weight_g: 1 }).select('id').single()
      if (ins.error) return setErr(ins.error.message)
      medId = ins.data.id
    }
    const s = await supabase.from('schedules')
      .insert({ medicine_id: medId, time_of_day: f.time, dose_units: +f.dose, days_of_week: days })
    if (s.error) return setErr(s.error.message)
    setMsg('Saved. The box will receive it within 1 minute.')
    setF({ ...f, medicine: '' })
    load()
  }

  const remove = async (id) => {
    if (!window.confirm('Remove this medicine time?')) return
    await supabase.from('schedules').delete().eq('id', id)
    load()
  }

  const online = device && device.last_seen_at && Date.now() - new Date(device.last_seen_at) < 10 * 60000

  return (
    <>
      <div className="head"><h2>Set medicine time</h2></div>
      <p className="muted">Choose the patient, type the medicine and the time. The box downloads it by itself within 1 minute. No code is needed.</p>

      {patients.length === 0 && <p className="muted">Add a patient first on the Patients page.</p>}
      {patients.length > 0 && (
        <>
          <div className="inline" style={{ margin: '16px 0' }}>
            <label>Patient
              <select value={pid} onChange={(e) => setPid(e.target.value)}>
                {patients.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
              </select>
            </label>
            {device
              ? <span><span className={`chip ${online ? 'ok' : 'bad'}`}>{online ? 'Box online' : 'Box offline'}</span> <span className="when">seen {ago(device.last_seen_at)}</span></span>
              : <button type="button" className="ghost" onClick={registerBox}>Register this patient's box</button>}
          </div>

          <section className="sec">
            <h3>Add a medicine time</h3>
            <form className="inline" onSubmit={save}>
              <label>Medicine name
                <input list="meds" value={f.medicine} onChange={set('medicine')} placeholder="e.g. Paracetamol" required />
              </label>
              <datalist id="meds">{[...new Set(rows.map((r) => r.medicines.name))].map((n) => <option key={n} value={n} />)}</datalist>
              <label>Time<input type="time" value={f.time} onChange={set('time')} required /></label>
              <label>Tablets<input type="number" min="1" value={f.dose} onChange={set('dose')} required /></label>
              <div className="days">
                {DAYS.map((d, i) => (
                  <label key={d}><input type="checkbox" checked={days.includes(i + 1)} onChange={() => toggle(i + 1)} />{d}</label>
                ))}
              </div>
              <button className="primary">Send to box</button>
            </form>
            {msg && <p style={{ color: 'var(--ok)', fontWeight: 700 }}>{msg}</p>}
            {err && <p className="err">{err}</p>}
          </section>

          <section className="sec">
            <h3>Medicine times for this patient</h3>
            {rows.length === 0 && <p className="muted">No medicine times yet.</p>}
            {rows.length > 0 && (
              <table>
                <thead><tr><th>Time</th><th>Medicine</th><th>Tablets</th><th>Days</th><th></th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td>{r.time_of_day.slice(0, 5)}</td>
                      <td>{r.medicines.name}</td>
                      <td>{r.dose_units}</td>
                      <td>{dayText(r.days_of_week)}</td>
                      <td><button className="ghost" onClick={() => remove(r.id)}>Remove</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {device && (
            <details className="sec">
              <summary>Box setup (done once by the technician)</summary>
              <p>Device key for the box firmware: <span className="key">{device.device_key}</span></p>
            </details>
          )}
        </>
      )}
    </>
  )
}
