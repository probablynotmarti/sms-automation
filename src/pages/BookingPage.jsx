import { useState, useEffect, useCallback } from 'react'

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL
const SLOTS_URL    = `${SUPABASE_URL}/functions/v1/get-available-slots`
const BOOK_URL     = `${SUPABASE_URL}/functions/v1/book-slot`

// ── Date helpers ──────────────────────────────────────────────────────────────
const PHT_OFFSET_MS = 8 * 60 * 60 * 1000

function slotToPHTDateStr(slot_datetime) {
  const pht = new Date(new Date(slot_datetime).getTime() + PHT_OFFSET_MS)
  return [
    pht.getUTCFullYear(),
    String(pht.getUTCMonth() + 1).padStart(2, '0'),
    String(pht.getUTCDate()).padStart(2, '0'),
  ].join('-')
}

function phtDateStrToLabel(dateStr) {
  const [y, mo, d] = dateStr.split('-').map(Number)
  return new Date(Date.UTC(y, mo - 1, d)).toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  })
}

function phtDateStrToShort(dateStr) {
  const [y, mo, d] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, mo - 1, d))
  return {
    weekday: dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
    month:   dt.toLocaleDateString('en-US', { month:   'short', timeZone: 'UTC' }),
    day:     d,
  }
}

// ── Sub-components ────────────────────────────────────────────────────────────
function Header() {
  return (
    <div style={{ background: '#0f172a', color: '#fff', padding: '24px 20px 20px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 4 }}>
        <div style={{
          width: 40, height: 40, borderRadius: 10,
          background: 'linear-gradient(135deg,#3b82f6,#1d4ed8)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: 20, fontWeight: 700, color: '#fff', flexShrink: 0,
        }}>F</div>
        <div>
          <div style={{ fontSize: 17, fontWeight: 700, letterSpacing: '-0.3px' }}>
            Freeway Motor Sales
          </div>
          <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 1 }}>
            Authorized Mitsubishi Dealership
          </div>
        </div>
      </div>
      <div style={{
        marginTop: 16, paddingTop: 16,
        borderTop: '1px solid rgba(255,255,255,0.08)',
        fontSize: 20, fontWeight: 700, letterSpacing: '-0.5px',
      }}>
        Book a Service Appointment
      </div>
      <div style={{ fontSize: 13, color: '#94a3b8', marginTop: 4 }}>
        1,000 km / 1-month Periodic Maintenance Service
      </div>
    </div>
  )
}

function Field({ label, children, hint }) {
  return (
    <div style={{ marginBottom: 20 }}>
      <label style={{ display: 'block', fontSize: 13, fontWeight: 600,
        color: '#374151', marginBottom: 6, letterSpacing: '0.01em' }}>
        {label}
      </label>
      {children}
      {hint && <p style={{ fontSize: 12, color: '#6b7280', marginTop: 5 }}>{hint}</p>}
    </div>
  )
}

const inputStyle = {
  width: '100%', padding: '12px 14px', fontSize: 16,
  border: '1.5px solid #d1d5db', borderRadius: 10,
  outline: 'none', background: '#fff', color: '#111827',
  boxSizing: 'border-box', WebkitAppearance: 'none',
  transition: 'border-color 0.15s',
}

function TextInput({ value, onChange, placeholder, type = 'text', autoComplete }) {
  const [focused, setFocused] = useState(false)
  return (
    <input
      type={type}
      value={value}
      onChange={e => onChange(e.target.value)}
      placeholder={placeholder}
      autoComplete={autoComplete}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={{ ...inputStyle, borderColor: focused ? '#3b82f6' : '#d1d5db',
        boxShadow: focused ? '0 0 0 3px rgba(59,130,246,0.12)' : 'none' }}
    />
  )
}

