import { useEffect, useState } from 'react'
import { supabase } from '../supabase'

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const chip = { taken: 'ok', partial: 'warn', extra: 'warn', missed: 'bad' }
const when = (iso) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
const dayText = (d) => (d.length === 7 ? 'every day' : d.map((x) => DAYS[x - 1]).join(', '))

function MedicineForm({ patientId, used, onDone }) {
  const free = [1, 2, 3, 4, 5, 6, 7, 8].filter((n) => !used.includes(n))
  const [f, setF] = useState({ name: '', strength: '', compartment: free[0] || 1, unit_weight_g: '', low_stock_threshold: 5 })
  const [err, setErr] = useState('')
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })

  const save = async (e) => {
    e.preventDefault()
    const { error } = await supabase.from('medicines').insert({
      ...f, patient_id: patientId, compartment: +f.compartment,
      unit_weight_g: +f.unit_weight_g, low_stock_threshold: +f.low_stock_threshold,
    })
    if (error) return setErr(error.message)
    onDone()
  }
  return (
    <form className="inline" onSubmit={save}>
      <label>Medicine<input value={f.name} onChange={set('name')} required /></label>
      <label>Strength<input value={f.strength} onChange={set('strength')} placeholder="500 mg" /></label>
      <label>Compartment
        <select value={f.compartment} onChange={set('compartment')}>
          {free.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      <label>Weight of one tablet (g)<input type="number" step="0.001" min="0.001" value={f.unit_weight_g} onChange={set('unit_weight_g')} required /></label>
      <label>Alert when units left<input type="number" min="0" value={f.low_stock_threshold} onChange={set('low_stock_threshold')} /></label>
      <button className="primary" disabled={!free.length}>Add medicine</button>
      {err && <p className="err">{err}</p>}
    </form>
  )
}

function ScheduleForm({ medicineId, onDone }) {
  const [time, setTime] = useState('08:00')
  const [dose, setDose] = useState(1)
  const [days, setDays] = useState([1, 2, 3, 4, 5, 6, 7])
  const toggle = (d) => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort())

  const save = async (e) => {
    e.preventDefault()
    if (!days.length) return
    await supabase.from('schedules').insert({ medicine_id: medicineId, time_of_day: time, dose_units: +dose, days_of_week: days })
    onDone()
  }
  return (
    <form className="inline" onSubmit={save}>
      <label>Time<input type="time" value={time} onChange={(e) => setTime(e.target.value)} required /></label>
      <label>Units per dose<input type="number" min="1" value={dose} onChange={(e) => setDose(e.target.value)} required /></label>
      <div className="days">
        {DAYS.map((d, i) => (
          <label key={d}><input type="checkbox" checked={days.includes(i + 1)} onChange={() => toggle(i + 1)} />{d}</label>
        ))}
      </div>
      <button className="ghost">Add time</button>
    </form>
  )
}

export default function PatientDetail({ id, go }) {
  const [p, setP] = useState(null)
  const [meds, setMeds] = useState([])
  const [devices, setDevices] = useState([])
  const [logs, setLogs] = useState([])

  const load = async () => {
    const [a, b, c, d] = await Promise.all([
      supabase.from('patients').select('*').eq('id', id).single(),
      supabase.from('medicines').select('*, schedules(*)').eq('patient_id', id).order('compartment'),
      supabase.from('devices').select('*').eq('patient_id', id),
      supabase.from('intake_logs').select('id,due_at,status,expected_units,measured_units,medicines(name)')
        .eq('patient_id', id).order('due_at', { ascending: false }).limit(30),
    ])
    setP(a.data); setMeds(b.data || []); setDevices(c.data || []); setLogs(d.data || [])
  }
  useEffect(() => { load() }, [id])

  const addDevice = async () => {
    await supabase.from('devices').insert({ patient_id: id, device_key: crypto.randomUUID().replaceAll('-', '') })
    load()
  }
  const remove = async (table, rowId, label) => {
    if (!window.confirm(`Delete ${label}?`)) return
    await supabase.from(table).delete().eq('id', rowId)
    load()
  }

  if (!p) return null
  return (
    <>
      <div className="head">
        <div>
          <button className="link" onClick={() => go('patients')}>Back to patients</button>
          <h2>{p.full_name}</h2>
          <span className="muted">{p.phone || 'No phone'}, time zone {p.timezone}</span>
        </div>
      </div>

      <section className="sec">
        <h3>Box</h3>
        {devices.map((d) => (
          <p key={d.id}>Device key for the box firmware: <span className="key">{d.device_key}</span></p>
        ))}
        {devices.length === 0 && <button className="primary" onClick={addDevice}>Register this patient's box</button>}
      </section>

      <section className="sec">
        <h3>Medicines and schedule</h3>
        {meds.length === 0 && <p className="muted">No medicines yet. Add the first one below.</p>}
        {meds.map((m) => (
          <div key={m.id} className="med">
            <div className="item" style={{ borderBottom: 0, paddingTop: 0 }}>
              <div>
                <strong>Compartment {m.compartment}: {m.name} {m.strength}</strong>
                <div className="muted">
                  {m.current_units == null ? 'Stock not measured yet' : `About ${m.current_units} left`}
                  , alert at {m.low_stock_threshold}
                </div>
              </div>
              <button className="ghost danger" onClick={() => remove('medicines', m.id, m.name)}>Delete</button>
            </div>
            <ul className="plain">
              {[...m.schedules].sort((a, b) => a.time_of_day.localeCompare(b.time_of_day)).map((s) => (
                <li key={s.id} className="item">
                  <span>{s.time_of_day.slice(0, 5)}, {s.dose_units} {s.dose_units === 1 ? 'unit' : 'units'}, {dayText(s.days_of_week)}</span>
                  <button className="ghost" onClick={() => remove('schedules', s.id, 'this time')}>Remove</button>
                </li>
              ))}
            </ul>
            <ScheduleForm medicineId={m.id} onDone={load} />
          </div>
        ))}
        <h3 style={{ marginTop: 20 }}>Add a medicine</h3>
        <MedicineForm key={meds.map((m) => m.compartment).join()} patientId={id} used={meds.map((m) => m.compartment)} onDone={load} />
      </section>

      <section className="sec">
        <h3>Recent doses</h3>
        {logs.length === 0 && <p className="muted">No doses recorded yet.</p>}
        {logs.length > 0 && (
          <table>
            <thead><tr><th>Due</th><th>Medicine</th><th>Result</th><th>Units (expected / measured)</th></tr></thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id}>
                  <td>{when(l.due_at)}</td>
                  <td>{l.medicines?.name}</td>
                  <td><span className={`chip ${chip[l.status]}`}>{l.status}</span></td>
                  <td>{l.expected_units} / {l.measured_units ?? '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  )
}
