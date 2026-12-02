import { useEffect, useState } from 'react'
import { supabase } from '../supabase'

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const dayText = (d = []) => (d.length === 7 ? 'every day' : d.map((x) => DAYS[x - 1]).join(', '))
const when = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '-')
const chipClass = { taken: 'ok', partial: 'warn', extra: 'warn', missed: 'bad' }
const status = (r) => <span className={`chip ${chipClass[r.status] || ''}`}>{r.status}</span>

// Each table: what to load, and the columns to show.
const TABLES = {
  patients: {
    label: 'Patients', order: 'created_at',
    select: 'full_name,phone,timezone,created_at',
    cols: [['Name', (r) => r.full_name], ['Phone', (r) => r.phone || '-'], ['Time zone', (r) => r.timezone], ['Added', (r) => when(r.created_at)]],
  },
  medicines: {
    label: 'Medicines', order: 'created_at',
    select: 'name,strength,compartment,unit_weight_g,current_units,low_stock_threshold,patients(full_name)',
    cols: [['Patient', (r) => r.patients?.full_name], ['Medicine', (r) => r.name], ['Strength', (r) => r.strength || '-'],
      ['Compartment', (r) => r.compartment], ['One tablet (g)', (r) => r.unit_weight_g], ['Units left', (r) => r.current_units ?? '-'], ['Alert at', (r) => r.low_stock_threshold]],
  },
  schedules: {
    label: 'Dose times', order: 'created_at',
    select: 'time_of_day,dose_units,days_of_week,active,medicines(name,patients(full_name))',
    cols: [['Patient', (r) => r.medicines?.patients?.full_name], ['Medicine', (r) => r.medicines?.name], ['Time', (r) => r.time_of_day?.slice(0, 5)],
      ['Units', (r) => r.dose_units], ['Days', (r) => dayText(r.days_of_week)], ['Active', (r) => (r.active ? 'yes' : 'no')]],
  },
  devices: {
    label: 'Boxes', order: 'created_at',
    select: 'name,device_key,last_seen_at,rssi,patients(full_name)',
    cols: [['Patient', (r) => r.patients?.full_name], ['Box', (r) => r.name], ['Device key', (r, o) => (o.showKeys ? r.device_key : `${r.device_key.slice(0, 6)}...`)],
      ['Last seen', (r) => when(r.last_seen_at)], ['WiFi signal', (r) => r.rssi ?? '-']],
  },
  intake_logs: {
    label: 'Dose history', order: 'due_at',
    select: 'due_at,status,expected_units,measured_units,weight_before_g,weight_after_g,medicines(name),patients(full_name)',
    cols: [['Due', (r) => when(r.due_at)], ['Patient', (r) => r.patients?.full_name], ['Medicine', (r) => r.medicines?.name], ['Result', status],
      ['Expected', (r) => r.expected_units], ['Measured', (r) => r.measured_units ?? '-'], ['Before (g)', (r) => r.weight_before_g ?? '-'], ['After (g)', (r) => r.weight_after_g ?? '-']],
  },
  notifications: {
    label: 'Notifications', order: 'created_at',
    select: 'created_at,level,message,read',
    cols: [['Time', (r) => when(r.created_at)], ['Level', (r) => r.level], ['Message', (r) => r.message], ['Read', (r) => (r.read ? 'yes' : 'no')]],
  },
}

export default function Database() {
  const [tab, setTab] = useState('patients')
  const [rows, setRows] = useState([])
  const [counts, setCounts] = useState({})
  const [q, setQ] = useState('')
  const [showKeys, setShowKeys] = useState(false)
  const [err, setErr] = useState('')
  const t = TABLES[tab]

  const loadCounts = async () => {
    const entries = await Promise.all(Object.keys(TABLES).map(async (k) => {
      const { count } = await supabase.from(k).select('*', { count: 'exact', head: true })
      return [k, count ?? 0]
    }))
    setCounts(Object.fromEntries(entries))
  }
  const loadRows = async () => {
    setErr('')
    const { data, error } = await supabase.from(tab).select(t.select).order(t.order, { ascending: false }).limit(200)
    if (error) setErr(error.message)
    setRows(data || [])
  }
  const refresh = () => { loadCounts(); loadRows() }

  useEffect(() => { loadCounts() }, [])
  useEffect(() => { setQ(''); loadRows() }, [tab])

  const text = (r) => t.cols.map(([, f]) => String(f(r, { showKeys }) ?? '')).join(' ').toLowerCase()
  const shown = q ? rows.filter((r) => text(r).includes(q.toLowerCase())) : rows

  return (
    <>
      <div className="head">
        <h2>Database</h2>
        <button className="ghost" onClick={refresh}>Refresh</button>
      </div>
      <p className="muted">Everything stored for your patients. Read only.</p>

      <div className="tabs">
        {Object.entries(TABLES).map(([k, v]) => (
          <button key={k} className={`tab ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>
            {v.label} <span className="count">{counts[k] ?? '...'}</span>
          </button>
        ))}
      </div>

      <div className="inline" style={{ margin: '16px 0' }}>
        <label>Search<input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${t.label.toLowerCase()}`} /></label>
        {tab === 'devices' && (
          <label style={{ flexDirection: 'row', alignItems: 'center', gap: 6, color: 'var(--ink)' }}>
            <input type="checkbox" checked={showKeys} onChange={(e) => setShowKeys(e.target.checked)} /> Show device keys
          </label>
        )}
      </div>
      {err && <p className="err">{err}</p>}

      {shown.length === 0 && !err && <p className="muted">{q ? 'No rows match your search.' : 'Nothing here yet.'}</p>}
      {shown.length > 0 && (
        <div className="scroll">
          <table>
            <thead><tr>{t.cols.map(([h]) => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>
              {shown.map((r, i) => (
                <tr key={i}>{t.cols.map(([h, f]) => <td key={h}>{f(r, { showKeys })}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted" style={{ marginTop: 10 }}>
        Showing {shown.length} of {counts[tab] ?? shown.length}{rows.length >= 200 ? ' (the newest 200 are loaded)' : ''}
      </p>
    </>
  )
}