function DateGrid({ dates, selected, onSelect, loading }) {
  if (loading) {
    return (
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {[...Array(6)].map((_, i) => (
          <div key={i} style={{ width: 72, height: 64, borderRadius: 10,
            background: '#f1f5f9', animation: 'pulse 1.4s ease-in-out infinite',
            animationDelay: `${i * 0.1}s` }} />
        ))}
      </div>
    )
  }

  if (!dates.length) {
    return (
      <div style={{ padding: '16px 0', color: '#6b7280', fontSize: 14 }}>
        No available dates in the next 14 days. Please call us at 📞 0945 155 3021.
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      {dates.map(({ dateStr }) => {
        const { weekday, month, day } = phtDateStrToShort(dateStr)
        const isSelected = selected === dateStr
        return (
          <button
            key={dateStr}
            type="button"
            onClick={() => onSelect(dateStr)}
            style={{
              width: 72, minHeight: 64, borderRadius: 10, border: 'none',
              cursor: 'pointer', display: 'flex', flexDirection: 'column',
              alignItems: 'center', justifyContent: 'center', gap: 2,
              padding: '8px 4px',
              background: isSelected ? '#2563eb' : '#f8fafc',
              color:      isSelected ? '#fff'    : '#374151',
              boxShadow:  isSelected
                ? '0 2px 8px rgba(37,99,235,0.35)'
                : '0 1px 3px rgba(0,0,0,0.07)',
              transition: 'all 0.15s',
              WebkitTapHighlightColor: 'transparent',
            }}
          >
            <span style={{ fontSize: 11, fontWeight: 600,
              color: isSelected ? 'rgba(255,255,255,0.8)' : '#6b7280',
              textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              {weekday}
            </span>
            <span style={{ fontSize: 22, fontWeight: 700, lineHeight: 1 }}>
              {day}
            </span>
            <span style={{ fontSize: 11,
              color: isSelected ? 'rgba(255,255,255,0.8)' : '#6b7280' }}>
              {month}
            </span>
          </button>
        )
      })}
    </div>
  )
}

function TimeSelect({ slots, value, onChange, loading }) {
  if (loading) {
    return (
      <div style={{ ...inputStyle, borderColor: '#e5e7eb',
        color: '#9ca3af', display: 'flex', alignItems: 'center', height: 48 }}>
        Loading times…
      </div>
    )
  }

  return (
    <select
      value={value}
      onChange={e => onChange(e.target.value)}
      disabled={!slots.length}
      style={{
        ...inputStyle, height: 48, cursor: slots.length ? 'pointer' : 'default',
        borderColor: value ? '#3b82f6' : '#d1d5db',
        boxShadow:   value ? '0 0 0 3px rgba(59,130,246,0.12)' : 'none',
        color: value ? '#111827' : '#9ca3af',
        backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%236b7280' stroke-width='2'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E")`,
        backgroundRepeat: 'no-repeat', backgroundPosition: 'right 12px center',
        paddingRight: 36,
      }}
    >
      <option value="">
        {slots.length ? 'Choose a time slot' : 'Pick a date first'}
      </option>
      {slots.map(s => (
        <option key={s.id} value={s.id}>{s.display_time}</option>
      ))}
    </select>
  )
}

function ConfirmationScreen({ name, booking }) {
  return (
    <div style={{ minHeight: '100vh', background: '#f8fafc',
      fontFamily: "'Inter','Helvetica Neue',Arial,sans-serif" }}>
      <Header />
      <div style={{ maxWidth: 480, margin: '0 auto', padding: '32px 20px' }}>
        <div style={{ background: '#fff', borderRadius: 16,
          boxShadow: '0 2px 12px rgba(0,0,0,0.08)', padding: 28, textAlign: 'center' }}>
          <div style={{
            width: 64, height: 64, borderRadius: '50%',
            background: 'linear-gradient(135deg,#22c55e,#16a34a)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 30, margin: '0 auto 20px', boxShadow: '0 4px 16px rgba(34,197,94,0.3)',
          }}>✓</div>
          <h2 style={{ fontSize: 22, fontWeight: 700, color: '#111827',
            margin: '0 0 8px', letterSpacing: '-0.5px' }}>
            You're booked!
          </h2>
          <p style={{ fontSize: 14, color: '#6b7280', margin: '0 0 24px' }}>
            We'll see you at Freeway Motor Sales, {name.split(' ')[0]}.
          </p>
          <div style={{ background: '#f0f9ff', border: '1.5px solid #bae6fd',
            borderRadius: 12, padding: '16px 20px', textAlign: 'left' }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#0369a1',
              textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 10 }}>
              Appointment Details
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Row label="Name"  value={name} />
              <Row label="Date"  value={booking.display_date} />
              <Row label="Time"  value={booking.display_time} />
              <Row label="Type"  value="1K PMS (Periodic Maintenance)" />
            </div>
          </div>
          <p style={{ fontSize: 13, color: '#6b7280', marginTop: 20 }}>
            Questions? Call us at{' '}
            <a href="tel:+639451553021" style={{ color: '#2563eb', fontWeight: 600, textDecoration: 'none' }}>
              0945 155 3021
            </a>
          </p>
        </div>
      </div>
    </div>
  )
}

function Row({ label, value }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
      <span style={{ fontSize: 13, color: '#64748b', flexShrink: 0 }}>{label}</span>
      <span style={{ fontSize: 13, fontWeight: 600, color: '#1e293b', textAlign: 'right' }}>{value}</span>
    </div>
  )
}

// ── Main page ─────────────────────────────────────────────────────────────────
export default function BookingPage() {
  const params   = new URLSearchParams(window.location.search)
  const refPhone = params.get('ref') || ''

  const [name,   setName]   = useState('')
  const [phone,  setPhone]  = useState(refPhone)

  const [availableDates, setAvailableDates]   = useState([])
  const [loadingDates,   setLoadingDates]     = useState(true)
  const [selectedDate,   setSelectedDate]     = useState(null)
  const [timeSlots,      setTimeSlots]        = useState([])
  const [loadingTimes,   setLoadingTimes]     = useState(false)
  const [selectedSlotId, setSelectedSlotId]   = useState('')

  const [submitting,  setSubmitting]  = useState(false)
  const [submitted,   setSubmitted]   = useState(false)
  const [booking,     setBooking]     = useState(null)
  const [error,       setError]       = useState('')

  // Load all available slots on mount → extract unique dates
  useEffect(() => {
    fetch(SLOTS_URL)
      .then(r => r.json())
      .then(data => {
        if (!Array.isArray(data)) return
        const seen  = new Set()
        const dates = []
        data.forEach(slot => {
          const dateStr = slotToPHTDateStr(slot.slot_datetime)
          if (!seen.has(dateStr)) {
            seen.add(dateStr)
            dates.push({ dateStr, label: phtDateStrToLabel(dateStr) })
          }
        })
        setAvailableDates(dates)
      })
      .catch(() => setError('Unable to load available dates. Please try again later.'))
      .finally(() => setLoadingDates(false))
  }, [])

  const loadTimeSlotsForDate = useCallback((dateStr) => {
    setLoadingTimes(true)
    setTimeSlots([])
    setSelectedSlotId('')
    fetch(`${SLOTS_URL}?date=${dateStr}`)
      .then(r => r.json())
      .then(data => { if (Array.isArray(data)) setTimeSlots(data) })
      .catch(() => setError('Unable to load time slots. Please try again.'))
      .finally(() => setLoadingTimes(false))
  }, [])

  const handleDateSelect = (dateStr) => {
    setSelectedDate(dateStr)
    setError('')
    loadTimeSlotsForDate(dateStr)
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!name.trim() || !phone.trim() || !selectedSlotId) return
    setSubmitting(true)
    setError('')

    try {
      const res    = await fetch(BOOK_URL, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ slot_id: selectedSlotId, customer_name: name.trim(), customer_phone: phone.trim() }),
      })
      const result = await res.json()

      if (res.status === 409) {
        setError('That slot was just taken — please pick another time.')
        loadTimeSlotsForDate(selectedDate)
      } else if (!res.ok) {
        setError(result.error || 'Something went wrong. Please try again.')
      } else {
        const slot = timeSlots.find(s => s.id === selectedSlotId)
        setBooking({ display_date: slot.display_date, display_time: slot.display_time })
        setSubmitted(true)
      }
    } catch {
      setError('Network error. Please check your connection and try again.')
    } finally {
      setSubmitting(false)
    }
  }

  const canSubmit = name.trim() && phone.trim() && selectedSlotId && !submitting

  if (submitted && booking) {
    return <ConfirmationScreen name={name} booking={booking} />
  }

  return (
    <div style={{ minHeight: '100vh', background: '#f1f5f9',
      fontFamily: "'Inter','Helvetica Neue',Arial,sans-serif" }}>
      <Header />

      <div style={{ maxWidth: 480, margin: '0 auto', padding: '20px 16px 40px' }}>
        <form onSubmit={handleSubmit}>
          <div style={{ background: '#fff', borderRadius: 16,
            boxShadow: '0 2px 12px rgba(0,0,0,0.07)', padding: '24px 20px' }}>

            <Field label="Full Name">
              <TextInput
                value={name}
                onChange={setName}
                placeholder="Juan dela Cruz"
                autoComplete="name"
              />
            </Field>

            <Field label="Phone Number"
              hint={refPhone ? 'Pre-filled from your missed call — edit if needed.' : undefined}>
              <TextInput
                type="tel"
                value={phone}
                onChange={setPhone}
                placeholder="09XX XXX XXXX"
                autoComplete="tel"
              />
            </Field>

            <Field label="Select a Date">
              <DateGrid
                dates={availableDates}
                selected={selectedDate}
                onSelect={handleDateSelect}
                loading={loadingDates}
              />
            </Field>

            {selectedDate && (
              <Field label="Select a Time">
                <TimeSelect
                  slots={timeSlots}
                  value={selectedSlotId}
                  onChange={setSelectedSlotId}
                  loading={loadingTimes}
                />
              </Field>
            )}

            {error && (
              <div style={{ background: '#fef2f2', border: '1.5px solid #fecaca',
                borderRadius: 10, padding: '12px 14px', marginBottom: 20,
                fontSize: 14, color: '#dc2626', lineHeight: 1.5 }}>
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={!canSubmit}
              style={{
                width: '100%', padding: '15px 20px',
                background: canSubmit ? '#2563eb' : '#e2e8f0',
                color:      canSubmit ? '#fff'    : '#94a3b8',
                border: 'none', borderRadius: 12, fontSize: 16,
                fontWeight: 700, cursor: canSubmit ? 'pointer' : 'not-allowed',
                letterSpacing: '-0.2px',
                boxShadow: canSubmit ? '0 4px 14px rgba(37,99,235,0.35)' : 'none',
                transition: 'all 0.15s', display: 'flex',
                alignItems: 'center', justifyContent: 'center', gap: 8,
                WebkitTapHighlightColor: 'transparent',
              }}
            >
              {submitting ? (
                <>
                  <span style={{
                    width: 18, height: 18, border: '2.5px solid rgba(255,255,255,0.4)',
                    borderTopColor: '#fff', borderRadius: '50%',
                    display: 'inline-block', animation: 'spin 0.7s linear infinite',
                  }} />
                  Booking…
                </>
              ) : 'Book Appointment'}
            </button>
          </div>
        </form>

        <p style={{ textAlign: 'center', fontSize: 12, color: '#94a3b8', marginTop: 20 }}>
          Mon–Sat · 8:00 AM – 5:00 PM · 📞{' '}
          <a href="tel:+639451553021"
            style={{ color: '#64748b', fontWeight: 600, textDecoration: 'none' }}>
            0945 155 3021
          </a>
        </p>
      </div>

      <style>{`
        @keyframes spin  { to { transform: rotate(360deg) } }
        @keyframes pulse { 0%,100% { opacity:1 } 50% { opacity:0.45 } }
        * { box-sizing: border-box }
        input, select, button { font-family: inherit }
        input::placeholder { color: #9ca3af }
      `}</style>
    </div>
  )
}
