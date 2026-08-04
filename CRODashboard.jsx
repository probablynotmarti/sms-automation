import React, { useState, useMemo, useCallback, useRef, useEffect } from "react";
import * as XLSX from "xlsx";
import {
  LayoutDashboard, MessageSquare, Phone, X, Car, User, Users,
  Clock, Bell, Settings, CheckCircle, PhoneCall, PhoneMissed,
  Voicemail, Check, CheckCheck, History, ChevronUp, ChevronDown,
  ArrowUpDown, ArrowRight, AlertTriangle, CalendarDays,
  Upload, FileSpreadsheet, AlertCircle, PhoneOutgoing, BookMarked,
  LogOut, Loader2,
} from "lucide-react";
import { supabase } from "./src/lib/supabase";
import { useAuth } from "./src/contexts/AuthContext";

// ─── Constants ────────────────────────────────────────────────────────────────

// Headers are normalised (whitespace collapsed) before lookup so multi-line
// Excel headers like "Return Date\n (1K PMS)" match safely.
const HEADER_MAP = {
  "Dealer":                           "dealer",
  "Released Date":                    "releasedDate",
  "VIN":                              "vin",
  "CS No.":                           "csNo",
  "PLATE":                            "plate",
  "Model":                            "model",
  "Customer Name":                    "name",
  "Contact Info":                     "phone",
  "Return Date (1K PMS)":             "lastPMS",
  "1st Call Attempt (MM/DD/YYYY)":    "call1",
  "2nd Call Attempt (MM/DD/YYYY)":    "call2",
  "3rd Call Attempt (MM/DD/YYYY)":    "call3",
  "Contacted?":                       "contacted",
  "Uncontacted Remarks":              "uncontactedRemarks",
  "Booked?":                          "booked",
};

const UNCONTACTED_REMARKS = [
  "Ringing but unattended",
  "Number not in service",
  "Incorrect number",
  "Busy",
  "Voicemail",
  "Call back later",
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

const daysSince = (d) =>
  d ? Math.floor((Date.now() - new Date(d)) / 86_400_000) : Infinity;

const fmtDate = (d) =>
  d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—";

const fmtTime = () =>
  new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

const todayISO = () => new Date().toISOString().split("T")[0];

/** Excel serial → ISO date string. Handles the 1900 leap-year bug offset. */
const excelToISO = (serial) => {
  if (!serial && serial !== 0) return null;
  const n = Number(serial);
  if (isNaN(n) || n < 1) return null;
  return new Date(Math.round((n - 25569) * 86_400_000)).toISOString().split("T")[0];
};

/** Normalise a raw header string: collapse all whitespace runs to a single space. */
const normalizeHeader = (h) => String(h ?? "").replace(/[\s\n\r]+/g, " ").trim();

// Case-insensitive view of HEADER_MAP — DMS exports vary on capitalisation
// ("Customer name", "VIN" vs "Vin"), and an exact-case miss silently drops the column.
const HEADER_LOOKUP = Object.fromEntries(
  Object.entries(HEADER_MAP).map(([k, v]) => [normalizeHeader(k).toLowerCase(), v])
);

/** How many mapped columns a given row would yield — used to locate the header row. */
const headerScore = (row) =>
  (row ?? []).filter((c) => HEADER_LOOKUP[normalizeHeader(c).toLowerCase()]).length;

/** Sanitise a Philippine mobile number to +63 XXX XXX XXXX. */
const sanitizePhone = (raw) => {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("63"))
    return `+63 ${digits.slice(2, 5)} ${digits.slice(5, 8)} ${digits.slice(8)}`;
  if (digits.length === 11 && digits.startsWith("0"))
    return `+63 ${digits.slice(1, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
  if (digits.length === 10 && digits.startsWith("9"))
    return `+63 ${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
  return digits || "—";
};

/** Map one raw array row to a clean customer object. */
const sanitizeRow = (row, headers, idx = 0) => {
  const raw = {};
  headers.forEach((h, i) => {
    const key = HEADER_LOOKUP[normalizeHeader(h).toLowerCase()];
    if (key) raw[key] = row[i];
  });

  const toDate = (v) => {
    if (v === "" || v == null) return null;
    if (typeof v === "number") return excelToISO(v);
    const s = String(v).trim();
    if (!s) return null;
    // Strip trailing notes in parens/brackets, e.g. "5/12/26(pms done)" → "5/12/26"
    const cleaned = s.replace(/[\(\[].*/g, "").trim();
    // Try M/D/YY or M/D/YYYY at the start
    const m = cleaned.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
    if (m) {
      let [, mo, day, yr] = m;
      if (yr.length === 2) yr = parseInt(yr) < 50 ? `20${yr}` : `19${yr}`;
      const y = parseInt(yr);
      if (y >= 1900 && y <= 2100) {
        return `${yr}-${mo.padStart(2, "0")}-${day.padStart(2, "0")}`;
      }
    }
    // Try ISO or any parseable string (but guard against "SMS", plain text)
    if (/^\d{4}-\d{2}-\d{2}/.test(cleaned)) return cleaned.slice(0, 10);
    return null; // "SMS", "sms", free-text notes → null, not an error
  };

  const vin = String(raw.vin ?? "").trim();
  return {
    id:                 `imp_${vin || idx}_${Date.now() + idx}`,
    vin,
    dealer:             String(raw.dealer ?? "").trim(),
    csNo:               String(raw.csNo ?? "").trim(),
    name:               String(raw.name ?? "").trim(),
    phone:              sanitizePhone(raw.phone),
    model:              String(raw.model ?? "").trim(),
    vehicle:            String(raw.model ?? "").trim(),
    releasedDate:       toDate(raw.releasedDate),
    lastPMS:            toDate(raw.lastPMS),
    call1:              toDate(raw.call1),
    call2:              toDate(raw.call2),
    call3:              toDate(raw.call3),
    contacted:          String(raw.contacted ?? "").toLowerCase() === "yes",
    uncontactedRemarks: String(raw.uncontactedRemarks ?? "").trim(),
    booked:             String(raw.booked ?? "").toLowerCase() === "yes",
    sms1:               null,
    sms2:               null,
    sms3:               null,
    // Library compat shims
    address:            String(raw.dealer ?? "").trim() || "—",
    plate:              String(raw.plate ?? "").trim() || "—",
    yearBought:         (() => { const d = toDate(raw.releasedDate); return d ? new Date(d).getFullYear() : null; })(),
  };
};

const generateDraft = (c) => {
  const hr = new Date().getHours();
  const greeting = hr < 12 ? "Morning" : hr < 18 ? "Afternoon" : "Evening";
  return `Good ${greeting} Valued Customer! ${c.name}, this is a friendly reminder for your 1,000 km or 1-month Periodic Maintenance Service (PMS) for your ${c.vehicle} — whichever comes first after releasing ng unit ninyo.\n\nKung may questions po kayo, or kung gusto n'yong mag-reschedule/cancel ng appointment, feel free to contact us at: 📞 0945 155 3021\n\nWe are open Monday to Saturday,\n\n8:00 AM – 5:00 PM to assist you. Thank you, and we look forward to serving you!\n\nCRO – Bernadette`;
};

// ─── Supabase mapping helpers ─────────────────────────────────────────────────
// Postgres uses snake_case; JS uses camelCase for multi-word fields.

const mapCustomer = (r) => ({
  id: r.id, vin: r.vin, dealer: r.dealer, csNo: r.cs_no, name: r.name,
  phone: r.phone, model: r.model, vehicle: r.vehicle,
  releasedDate: r.released_date, lastPMS: r.last_pms,
  call1: r.call1, call2: r.call2, call3: r.call3,
  contacted: r.contacted ?? false,
  uncontactedRemarks: r.uncontacted_remarks ?? '',
  booked: r.booked ?? false,
  sms1: r.sms1, sms2: r.sms2, sms3: r.sms3,
  address: r.address ?? '', plate: r.plate ?? '', yearBought: r.year_bought,
});

const toDbCustomer = (c) => ({
  id: c.id, vin: c.vin || null, dealer: c.dealer || null,
  cs_no: c.csNo || null, name: c.name, phone: c.phone || null,
  model: c.model || null, vehicle: c.vehicle || null,
  released_date: c.releasedDate || null, last_pms: c.lastPMS || null,
  call1: c.call1 || null, call2: c.call2 || null, call3: c.call3 || null,
  contacted: c.contacted ?? false,
  uncontacted_remarks: c.uncontactedRemarks || '',
  booked: c.booked ?? false,
  sms1: c.sms1 || null, sms2: c.sms2 || null, sms3: c.sms3 || null,
  address: c.address || '', plate: c.plate || '', year_bought: c.yearBought || null,
});

const mapQueueItem = (r) => ({
  id: r.id, customerId: r.customer_id, name: r.name,
  phone: r.phone, vehicle: r.vehicle, message: r.message ?? '',
});

const mapLog = (r) => ({
  id: r.id, type: r.type, name: r.name, phone: r.phone,
  message: r.message ?? '', status: r.status,
  duration: r.duration ?? '—', remarks: r.remarks ?? '', datetime: r.datetime,
});

const mapPreset = (r) => ({ id: r.id, name: r.name, text: r.text });

// ─── Mock Data ────────────────────────────────────────────────────────────────

const INITIAL_CUSTOMERS = [];
const INITIAL_SMS_QUEUE = [];
const INITIAL_LOGS      = [];

// ─── Shared UI ────────────────────────────────────────────────────────────────

const AVATAR_COLORS = [
  "bg-blue-100 text-blue-700","bg-violet-100 text-violet-700",
  "bg-emerald-100 text-emerald-700","bg-amber-100 text-amber-700",
  "bg-rose-100 text-rose-700","bg-sky-100 text-sky-700",
];
function Avatar({ name, size = "md" }) {
  const initials = name.split(" ").map((n)=>n[0]).join("").slice(0,2).toUpperCase();
  const color = AVATAR_COLORS[name.charCodeAt(0) % AVATAR_COLORS.length];
  const dim = size==="sm" ? "w-8 h-8 text-xs" : "w-9 h-9 text-sm";
  return <div className={`${dim} ${color} rounded-full flex items-center justify-center font-semibold flex-shrink-0 select-none`}>{initials}</div>;
}

const STATUS_STYLES = {
  Completed: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200",
  "No Answer":"bg-red-50 text-red-600 ring-1 ring-red-200",
  Voicemail:  "bg-amber-50 text-amber-700 ring-1 ring-amber-200",
  Sent:       "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200",
  Failed:     "bg-red-50 text-red-600 ring-1 ring-red-200",
};
function StatusBadge({ status }) {
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium ${STATUS_STYLES[status] ?? "bg-slate-50 text-slate-600 ring-1 ring-slate-200"}`}>
      {status==="Completed"  && <PhoneCall   className="w-3 h-3"/>}
      {status==="No Answer"  && <PhoneMissed className="w-3 h-3"/>}
      {status==="Voicemail"  && <Voicemail   className="w-3 h-3"/>}
      {status==="Sent"       && <Check       className="w-3 h-3"/>}
      {status==="Failed"     && <X           className="w-3 h-3"/>}
      {status}
    </span>
  );
}

function PMSBadge({ lastPMS }) {
  if (!lastPMS) return <span className="text-xs text-slate-400">—</span>;
  const d = daysSince(lastPMS);
  const [cls,label,Icon] = d>180
    ? ["bg-red-50 text-red-700 ring-1 ring-red-200","Overdue",AlertTriangle]
    : d>90
    ? ["bg-amber-50 text-amber-700 ring-1 ring-amber-200","Due Soon",Clock]
    : ["bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200","Recent",Check];
  return (
    <div>
      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${cls}`}>
        <Icon className="w-3 h-3"/> {label}
      </span>
      <p className="text-xs text-slate-400 mt-0.5">{fmtDate(lastPMS)}</p>
    </div>
  );
}

/** Color-coded attempt pill: 0/3 gray → 1/3 amber → 2/3 orange → 3/3 red */
function AttemptBadge({ type, c }) {
  const slots = type==="call" ? [c.call1,c.call2,c.call3] : [c.sms1,c.sms2,c.sms3];
  const count = slots.filter(Boolean).length;
  const Icon  = type==="call" ? Phone : MessageSquare;
  const label = type==="call" ? "Call" : "SMS";
  const style = count===0 ? "bg-slate-100 text-slate-400"
              : count===1 ? "bg-amber-50 text-amber-700 ring-1 ring-amber-200"
              : count===2 ? "bg-orange-50 text-orange-700 ring-1 ring-orange-200"
              :              "bg-red-50 text-red-700 ring-1 ring-red-200";
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold ${style}`}>
      <Icon className="w-3 h-3"/> {label} {count}/3
    </span>
  );
}

function SortTh({ col, label, sortCol, sortDir, onSort }) {
  const active = sortCol===col;
  return (
    <th onClick={()=>onSort(col)} className="px-4 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-widest cursor-pointer select-none hover:text-slate-700 transition-colors group">
      <div className="flex items-center gap-1.5">
        {label}
        {active
          ? sortDir==="asc" ? <ChevronUp className="w-3.5 h-3.5 text-blue-500"/> : <ChevronDown className="w-3.5 h-3.5 text-blue-500"/>
          : <ArrowUpDown className="w-3.5 h-3.5 opacity-0 group-hover:opacity-40 transition-opacity"/>}
      </div>
    </th>
  );
}

function BulkBar({ count, label, actionLabel, actionIcon: Icon, onAction, onClear }) {
  return (
    <div className="flex items-center gap-3 mb-4 px-4 py-3 bg-blue-50 border border-blue-200 rounded-xl">
      <div className="flex items-center gap-2 flex-1">
        <div className="w-5 h-5 rounded-full bg-blue-600 flex items-center justify-center flex-shrink-0">
          <span className="text-[10px] font-bold text-white leading-none">{count}</span>
        </div>
        <span className="text-sm font-medium text-blue-800">{count} {label}</span>
      </div>
      <button onClick={onClear} className="text-xs text-blue-600 hover:text-blue-800 font-medium transition-colors">Clear</button>
      <button onClick={onAction} className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 shadow-sm transition-colors">
        <Icon className="w-4 h-4"/> {actionLabel}
      </button>
    </div>
  );
}

// ─── Missed Call Modal ────────────────────────────────────────────────────────

function MissedCallModal({ customers, onClose, onSend }) {
  const [phone,  setPhone]  = useState("");
  const [status, setStatus] = useState(null); // null | "sending" | "success" | "error"
  const [errMsg, setErrMsg] = useState("");

  function normalizePhone(raw) {
    const d = raw.replace(/\D/g, "");
    if (d.startsWith("63") && d.length === 12) return "0" + d.slice(2);
    if (d.startsWith("9")  && d.length === 10) return "0" + d;
    return d;
  }

  const normalized = normalizePhone(phone);
  const matched    = customers.find(c =>
    c.phone && c.phone.replace(/\D/g, "").slice(-10) === normalized.slice(-10)
  ) ?? null;

  async function handleSend() {
    const p = normalizePhone(phone.trim());
    if (p.length < 10) return;
    setStatus("sending");
    try {
      await onSend(p, matched);
      setStatus("success");
    } catch (e) {
      setStatus("error");
      setErrMsg(e.message || "Unknown error");
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm mx-4 p-6">
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-orange-100 flex items-center justify-center">
              <PhoneMissed className="w-4 h-4 text-orange-600"/>
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-800">Log Missed Call</p>
              <p className="text-xs text-slate-400">Send booking link via SMS</p>
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 transition-colors">
            <X className="w-4 h-4"/>
          </button>
        </div>

        {status === "success" ? (
          <div className="text-center py-6">
            <CheckCircle className="w-10 h-10 text-emerald-500 mx-auto mb-3"/>
            <p className="text-sm font-semibold text-slate-800 mb-1">SMS Sent!</p>
            <p className="text-xs text-slate-500 mb-4">
              {matched
                ? `Booking link sent to ${matched.name}`
                : `Booking link sent to ${normalized}`}
            </p>
            <button onClick={onClose} className="text-sm text-blue-600 font-medium hover:text-blue-700 transition-colors">
              Close
            </button>
          </div>
        ) : (
          <>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Caller's Phone Number
                </label>
                <input
                  type="tel"
                  value={phone}
                  onChange={e => { setPhone(e.target.value); setStatus(null); }}
                  onKeyDown={e => e.key === "Enter" && handleSend()}
                  placeholder="09XXXXXXXXX or +639XXXXXXXXX"
                  autoFocus
                  disabled={status === "sending"}
                  className="w-full px-3 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-400/30 focus:border-orange-400 transition-colors font-mono"
                />
                {phone && (
                  <p className="text-[11px] text-slate-400 mt-1">
                    Normalized: <span className="font-mono">{normalized || "—"}</span>
                  </p>
                )}
              </div>

              {matched && (
                <div className="bg-emerald-50 border border-emerald-100 rounded-lg px-3.5 py-2.5">
                  <p className="text-xs font-semibold text-emerald-700">
                    Customer found: {matched.name}
                  </p>
                  <p className="text-[11px] text-emerald-600 mt-0.5">
                    {matched.vehicle || "No vehicle on file"} · Call attempt #{[matched.call1, matched.call2, matched.call3].filter(Boolean).length + 1}
                  </p>
                </div>
              )}

              {phone && normalized.length >= 10 && !matched && (
                <div className="bg-amber-50 border border-amber-100 rounded-lg px-3.5 py-2.5">
                  <p className="text-xs text-amber-700">
                    No customer record found — SMS will still be sent with generic greeting.
                  </p>
                </div>
              )}

              {status === "error" && (
                <p className="text-xs text-red-500 bg-red-50 px-3 py-2 rounded-lg">{errMsg}</p>
              )}
            </div>

            <div className="flex gap-2.5 mt-5">
              <button
                onClick={onClose}
                disabled={status === "sending"}
                className="flex-1 px-4 py-2.5 text-sm font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleSend}
                disabled={normalized.length < 10 || status === "sending"}
                className="flex-1 px-4 py-2.5 text-sm font-semibold text-white bg-orange-500 hover:bg-orange-600 disabled:opacity-40 rounded-lg transition-colors flex items-center justify-center gap-2"
              >
                {status === "sending"
                  ? <><Loader2 className="w-3.5 h-3.5 animate-spin"/> Sending…</>
                  : <>Send Booking SMS</>}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ─── Log Call Modal ───────────────────────────────────────────────────────────

function LogCallModal({ customer, onClose, onSubmit }) {
  const [outcome,  setOutcome]  = useState("");        // "contacted" | "uncontacted"
  const [remarks,  setRemarks]  = useState("");
  const callSlot = [customer.call1, customer.call2, customer.call3].filter(Boolean).length + 1;
  const canSubmit = outcome !== "";

  const handleSubmit = () => {
    if (!canSubmit) return;
    onSubmit(customer.id, outcome === "contacted", remarks);
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md" onClick={e=>e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-5 border-b border-slate-100">
          <div>
            <h3 className="text-base font-semibold text-slate-800">Log Call — Attempt {callSlot}/3</h3>
            <p className="text-xs text-slate-500 mt-0.5">{customer.name} · {customer.phone}</p>
          </div>
          <button onClick={onClose} className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors">
            <X className="w-4 h-4"/>
          </button>
        </div>

        {/* Body */}
        <div className="px-6 py-5 space-y-4">
          {/* Vehicle chip */}
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 w-fit">
            <Car className="w-3.5 h-3.5 text-slate-400"/> {customer.vehicle}
          </div>

          {/* Outcome */}
          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase tracking-widest mb-2">Call Outcome</label>
            <div className="grid grid-cols-2 gap-2">
              {[
                { val:"contacted",   label:"✅ Contacted",   cls:"border-emerald-300 bg-emerald-50 text-emerald-700" },
                { val:"uncontacted", label:"❌ Uncontacted",  cls:"border-red-300 bg-red-50 text-red-700" },
              ].map(({ val, label, cls }) => (
                <button
                  key={val}
                  onClick={()=>{ setOutcome(val); if(val==="contacted") setRemarks(""); }}
                  className={`px-4 py-2.5 rounded-lg text-sm font-medium border-2 transition-all ${
                    outcome===val ? cls : "border-slate-200 text-slate-500 hover:border-slate-300"
                  }`}
                >{label}</button>
              ))}
            </div>
          </div>

          {/* Remarks — only when uncontacted */}
          {outcome==="uncontacted" && (
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase tracking-widest mb-2">Reason</label>
              <select
                value={remarks}
                onChange={e=>setRemarks(e.target.value)}
                className="w-full text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-colors"
              >
                <option value="">Select a reason…</option>
                {UNCONTACTED_REMARKS.map(r=><option key={r} value={r}>{r}</option>)}
              </select>
            </div>
          )}

          {/* Notes field when contacted */}
          {outcome==="contacted" && (
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase tracking-widest mb-2">Notes (optional)</label>
              <input
                type="text"
                value={remarks}
                onChange={e=>setRemarks(e.target.value)}
                placeholder="e.g. Booked for May 20"
                className="w-full text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-colors"
              />
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2.5 px-6 py-4 border-t border-slate-100">
          <button onClick={onClose} className="px-4 py-2 rounded-lg text-sm font-medium text-slate-500 border border-slate-200 hover:bg-slate-50 transition-colors">
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={!canSubmit}
            className="flex items-center gap-1.5 px-5 py-2 rounded-lg text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed shadow-sm transition-colors"
          >
            <PhoneCall className="w-4 h-4"/> Save Call Log
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Data Importer ────────────────────────────────────────────────────────────

function DataImporterView({ customers, onImport }) {
  const fileRef   = useRef(null);
  const [dragging,       setDragging]       = useState(false);
  const [workbook,       setWorkbook]       = useState(null);
  const [fileName,       setFileName]       = useState("");
  const [selectedSheet,  setSelectedSheet]  = useState("");
  const [parsed,         setParsed]         = useState([]);
  const [importResult,   setImportResult]   = useState(null); // { added, dupes }
  const [importing,      setImporting]      = useState(false);
  const [importError,    setImportError]    = useState(null);
  const [foundHeaders,   setFoundHeaders]   = useState([]);

  const existingVINs = useMemo(()=>new Set(customers.map(c=>c.vin).filter(Boolean)), [customers]);

  const validRows  = useMemo(()=>parsed.filter(r=>r.name&&r.vin), [parsed]);
  const newRows    = useMemo(()=>validRows.filter(r=>!existingVINs.has(r.vin)), [validRows,existingVINs]);
  const dupeRows   = useMemo(()=>validRows.filter(r=>existingVINs.has(r.vin)),  [validRows,existingVINs]);

  const parseSheetData = useCallback((wb, sheetName) => {
    const ws   = wb.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(ws, { header:1, defval:"" });
    if (rows.length < 2) { setParsed([]); setFoundHeaders([]); return; }

    // Headers aren't always row 0 — exports often carry a title or count row
    // above them. Pick whichever of the first 10 rows maps the most columns.
    let headerIdx = 0, best = headerScore(rows[0]);
    for (let i = 1; i < Math.min(rows.length, 10); i++) {
      const score = headerScore(rows[i]);
      if (score > best) { best = score; headerIdx = i; }
    }

    const headers = rows[headerIdx];
    setFoundHeaders(headers.map(normalizeHeader).filter(Boolean));

    const data = rows.slice(headerIdx + 1)
      .filter(r => r.some(c => String(c).trim() !== ""))
      .map((r, i) => sanitizeRow(r, headers, i));
    setParsed(data);
  }, []);

  const processFile = useCallback(async (file) => {
    if (!file) return;
    setFileName(file.name);
    setImportResult(null);
    setParsed([]);
    const buf = await file.arrayBuffer();
    const wb  = XLSX.read(new Uint8Array(buf), { type:"array", cellDates:false });
    setWorkbook(wb);
    const first = wb.SheetNames[0];
    setSelectedSheet(first);
    parseSheetData(wb, first);
  }, [parseSheetData]);

  const onDrop = useCallback((e) => {
    e.preventDefault(); setDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) processFile(file);
  }, [processFile]);

  const handleSheetChange = (sheet) => {
    setSelectedSheet(sheet);
    if (workbook) parseSheetData(workbook, sheet);
  };

  const handleImport = async () => {
    setImporting(true);
    setImportError(null);
    try {
      await onImport(newRows);
      setImportResult({ added: newRows.length, dupes: dupeRows.length });
      setParsed([]);
      setWorkbook(null);
      setFileName("");
    } catch (err) {
      setImportError(err?.message || "Import failed — please try again.");
    } finally {
      setImporting(false);
    }
  };

  return (
    <div>
      <div className="mb-6">
        <h2 className="text-xl font-semibold text-slate-800">Import Data</h2>
        <p className="text-sm text-slate-500 mt-0.5">Upload an XLSX or CSV export from your DMS. Duplicate VINs are skipped automatically.</p>
      </div>

      {/* ── Error banner ── */}
      {importError && (
        <div className="flex items-center gap-3 mb-5 px-4 py-3.5 bg-red-50 border border-red-200 rounded-xl">
          <AlertCircle className="w-5 h-5 text-red-500 flex-shrink-0"/>
          <div className="flex-1 text-sm">
            <span className="font-semibold text-red-700">Import failed: </span>
            <span className="text-red-600">{importError}</span>
          </div>
          <button onClick={()=>setImportError(null)} className="text-red-400 hover:text-red-600 transition-colors"><X className="w-4 h-4"/></button>
        </div>
      )}

      {/* ── Success banner ── */}
      {importResult && (
        <div className="flex items-center gap-3 mb-5 px-4 py-3.5 bg-emerald-50 border border-emerald-200 rounded-xl">
          <CheckCircle className="w-5 h-5 text-emerald-600 flex-shrink-0"/>
          <div className="flex-1 text-sm">
            <span className="font-semibold text-emerald-800">{importResult.added} records imported.</span>
            {importResult.dupes>0 && <span className="text-emerald-700"> · {importResult.dupes} duplicate VIN{importResult.dupes!==1?"s":""} skipped.</span>}
          </div>
          <button onClick={()=>setImportResult(null)} className="text-emerald-500 hover:text-emerald-700 transition-colors"><X className="w-4 h-4"/></button>
        </div>
      )}

      {/* ── Drop zone ── */}
      {!workbook && (
        <div
          onDragOver={e=>{e.preventDefault();setDragging(true);}}
          onDragLeave={()=>setDragging(false)}
          onDrop={onDrop}
          onClick={()=>fileRef.current?.click()}
          className={`relative flex flex-col items-center justify-center gap-4 border-2 border-dashed rounded-2xl py-16 px-8 cursor-pointer transition-all ${
            dragging ? "border-blue-400 bg-blue-50" : "border-slate-300 bg-white hover:border-blue-300 hover:bg-blue-50/40"
          }`}
        >
          <div className={`w-16 h-16 rounded-2xl flex items-center justify-center transition-colors ${dragging?"bg-blue-100":"bg-slate-100"}`}>
            <Upload className={`w-7 h-7 ${dragging?"text-blue-600":"text-slate-400"}`}/>
          </div>
          <div className="text-center">
            <p className="text-sm font-semibold text-slate-700">
              {dragging ? "Drop it!" : "Drag & drop your file here"}
            </p>
            <p className="text-xs text-slate-400 mt-1">Supports <span className="font-medium">.xlsx</span> and <span className="font-medium">.csv</span> — click to browse</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap justify-center">
            {["Dealer","VIN","Customer Name","Contact Info","Model","Last PMS","Call Attempts"].map(h=>(
              <span key={h} className="text-xs bg-slate-100 text-slate-500 px-2 py-0.5 rounded-md font-mono">{h}</span>
            ))}
          </div>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden"
            onChange={e=>{ if(e.target.files[0]) processFile(e.target.files[0]); e.target.value=""; }}/>
        </div>
      )}

      {/* ── File loaded: sheet selector + preview ── */}
      {workbook && (
        <div className="space-y-4">
          {/* File info bar */}
          <div className="flex items-center gap-3 px-4 py-3 bg-white border border-slate-200 rounded-xl">
            <FileSpreadsheet className="w-5 h-5 text-emerald-600 flex-shrink-0"/>
            <span className="text-sm font-medium text-slate-700 flex-1 truncate">{fileName}</span>
            <button onClick={()=>{setWorkbook(null);setFileName("");setParsed([]);}} className="text-xs text-slate-400 hover:text-red-500 transition-colors flex items-center gap-1">
              <X className="w-3.5 h-3.5"/> Remove
            </button>
          </div>

          {/* Sheet tabs */}
          {workbook.SheetNames.length > 1 && (
            <div className="flex gap-1 bg-slate-100 p-1 rounded-xl w-fit">
              {workbook.SheetNames.map(s=>(
                <button key={s} onClick={()=>handleSheetChange(s)}
                  className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-all ${selectedSheet===s?"bg-white text-slate-800 shadow-sm":"text-slate-500 hover:text-slate-700"}`}>
                  {s}
                </button>
              ))}
            </div>
          )}

          {/* Stats bar */}
          <div className="flex items-center gap-3 flex-wrap">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 text-slate-600">
              {validRows.length} valid rows parsed
            </span>
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200">
              <Check className="w-3.5 h-3.5"/> {newRows.length} new
            </span>
            {dupeRows.length>0 && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-50 text-amber-700 ring-1 ring-amber-200">
                <AlertCircle className="w-3.5 h-3.5"/> {dupeRows.length} duplicate VIN{dupeRows.length!==1?"s":""} (will skip)
              </span>
            )}
          </div>

          {/* No recognisable columns — usually the wrong file or sheet */}
          {parsed.length > 0 && validRows.length === 0 && (
            <div className="flex items-start gap-3 px-4 py-4 bg-amber-50 border border-amber-200 rounded-xl">
              <AlertCircle className="w-5 h-5 text-amber-500 flex-shrink-0 mt-0.5"/>
              <div className="text-sm min-w-0">
                <p className="font-semibold text-amber-800">
                  Couldn’t find the required columns in “{selectedSheet}”.
                </p>
                <p className="text-amber-700 mt-1">
                  Every row needs both a <span className="font-mono font-medium">Customer Name</span> and
                  a <span className="font-mono font-medium">VIN</span>. This sheet has {parsed.length} row
                  {parsed.length!==1?"s":""}, but none had both.
                </p>
                {foundHeaders.length > 0 && (
                  <p className="text-xs text-amber-600 mt-2 break-words">
                    <span className="font-semibold">Columns found:</span> {foundHeaders.slice(0,10).join(" · ")}
                    {foundHeaders.length>10 && ` … +${foundHeaders.length-10} more`}
                  </p>
                )}
                {workbook?.SheetNames.length > 1 && (
                  <p className="text-xs text-amber-600 mt-1">
                    This file has {workbook.SheetNames.length} sheets — try another tab above.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Parsed fine, but everything is already in the database */}
          {validRows.length > 0 && newRows.length === 0 && (
            <div className="flex items-start gap-3 px-4 py-4 bg-blue-50 border border-blue-200 rounded-xl">
              <CheckCircle className="w-5 h-5 text-blue-500 flex-shrink-0 mt-0.5"/>
              <div className="text-sm">
                <p className="font-semibold text-blue-800">Nothing new to import — already up to date.</p>
                <p className="text-blue-700 mt-1">
                  All {validRows.length} row{validRows.length!==1?"s":""} in “{selectedSheet}” match VINs
                  already in your library, so there’s nothing to add. Duplicates are skipped by VIN.
                </p>
              </div>
            </div>
          )}

          {/* Preview table */}
          {validRows.length > 0 && (
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100 bg-slate-50/70">
                <p className="text-xs font-semibold text-slate-600 uppercase tracking-widest">Preview (first 50 rows)</p>
                {newRows.length>0 && (
                  <button onClick={handleImport} disabled={importing}
                    className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 shadow-sm transition-colors disabled:opacity-60 disabled:cursor-not-allowed">
                    {importing
                      ? <><Loader2 className="w-4 h-4 animate-spin"/> Saving…</>
                      : <><Upload className="w-4 h-4"/> Import {newRows.length} Record{newRows.length!==1?"s":""}</>}
                  </button>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-xs">
                  <thead>
                    <tr className="border-b border-slate-100">
                      {["","Customer Name","Phone","VIN","Model","Last PMS","Call 1","Call 2","Call 3"].map(h=>(
                        <th key={h} className="px-4 py-3 text-left font-semibold text-slate-500 uppercase tracking-widest whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {validRows.slice(0,50).map((r,i)=>{
                      const isDupe = existingVINs.has(r.vin);
                      return (
                        <tr key={i} className={isDupe?"bg-amber-50/50":"hover:bg-slate-50/60 transition-colors"}>
                          <td className="px-4 py-2.5">
                            {isDupe
                              ? <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-700"><AlertCircle className="w-3 h-3"/>Dupe</span>
                              : <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700"><Check className="w-3 h-3"/>New</span>
                            }
                          </td>
                          <td className="px-4 py-2.5 font-medium text-slate-700 whitespace-nowrap">{r.name||"—"}</td>
                          <td className="px-4 py-2.5 font-mono text-slate-500 whitespace-nowrap">{r.phone}</td>
                          <td className="px-4 py-2.5 font-mono text-slate-500 whitespace-nowrap">{r.vin||"—"}</td>
                          <td className="px-4 py-2.5 text-slate-600">{r.model||"—"}</td>
                          <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">{fmtDate(r.lastPMS)}</td>
                          <td className="px-4 py-2.5 text-slate-400 whitespace-nowrap">{fmtDate(r.call1)}</td>
                          <td className="px-4 py-2.5 text-slate-400 whitespace-nowrap">{fmtDate(r.call2)}</td>
                          <td className="px-4 py-2.5 text-slate-400 whitespace-nowrap">{fmtDate(r.call3)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {validRows.length>50 && (
                <p className="px-5 py-3 text-xs text-slate-400 border-t border-slate-100">
                  …and {validRows.length-50} more rows not shown in preview.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Customer Library ─────────────────────────────────────────────────────────

function CustomerLibraryView({ customers, queuedCustomerIds, onMoveToQueue, onLogCall }) {
  const [selected, setSelected] = useState(new Set());
  const [sortCol,  setSortCol]  = useState("lastPMS");
  const [sortDir,  setSortDir]  = useState("asc");
  const [search,   setSearch]   = useState("");

  const handleSort = (col) => {
    if (sortCol===col) setSortDir(d=>d==="asc"?"desc":"asc");
    else { setSortCol(col); setSortDir("asc"); }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(c =>
      (c.name    || "").toLowerCase().includes(q) ||
      (c.phone   || "").toLowerCase().includes(q) ||
      (c.vehicle || "").toLowerCase().includes(q) ||
      (c.model   || "").toLowerCase().includes(q) ||
      (c.plate   || "").toLowerCase().includes(q) ||
      (c.csNo    || "").toLowerCase().includes(q) ||
      (c.dealer  || "").toLowerCase().includes(q)
    );
  }, [customers, search]);

  const sorted = useMemo(()=>[...filtered].sort((a,b)=>{
    let av = ["lastPMS","releasedDate","call1"].includes(sortCol) ? new Date(a[sortCol]||0) : a[sortCol];
    let bv = ["lastPMS","releasedDate","call1"].includes(sortCol) ? new Date(b[sortCol]||0) : b[sortCol];
    if(av<bv) return sortDir==="asc"?-1:1;
    if(av>bv) return sortDir==="asc"?1:-1;
    return 0;
  }), [filtered, sortCol, sortDir]);

  const selectable   = sorted.filter(c=>!queuedCustomerIds.has(c.id));
  const allSelected  = selected.size>0 && selected.size===selectable.length;
  const someSelected = selected.size>0 && selected.size<selectable.length;

  const toggle = (id) => {
    if (queuedCustomerIds.has(id)) return;
    setSelected(p=>{ const n=new Set(p); n.has(id)?n.delete(id):n.add(id); return n; });
  };
  const toggleAll = () =>
    allSelected ? setSelected(new Set()) : setSelected(new Set(selectable.map(c=>c.id)));

  const handleMove = () => {
    onMoveToQueue(customers.filter(c=>selected.has(c.id)));
    setSelected(new Set());
  };

  const thCls = "px-4 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-widest";

  return (
    <div>
      <div className="flex items-start justify-between gap-4 mb-5 flex-wrap">
        <div>
          <h2 className="text-xl font-semibold text-slate-800">Customer Library</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            {search ? `${sorted.length} of ${customers.length} clients` : `${customers.length} clients`} · sorted by Last PMS by default
          </p>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0 flex-wrap justify-end">
          {/* Search */}
          <div className="relative">
            <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M17 11A6 6 0 1 1 5 11a6 6 0 0 1 12 0z"/>
            </svg>
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search name, phone, vehicle…"
              className="pl-9 pr-8 py-2 text-sm rounded-lg border border-slate-200 bg-white text-slate-700 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent w-64"
            />
            {search && (
              <button onClick={() => setSearch("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                <X className="w-3.5 h-3.5"/>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-500 bg-white border border-slate-200 rounded-lg px-3 py-2">
            <CalendarDays className="w-3.5 h-3.5"/> Oldest PMS first
          </div>
        </div>
      </div>

      {selected.size>0 && (
        <BulkBar count={selected.size} label={`client${selected.size!==1?"s":""} selected`}
          actionLabel="Move to SMS Queue" actionIcon={ArrowRight}
          onAction={handleMove} onClear={()=>setSelected(new Set())}/>
      )}

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1100px]">
            <colgroup>
              <col style={{width:48}}/>  {/* checkbox */}
              <col style={{width:168}}/> {/* name */}
              <col style={{width:144}}/> {/* phone */}
              <col style={{width:172}}/> {/* vehicle */}
              <col style={{width:108}}/> {/* VIN/plate */}
              <col style={{width:80}}/> {/* year */}
              <col style={{width:136}}/> {/* last PMS */}
              <col style={{width:104}}/> {/* call badge */}
              <col style={{width:104}}/> {/* sms badge */}
              <col style={{width:88}}/> {/* actions */}
            </colgroup>
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/70">
                <th className="px-4 py-3.5 text-center">
                  <input type="checkbox" checked={allSelected}
                    ref={el=>{if(el) el.indeterminate=someSelected;}}
                    onChange={toggleAll}
                    className="w-4 h-4 rounded border-slate-300 accent-blue-600 cursor-pointer"/>
                </th>
                <SortTh col="name"        label="Name"     sortCol={sortCol} sortDir={sortDir} onSort={handleSort}/>
                <th className={thCls}>Contact</th>
                <SortTh col="vehicle"     label="Vehicle"  sortCol={sortCol} sortDir={sortDir} onSort={handleSort}/>
                <th className={thCls}>VIN / CS No.</th>
                <SortTh col="yearBought"  label="Year"     sortCol={sortCol} sortDir={sortDir} onSort={handleSort}/>
                <SortTh col="lastPMS"     label="Last PMS" sortCol={sortCol} sortDir={sortDir} onSort={handleSort}/>
                <th className={thCls}>Calls</th>
                <th className={thCls}>SMS</th>
                <th className={thCls}>Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {sorted.map(c=>{
                const inQueue = queuedCustomerIds.has(c.id);
                const isSel   = selected.has(c.id);
                const rowCls  = inQueue?"bg-slate-50/50 opacity-70" : isSel?"bg-blue-50/40" : "hover:bg-slate-50/60 transition-colors";
                return (
                  <tr key={c.id} className={rowCls}>
                    <td className="px-4 py-3 text-center align-middle">
                      {inQueue
                        ? <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-400">In Queue</span>
                        : <input type="checkbox" checked={isSel} onChange={()=>toggle(c.id)} className="w-4 h-4 rounded border-slate-300 accent-blue-600 cursor-pointer"/>
                      }
                    </td>
                    <td className="px-4 py-3 align-middle">
                      <div className="flex items-center gap-2.5">
                        <Avatar name={c.name} size="sm"/>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-800 truncate">{c.name}</p>
                          {c.contacted && <span className="text-[10px] font-semibold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded-full">Contacted</span>}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 align-middle">
                      <div className="flex items-center gap-1 text-xs text-slate-500">
                        <Phone className="w-3 h-3 flex-shrink-0"/>
                        <span className="font-mono">{c.phone}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 align-middle">
                      <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                        <Car className="w-3.5 h-3.5 text-slate-400 flex-shrink-0"/>
                        {c.vehicle}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-middle">
                      <span className="text-xs font-mono font-medium text-slate-600 bg-slate-100 px-2 py-0.5 rounded">{c.vin || c.plate || "—"}</span>
                    </td>
                    <td className="px-4 py-3 align-middle">
                      <span className="text-sm tabular-nums text-slate-600">{c.yearBought||"—"}</span>
                    </td>
                    <td className="px-4 py-3 align-middle">
                      <PMSBadge lastPMS={c.lastPMS}/>
                    </td>
                    <td className="px-4 py-3 align-middle">
                      <AttemptBadge type="call" c={c}/>
                      {c.uncontactedRemarks && <p className="text-[10px] text-slate-400 mt-0.5 truncate max-w-[90px]">{c.uncontactedRemarks}</p>}
                    </td>
                    <td className="px-4 py-3 align-middle">
                      <AttemptBadge type="sms" c={c}/>
                    </td>
                    <td className="px-4 py-3 align-middle">
                      <button
                        onClick={()=>onLogCall(c)}
                        disabled={[c.call1,c.call2,c.call3].every(Boolean)}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 border border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300 disabled:opacity-30 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                      >
                        <PhoneCall className="w-3.5 h-3.5"/> Log Call
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ─── Preset Manager Modal ─────────────────────────────────────────────────────

function PresetManagerModal({ presets, onClose, onSave, onDelete }) {
  const [newName, setNewName] = useState("");
  const [newText, setNewText] = useState("");
  const atLimit = presets.length >= 5;
  const canAdd  = !atLimit && newName.trim().length > 0 && newText.trim().length > 0;

  const handleAdd = () => {
    if (!canAdd) return;
    onSave(newName.trim(), newText.trim());
    setNewName("");
    setNewText("");
  };

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg flex flex-col max-h-[85vh]" onClick={e=>e.stopPropagation()}>

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-5 border-b border-slate-100">
          <div>
            <h3 className="text-base font-semibold text-slate-800">Saved Presets</h3>
            <p className="text-xs text-slate-500 mt-0.5">{presets.length}/5 slots used · applied per message row</p>
          </div>
          <button onClick={onClose} className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors">
            <X className="w-4 h-4"/>
          </button>
        </div>

        {/* Existing presets */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-2.5">
          {presets.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <div className="w-12 h-12 bg-slate-50 rounded-full flex items-center justify-center mb-3">
                <BookMarked className="w-5 h-5 text-slate-300"/>
              </div>
              <p className="text-sm font-medium text-slate-500">No presets yet</p>
              <p className="text-xs text-slate-400 mt-0.5">Add one below or save a draft from any queue row.</p>
            </div>
          ) : presets.map((p, idx) => (
            <div key={p.id} className="flex items-start gap-3 px-4 py-3.5 bg-slate-50 rounded-xl border border-slate-100 group">
              <div className="w-5 h-5 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center text-[10px] font-bold flex-shrink-0 mt-0.5">
                {idx + 1}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-slate-700 truncate">{p.name}</p>
                <p className="text-xs text-slate-400 mt-0.5 line-clamp-2 leading-relaxed">{p.text}</p>
              </div>
              <button
                onClick={() => onDelete(p.id)}
                className="w-7 h-7 flex items-center justify-center rounded-lg text-slate-300 hover:bg-red-50 hover:text-red-500 transition-colors flex-shrink-0 opacity-0 group-hover:opacity-100"
                title="Delete preset"
              >
                <X className="w-3.5 h-3.5"/>
              </button>
            </div>
          ))}
        </div>

        {/* Add new */}
        <div className="px-6 py-5 border-t border-slate-100 space-y-3">
          {atLimit ? (
            <div className="flex items-center gap-2 px-3 py-2.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-700 font-medium">
              <AlertCircle className="w-3.5 h-3.5 flex-shrink-0"/> Limit reached — delete a preset to add a new one.
            </div>
          ) : (
            <>
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-widest">Add New Preset</p>
              <input
                value={newName}
                onChange={e => setNewName(e.target.value)}
                placeholder="Preset name (e.g. PMS Reminder)"
                className="w-full text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-colors"
              />
              <textarea
                value={newText}
                onChange={e => setNewText(e.target.value)}
                rows={3}
                placeholder="Message template…"
                className="w-full text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 resize-none focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-colors"
              />
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-400 tabular-nums">{newText.length} chars</span>
                <button
                  onClick={handleAdd}
                  disabled={!canAdd}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed shadow-sm transition-colors"
                >
                  <Check className="w-4 h-4"/> Save Preset
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── SMS Queue ────────────────────────────────────────────────────────────────

function SMSQueueView({ queue, onMessageChange, onApprove, onReject, presets, onSavePreset, onDeletePreset, sendingIds = new Set(), conversations = [], onViewThread }) {
  const [selected,       setSelected]       = useState(new Set());
  const [exiting,        setExiting]        = useState({});
  const [presetsOpen,    setPresetsOpen]    = useState(false);
  const [openDropdown,   setOpenDropdown]   = useState(null); // row id with open preset dropdown
  const [savingFor,      setSavingFor]      = useState(null); // row id in "save preset" inline mode
  const [saveName,       setSaveName]       = useState("");

  const active       = queue.filter(i=>!exiting[i.id]);
  const allSelected  = selected.size>0 && selected.size===active.length;
  const someSelected = selected.size>0 && selected.size<active.length;

  const toggleSel = id=>setSelected(p=>{ const n=new Set(p); n.has(id)?n.delete(id):n.add(id); return n; });
  const toggleAll = ()=>allSelected?setSelected(new Set()):setSelected(new Set(active.map(i=>i.id)));

  const exitItem = (id, status) => {
    setExiting(p=>({...p,[id]:status}));
    setSelected(p=>{ const n=new Set(p); n.delete(id); return n; });
    setTimeout(()=>{
      status==="approved"?onApprove(id):onReject(id);
      setExiting(p=>{ const n={...p}; delete n[id]; return n; });
    }, 1100);
  };

  const bulkApprove = ()=>[...selected].forEach(id=>exitItem(id,"approved"));

  const commitSavePreset = (item) => {
    if (!saveName.trim() || presets.length >= 5) return;
    onSavePreset(saveName.trim(), item.message);
    setSavingFor(null);
    setSaveName("");
  };

  return (
    <div>
      {/* ── Header ── */}
      <div className="flex items-start justify-between gap-4 mb-5 flex-wrap">
        <div>
          <h2 className="text-xl font-semibold text-slate-800">SMS Approval Queue</h2>
          <p className="text-sm text-slate-500 mt-0.5">{active.length} message{active.length!==1?"s":""} awaiting review</p>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <button
            onClick={()=>setPresetsOpen(true)}
            className="flex items-center gap-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-lg px-3 py-2 hover:bg-slate-50 hover:border-slate-300 transition-colors"
          >
            <BookMarked className="w-3.5 h-3.5"/>
            Presets
            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${presets.length>0?"bg-blue-100 text-blue-700":"bg-slate-100 text-slate-500"}`}>
              {presets.length}/5
            </span>
          </button>
          <div className="flex items-center gap-2 text-xs text-slate-500 bg-white border border-slate-200 rounded-lg px-3 py-2">
            <Clock className="w-3.5 h-3.5"/> Auto-generated · Not yet sent
          </div>
        </div>
      </div>

      {selected.size>0 && (
        <BulkBar count={selected.size} label={`row${selected.size!==1?"s":""} selected`}
          actionLabel="Bulk Approve" actionIcon={CheckCheck}
          onAction={bulkApprove} onClear={()=>setSelected(new Set())}/>
      )}

      {/* Dropdown backdrop */}
      {openDropdown && <div className="fixed inset-0 z-10" onClick={()=>setOpenDropdown(null)}/>}

      {queue.length===0
        ? <div className="flex flex-col items-center justify-center py-24 bg-white rounded-xl border border-slate-200">
            <div className="w-14 h-14 bg-emerald-50 rounded-full flex items-center justify-center mb-4">
              <CheckCircle className="w-7 h-7 text-emerald-500"/>
            </div>
            <p className="text-base font-semibold text-slate-700">All caught up!</p>
            <p className="text-sm text-slate-400 mt-1">Select clients from the Customer Library to add them here.</p>
          </div>
        : <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <table className="w-full table-fixed">
              <colgroup>
                <col style={{width:48}}/><col style={{width:200}}/><col style={{width:176}}/><col/><col style={{width:96}}/>
              </colgroup>
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/70">
                  <th className="px-4 py-3.5 text-center">
                    <input type="checkbox" checked={allSelected}
                      ref={el=>{if(el)el.indeterminate=someSelected;}}
                      onChange={toggleAll}
                      className="w-4 h-4 rounded border-slate-300 accent-blue-600 cursor-pointer"/>
                  </th>
                  {["Client","Vehicle","Draft Message","Actions"].map(h=>(
                    <th key={h} className="px-4 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-widest">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {queue.map(item=>{
                  const es  = exiting[item.id];
                  const sel = selected.has(item.id);
                  const rc  = es==="approved"?"bg-emerald-50/70 opacity-60 transition-opacity duration-700"
                             :es==="rejected"?"bg-red-50/70 opacity-60 transition-opacity duration-700"
                             :sel?"bg-blue-50/40":"hover:bg-slate-50/60 transition-colors";
                  const isSavingThis = savingFor === item.id;
                  return (
                    <tr key={item.id} className={rc}>
                      <td className="px-4 py-4 text-center align-top">
                        <input type="checkbox" checked={sel} disabled={!!es} onChange={()=>toggleSel(item.id)}
                          className="w-4 h-4 rounded border-slate-300 accent-blue-600 cursor-pointer disabled:opacity-40"/>
                      </td>
                      <td className="px-4 py-4 align-top">
                        <div className="flex items-start gap-2.5">
                          <Avatar name={item.name} size="sm"/>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-800 leading-snug truncate">{item.name}</p>
                            <p className="flex items-center gap-1 text-xs text-slate-500 mt-0.5">
                              <Phone className="w-3 h-3 flex-shrink-0"/>
                              <span className="font-mono">{item.phone}</span>
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-4 align-top">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 w-fit">
                          <Car className="w-3.5 h-3.5 text-slate-400 flex-shrink-0"/>
                          <span className="leading-snug">{item.vehicle}</span>
                        </div>
                      </td>

                      {/* ── Draft Message cell ── */}
                      <td className="px-4 py-4 align-top">
                        <textarea
                          value={item.message}
                          onChange={e=>onMessageChange(item.id,e.target.value)}
                          rows={3} disabled={!!es}
                          className="w-full text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 resize-none leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        />

                        {/* Preset toolbar */}
                        {!es && (
                          <div className="flex items-center justify-between mt-1.5 gap-2 flex-wrap">
                            <span className="text-xs text-slate-400 tabular-nums">{item.message.length} chars</span>

                            <div className="flex items-center gap-1.5">
                              {/* Apply preset dropdown */}
                              {presets.length > 0 && (
                                <div className="relative z-20">
                                  <button
                                    onClick={()=>setOpenDropdown(openDropdown===item.id?null:item.id)}
                                    className="flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700 border border-slate-200 bg-white rounded-lg px-2 py-1 hover:bg-slate-50 transition-colors"
                                  >
                                    <BookMarked className="w-3 h-3"/>
                                    Apply preset
                                    <ChevronDown className="w-3 h-3"/>
                                  </button>
                                  {openDropdown===item.id && (
                                    <div className="absolute right-0 top-full mt-1 w-72 bg-white rounded-xl border border-slate-200 shadow-xl z-30 py-1.5 overflow-hidden">
                                      <p className="px-3 pb-1.5 text-[10px] font-semibold text-slate-400 uppercase tracking-widest border-b border-slate-100">
                                        Select a preset
                                      </p>
                                      {presets.map((p, idx) => (
                                        <button
                                          key={p.id}
                                          onClick={()=>{
                                            const hr = new Date().getHours();
                                            const greeting = hr < 12 ? "Morning" : hr < 18 ? "Afternoon" : "Evening";
                                            const filled = p.text
                                              .replace(/\{GREETING\}/gi, greeting)
                                              .replace(/\{NAME\}/gi, item.name || "")
                                              .replace(/\{VEHICLE\}/gi, item.vehicle || "");
                                            onMessageChange(item.id, filled);
                                            setOpenDropdown(null);
                                          }}
                                          className="w-full text-left px-3 py-2.5 hover:bg-blue-50 transition-colors group/preset"
                                        >
                                          <div className="flex items-start gap-2">
                                            <span className="w-4 h-4 rounded-full bg-slate-100 group-hover/preset:bg-blue-100 text-slate-500 group-hover/preset:text-blue-600 flex items-center justify-center text-[9px] font-bold flex-shrink-0 mt-0.5 transition-colors">
                                              {idx+1}
                                            </span>
                                            <div className="min-w-0">
                                              <p className="text-xs font-semibold text-slate-700 group-hover/preset:text-blue-700 transition-colors truncate">{p.name}</p>
                                              <p className="text-[11px] text-slate-400 line-clamp-1 mt-0.5">{p.text}</p>
                                            </div>
                                          </div>
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )}

                              {/* Save as preset */}
                              {isSavingThis ? (
                                <div className="flex items-center gap-1">
                                  <input
                                    autoFocus
                                    value={saveName}
                                    onChange={e=>setSaveName(e.target.value)}
                                    placeholder="Preset name…"
                                    onKeyDown={e=>{ if(e.key==="Enter") commitSavePreset(item); if(e.key==="Escape") setSavingFor(null); }}
                                    className="text-xs border border-blue-300 rounded-lg px-2 py-1 w-32 focus:outline-none focus:ring-1 focus:ring-blue-400 bg-white"
                                  />
                                  <button
                                    onClick={()=>commitSavePreset(item)}
                                    disabled={!saveName.trim()}
                                    className="text-xs font-semibold text-blue-600 hover:text-blue-800 disabled:opacity-40 transition-colors px-1"
                                  >Save</button>
                                  <button
                                    onClick={()=>setSavingFor(null)}
                                    className="text-xs text-slate-400 hover:text-slate-600 transition-colors"
                                  ><X className="w-3 h-3"/></button>
                                </div>
                              ) : (
                                <button
                                  onClick={()=>{ if(presets.length>=5) return; setSavingFor(item.id); setSaveName(""); }}
                                  disabled={presets.length>=5}
                                  title={presets.length>=5?"Maximum 5 presets reached":"Save this draft as a preset"}
                                  className="flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700 border border-slate-200 bg-white rounded-lg px-2 py-1 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                                >
                                  <CheckCircle className="w-3 h-3"/> Save preset
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-4 align-top">
                        {es==="approved" || sendingIds.has(item.id)
                          ? <span className="flex items-center gap-1 text-xs font-medium text-blue-600 whitespace-nowrap"><Loader2 className="w-3.5 h-3.5 animate-spin"/> Sending…</span>
                          : es==="rejected"
                          ? <span className="flex items-center gap-1 text-xs font-medium text-red-500 whitespace-nowrap"><X className="w-3.5 h-3.5"/> Rejected</span>
                          : <div className="flex items-center gap-1.5">
                              {(() => { const replies = conversations.filter(c=>c.customerId===item.customerId&&c.direction==="inbound"); return replies.length>0 ? (
                                <button onClick={()=>onViewThread&&onViewThread({id:item.customerId,name:item.name,phone:item.phone,vehicle:item.vehicle})} title="View replies"
                                  className="relative w-8 h-8 flex items-center justify-center rounded-lg text-emerald-600 border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 transition-colors">
                                  <MessageSquare className="w-4 h-4"/>
                                  <span className="absolute -top-1 -right-1 w-4 h-4 bg-emerald-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center">{replies.length}</span>
                                </button>
                              ) : null; })()}
                              <button onClick={()=>exitItem(item.id,"approved")} title="Approve & Send"
                                className="w-8 h-8 flex items-center justify-center rounded-lg text-white bg-blue-600 hover:bg-blue-700 shadow-sm transition-colors">
                                <Check className="w-4 h-4"/>
                              </button>
                              <button onClick={()=>exitItem(item.id,"rejected")} title="Reject"
                                className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 border border-slate-200 bg-white hover:bg-red-50 hover:text-red-500 hover:border-red-200 transition-colors">
                                <X className="w-4 h-4"/>
                              </button>
                            </div>
                        }
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
      }

      {/* Presets manager modal */}
      {presetsOpen && (
        <PresetManagerModal
          presets={presets}
          onClose={()=>setPresetsOpen(false)}
          onSave={onSavePreset}
          onDelete={onDeletePreset}
        />
      )}
    </div>
  );
}

// ─── Activity Logs ────────────────────────────────────────────────────────────

function ActivityLogsView({ logs }) {
  const [tab, setTab] = useState("sms");
  const smsLogs  = logs.filter(l=>l.type==="sms");
  const callLogs = logs.filter(l=>l.type==="call");
  const tabs = [
    { id:"sms",  label:"SMS Logs",  Icon:MessageSquare, count:smsLogs.length },
    { id:"call", label:"Call Logs", Icon:Phone,         count:callLogs.length },
  ];
  return (
    <div>
      <div className="mb-5">
        <h2 className="text-xl font-semibold text-slate-800">Activity Logs</h2>
        <p className="text-sm text-slate-500 mt-0.5">History of all SMS and call activity</p>
      </div>
      <div className="flex gap-1 mb-5 bg-slate-100 p-1 rounded-xl w-fit">
        {tabs.map(({id,label,Icon,count})=>(
          <button key={id} onClick={()=>setTab(id)}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all ${tab===id?"bg-white text-slate-800 shadow-sm":"text-slate-500 hover:text-slate-700"}`}>
            <Icon className="w-3.5 h-3.5"/> {label}
            <span className={`text-xs px-1.5 py-0.5 rounded-full font-semibold ${tab===id?"bg-blue-100 text-blue-700":"bg-slate-200 text-slate-500"}`}>{count}</span>
          </button>
        ))}
      </div>
      {tab==="sms"
        ? <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <table className="w-full">
              <thead><tr className="border-b border-slate-100 bg-slate-50/70">
                {["Client","Phone","Message","Date & Time","Status"].map(h=>(
                  <th key={h} className="px-6 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-widest">{h}</th>
                ))}
              </tr></thead>
              <tbody className="divide-y divide-slate-50">
                {smsLogs.map(l=>(
                  <tr key={l.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-6 py-4"><div className="flex items-center gap-3"><Avatar name={l.name} size="sm"/><span className="text-sm font-medium text-slate-700">{l.name}</span></div></td>
                    <td className="px-6 py-4"><span className="text-xs font-mono text-slate-500">{l.phone}</span></td>
                    <td className="px-6 py-4 max-w-xs"><p className="text-xs text-slate-500 truncate">{l.message}</p></td>
                    <td className="px-6 py-4"><span className="text-xs text-slate-400 whitespace-nowrap">{l.datetime}</span></td>
                    <td className="px-6 py-4"><StatusBadge status={l.status}/></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        : <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <table className="w-full">
              <thead><tr className="border-b border-slate-100 bg-slate-50/70">
                {["Client","Phone","Duration","Status","Remarks","Date & Time"].map(h=>(
                  <th key={h} className="px-6 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-widest">{h}</th>
                ))}
              </tr></thead>
              <tbody className="divide-y divide-slate-50">
                {callLogs.map(l=>(
                  <tr key={l.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-6 py-4"><div className="flex items-center gap-3"><Avatar name={l.name} size="sm"/><span className="text-sm font-medium text-slate-700">{l.name}</span></div></td>
                    <td className="px-6 py-4"><span className="text-xs font-mono text-slate-500">{l.phone}</span></td>
                    <td className="px-6 py-4"><span className="text-sm font-mono font-medium text-slate-600 tabular-nums">{l.duration}</span></td>
                    <td className="px-6 py-4"><StatusBadge status={l.status}/></td>
                    <td className="px-6 py-4"><span className="text-xs text-slate-400">{l.remarks||"—"}</span></td>
                    <td className="px-6 py-4"><span className="text-xs text-slate-400 whitespace-nowrap">{l.datetime}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
      }
    </div>
  );
}

// ─── Dashboard ────────────────────────────────────────────────────────────────

function DashboardView({ customers, queueCount, activityLogs, onNavigate }) {
  const smsLogs = activityLogs.filter(l=>l.type==="sms");
  const overdue = customers.filter(c=>daysSince(c.lastPMS)>180);

  const stats = [
    { label:"Overdue PMS",    value:overdue.length,   Icon:AlertTriangle, bg:"bg-red-50",     color:"text-red-500",     nav:"library" },
    { label:"SMS Pending",    value:queueCount,        Icon:MessageSquare, bg:"bg-blue-50",    color:"text-blue-600",    nav:"sms" },
    { label:"SMS Sent Today", value:smsLogs.filter(l=>l.datetime.startsWith("Today")&&l.status==="Sent").length,
                                                       Icon:Check,         bg:"bg-emerald-50", color:"text-emerald-600", nav:"logs" },
    { label:"Total Clients",  value:customers.length,  Icon:Users,         bg:"bg-violet-50",  color:"text-violet-600",  nav:"library" },
  ];

  return (
    <div>
      <div className="mb-6">
        <h2 className="text-xl font-semibold text-slate-800">Overview</h2>
        <p className="text-sm text-slate-500 mt-0.5">Good morning — here's your activity at a glance.</p>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        {stats.map(({label,value,Icon,bg,color,nav})=>(
          <div key={label} onClick={()=>onNavigate(nav)}
            className="bg-white rounded-xl border border-slate-200 p-5 cursor-pointer hover:border-slate-300 hover:shadow-sm transition-all">
            <div className={`w-10 h-10 ${bg} rounded-xl flex items-center justify-center mb-4`}>
              <Icon className={`w-5 h-5 ${color}`}/>
            </div>
            <p className="text-2xl font-bold text-slate-800 tabular-nums">{value}</p>
            <p className="text-xs text-slate-500 mt-1 font-medium">{label}</p>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
            <h3 className="text-sm font-semibold text-slate-700">Clients Overdue for PMS</h3>
            <button onClick={()=>onNavigate("library")} className="text-xs text-blue-600 font-medium hover:text-blue-700 transition-colors">View Library →</button>
          </div>
          <table className="w-full"><tbody className="divide-y divide-slate-50">
            {overdue.slice(0,5).map(c=>(
              <tr key={c.id} className="hover:bg-slate-50/70 transition-colors">
                <td className="px-6 py-3.5">
                  <div className="flex items-center gap-3">
                    <Avatar name={c.name} size="sm"/>
                    <div><p className="text-sm font-medium text-slate-700">{c.name}</p><p className="text-xs text-slate-400">{c.vehicle}</p></div>
                  </div>
                </td>
                <td className="px-6 py-3.5"><PMSBadge lastPMS={c.lastPMS}/></td>
                <td className="px-6 py-3.5 text-right"><span className="text-xs text-slate-400 whitespace-nowrap">{daysSince(c.lastPMS)}d ago</span></td>
              </tr>
            ))}
          </tbody></table>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
            <h3 className="text-sm font-semibold text-slate-700">Recent SMS Activity</h3>
            <button onClick={()=>onNavigate("logs")} className="text-xs text-blue-600 font-medium hover:text-blue-700 transition-colors">View all →</button>
          </div>
          <table className="w-full"><tbody className="divide-y divide-slate-50">
            {smsLogs.slice(0,5).map(l=>(
              <tr key={l.id} className="hover:bg-slate-50/70 transition-colors">
                <td className="px-6 py-3.5"><div className="flex items-center gap-3"><Avatar name={l.name} size="sm"/><span className="text-sm font-medium text-slate-700">{l.name}</span></div></td>
                <td className="px-6 py-3.5"><StatusBadge status={l.status}/></td>
                <td className="px-6 py-3.5 text-right"><span className="text-xs text-slate-400 whitespace-nowrap">{l.datetime}</span></td>
              </tr>
            ))}
          </tbody></table>
        </div>
      </div>
    </div>
  );
}

// ─── Replies Inbox View ────────────────────────────────────────────────────────

function RepliesInboxView({ conversations, customers, onViewThread }) {
  const [search, setSearch] = useState("");

  // Group all conversations by customer/phone, keep only threads that have inbound
  const threads = useMemo(() => {
    const map = new Map();
    conversations.forEach(c => {
      const key = c.customerId || c.phone;
      if (!map.has(key)) map.set(key, { customerId: c.customerId, phone: c.phone, messages: [] });
      map.get(key).messages.push(c);
    });
    return [...map.values()]
      .filter(t => t.messages.some(m => m.direction === "inbound"))
      .map(t => {
        const customer = customers.find(c => c.id === t.customerId);
        const sorted   = [...t.messages].sort((a,b) => new Date(a.createdAt) - new Date(b.createdAt));
        const last     = sorted[sorted.length - 1];
        const unread   = t.messages.filter(m => m.direction === "inbound" && !m._read).length;
        return { key: t.customerId || t.phone, customer, phone: t.phone, messages: sorted, last, unread };
      })
      .sort((a,b) => new Date(b.last.createdAt) - new Date(a.last.createdAt));
  }, [conversations, customers]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(t =>
      (t.customer?.name || "").toLowerCase().includes(q) ||
      (t.phone || "").toLowerCase().includes(q)
    );
  }, [threads, search]);

  const fmtRelative = (iso) => {
    const diff = Date.now() - new Date(iso);
    const mins = Math.floor(diff / 60000);
    if (mins < 1)  return "Just now";
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24)  return `${hrs}h ago`;
    return new Date(iso).toLocaleDateString("en-US", { month:"short", day:"numeric" });
  };

  return (
    <div>
      <div className="flex items-start justify-between gap-4 mb-5 flex-wrap">
        <div>
          <h2 className="text-xl font-semibold text-slate-800">Replies Inbox</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            {threads.length} thread{threads.length!==1?"s":""} · updates in real time
          </p>
        </div>
        <div className="relative">
          <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M17 11A6 6 0 1 1 5 11a6 6 0 0 1 12 0z"/>
          </svg>
          <input type="text" value={search} onChange={e=>setSearch(e.target.value)}
            placeholder="Search name or number…"
            className="pl-9 pr-8 py-2 text-sm rounded-lg border border-slate-200 bg-white text-slate-700 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 w-56"/>
          {search && <button onClick={()=>setSearch("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"><X className="w-3.5 h-3.5"/></button>}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 flex flex-col items-center justify-center py-20 gap-3">
          <div className="w-14 h-14 bg-slate-100 rounded-2xl flex items-center justify-center">
            <MessageSquare className="w-6 h-6 text-slate-400"/>
          </div>
          <p className="text-sm font-medium text-slate-600">{search ? "No matching threads" : "No replies yet"}</p>
          <p className="text-xs text-slate-400">{search ? "Try a different search" : "When customers reply to your SMS, they'll appear here"}</p>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden divide-y divide-slate-100">
          {filtered.map(t => {
            const name = t.customer?.name || t.phone;
            const vehicle = t.customer?.vehicle || "—";
            const inboundCount = t.messages.filter(m => m.direction==="inbound").length;
            return (
              <button key={t.key} onClick={() => onViewThread({ id: t.customerId, name, phone: t.phone, vehicle })}
                className="w-full flex items-center gap-4 px-5 py-4 hover:bg-slate-50 transition-colors text-left">
                <div className="relative flex-shrink-0">
                  <Avatar name={name} size="md"/>
                  {t.unread > 0 && (
                    <span className="absolute -top-1 -right-1 w-4 h-4 bg-emerald-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center">{t.unread}</span>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <p className={`text-sm truncate ${t.unread>0?"font-semibold text-slate-800":"font-medium text-slate-700"}`}>{name}</p>
                    <p className="text-xs text-slate-400 flex-shrink-0">{fmtRelative(t.last.createdAt)}</p>
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-0.5">
                    <p className={`text-xs truncate ${t.unread>0?"text-slate-700":"text-slate-400"}`}>
                      {t.last.direction==="inbound"?"":"You: "}{t.last.message}
                    </p>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      <span className="text-[10px] text-slate-400">{inboundCount} repl{inboundCount!==1?"ies":"y"}</span>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">{t.phone} · {vehicle}</p>
                </div>
                <ArrowRight className="w-4 h-4 text-slate-300 flex-shrink-0"/>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── Thread Modal ─────────────────────────────────────────────────────────────

function ThreadModal({ customer, conversations, onClose }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4 bg-black/40 backdrop-blur-sm" onClick={onClose}>
      <div className="relative w-full max-w-lg bg-white rounded-2xl shadow-2xl flex flex-col max-h-[80vh]" onClick={e=>e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-center gap-3 px-5 py-4 border-b border-slate-100">
          <Avatar name={customer.name} size="sm"/>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-slate-800 truncate">{customer.name}</p>
            <p className="text-xs text-slate-400">{customer.phone} · {customer.vehicle}</p>
          </div>
          <button onClick={onClose} className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors">
            <X className="w-4 h-4"/>
          </button>
        </div>
        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
          {conversations.length === 0
            ? <p className="text-sm text-slate-400 text-center py-8">No messages yet.</p>
            : conversations.map(c => (
              <div key={c.id} className={`flex ${c.direction==="outbound"?"justify-end":"justify-start"}`}>
                <div className={`max-w-[75%] px-4 py-2.5 rounded-2xl text-sm ${
                  c.direction==="outbound"
                    ? "bg-blue-600 text-white rounded-br-sm"
                    : "bg-slate-100 text-slate-800 rounded-bl-sm"
                }`}>
                  <p className="leading-snug">{c.message}</p>
                  <p className={`text-[10px] mt-1 ${c.direction==="outbound"?"text-blue-200":"text-slate-400"}`}>
                    {new Date(c.createdAt).toLocaleString("en-US",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})}
                    {c.direction==="outbound" && <span className="ml-1">{c.status==="sent"?"· Sent":"· Failed"}</span>}
                  </p>
                </div>
              </div>
            ))
          }
        </div>
        {/* Footer note */}
        <div className="px-5 py-3 border-t border-slate-100 bg-slate-50 rounded-b-2xl">
          <p className="text-xs text-slate-400 text-center">Replies received automatically via TextBee · Outbound sent from company phone</p>
        </div>
      </div>
    </div>
  );
}

// ─── Conversation helpers ──────────────────────────────────────────────────────

const mapConversation = (r) => ({
  id: r.id, customerId: r.customer_id, direction: r.direction,
  phone: r.phone, message: r.message, status: r.status,
  createdAt: r.created_at,
});

// ─── Root ─────────────────────────────────────────────────────────────────────

export default function CRODashboard() {
  const { user, signOut }                         = useAuth();
  const [activeView,        setActiveView]        = useState("dashboard");
  const [customers,         setCustomers]         = useState([]);
  const [smsQueue,          setSmsQueue]          = useState([]);
  const [activityLogs,      setActivityLogs]      = useState([]);
  const [callModalCustomer, setCallModalCustomer] = useState(null);
  const [presets,           setPresets]           = useState([]);
  const [conversations,     setConversations]     = useState([]);
  const [threadCustomer,    setThreadCustomer]    = useState(null);
  const [loading,           setLoading]           = useState(true);
  const [sendingIds,        setSendingIds]        = useState(new Set());
  const [missedCallOpen,    setMissedCallOpen]    = useState(false);
  const msgTimers = useRef({});

  // ── Load all data from Supabase on mount ──────────────────────────────────
  useEffect(() => {
    async function load() {
      const [
        { data: cust  },
        { data: queue },
        { data: logs  },
        { data: pres  },
        { data: convs },
      ] = await Promise.all([
        supabase.from("customers")     .select("*").order("last_pms",   { ascending: true,  nullsFirst: false }),
        supabase.from("sms_queue")     .select("*").order("created_at", { ascending: true  }),
        supabase.from("activity_logs") .select("*").order("created_at", { ascending: false }),
        supabase.from("presets")       .select("*").order("created_at", { ascending: true  }),
        supabase.from("conversations") .select("*").order("created_at", { ascending: true  }),
      ]);
      setCustomers      ((cust  || []).map(mapCustomer));
      setSmsQueue       ((queue || []).map(mapQueueItem));
      setActivityLogs   ((logs  || []).map(mapLog));
      setPresets        ((pres  || []).map(mapPreset));
      setConversations  ((convs || []).map(mapConversation));
      setLoading(false);
    }
    load();
  }, []);

  // ── Realtime: new incoming SMS replies ────────────────────────────────────
  useEffect(() => {
    const channel = supabase
      .channel("conversations-realtime")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "conversations" }, (payload) => {
        setConversations(p => [...p, mapConversation(payload.new)]);
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, []);

  const queuedCustomerIds = useMemo(
    () => new Set(smsQueue.map(q => q.customerId)),
    [smsQueue]
  );

  // ── Library → Queue ──────────────────────────────────────────────────────
  const handleMoveToQueue = async (selected) => {
    const rows = selected
      .filter(c => !queuedCustomerIds.has(c.id))
      .map(c => ({
        id: `q_${c.id}_${Date.now()}`, customer_id: c.id,
        name: c.name, phone: c.phone, vehicle: c.vehicle, message: generateDraft(c),
      }));
    if (rows.length > 0) {
      const { data } = await supabase.from("sms_queue").insert(rows).select();
      if (data) setSmsQueue(p => [...p, ...data.map(mapQueueItem)]);
    }
    setActiveView("sms");
  };

  // ── SMS Queue actions ─────────────────────────────────────────────────────
  // Optimistic local update + debounced Supabase sync (avoids write-per-keystroke)
  const handleMessageChange = (id, message) => {
    setSmsQueue(p => p.map(q => q.id === id ? { ...q, message } : q));
    clearTimeout(msgTimers.current[id]);
    msgTimers.current[id] = setTimeout(() => {
      supabase.from("sms_queue").update({ message }).eq("id", id);
    }, 600);
  };

  const handleApprove = async (id) => {
    const item = smsQueue.find(q => q.id === id);
    if (!item) return;

    setSendingIds(s => new Set(s).add(id));
    try {
      // Call Edge Function — sends via TextBee + logs to conversations & activity_logs
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/send-sms`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${session?.access_token}`,
          },
          body: JSON.stringify({
            customerId: item.customerId,
            phone:      item.phone,
            message:    item.message,
            name:       item.name,
            vehicle:    item.vehicle,
          }),
        }
      );
      const result = await res.json();

      if (result.success) {
        // Increment SMS attempt slot on customer
        if (item.customerId) {
          const c = customers.find(x => x.id === item.customerId);
          if (c) {
            const today = todayISO();
            const dbUpd = !c.sms1 ? { sms1: today } : !c.sms2 ? { sms2: today } : !c.sms3 ? { sms3: today } : null;
            if (dbUpd) {
              await supabase.from("customers").update(dbUpd).eq("id", c.id);
              setCustomers(p => p.map(x => x.id === c.id ? { ...x, ...dbUpd } : x));
            }
          }
        }
        // Refresh activity logs from DB (Edge Function inserted it)
        const { data: newLogs } = await supabase.from("activity_logs").select("*").order("created_at", { ascending: false }).limit(50);
        if (newLogs) setActivityLogs(newLogs.map(mapLog));
      } else {
        // Fallback: alert agent that send failed but still allow removal
        alert(`SMS send failed: ${result.error || "Unknown error"}. Check TextBee app is running on the phone.`);
      }
    } catch (err) {
      alert(`SMS send error: ${err.message}. Check TextBee app is running on the phone.`);
    } finally {
      setSendingIds(s => { const n = new Set(s); n.delete(id); return n; });
    }

    await supabase.from("sms_queue").delete().eq("id", id);
    setSmsQueue(p => p.filter(q => q.id !== id));
  };

  const handleReject = async (id) => {
    await supabase.from("sms_queue").delete().eq("id", id);
    setSmsQueue(p => p.filter(q => q.id !== id));
  };

  // ── Log Call ──────────────────────────────────────────────────────────────
  const handleLogCall = async (customerId, contacted, remarks) => {
    const customer  = customers.find(c => c.id === customerId);
    const today     = todayISO();
    const c         = customer;
    const dbUpd     = {};
    const localUpd  = {};

    if      (!c.call1) { dbUpd.call1 = today; localUpd.call1 = today; }
    else if (!c.call2) { dbUpd.call2 = today; localUpd.call2 = today; }
    else if (!c.call3) { dbUpd.call3 = today; localUpd.call3 = today; }

    if (contacted) {
      dbUpd.contacted = true; localUpd.contacted = true;
    } else {
      dbUpd.uncontacted_remarks    = remarks;
      localUpd.uncontactedRemarks  = remarks;
    }

    await supabase.from("customers").update(dbUpd).eq("id", customerId);
    setCustomers(p => p.map(x => x.id === customerId ? { ...x, ...localUpd } : x));

    const logRow = {
      id: `call_${Date.now()}`, type: "call",
      name: customer?.name || "Unknown", phone: customer?.phone || "—",
      duration: "—",
      status: contacted ? "Completed" : (remarks === "Voicemail" ? "Voicemail" : "No Answer"),
      remarks: remarks || "", datetime: `Today, ${fmtTime()}`,
    };
    await supabase.from("activity_logs").insert(logRow);
    setActivityLogs(p => [mapLog(logRow), ...p]);
  };

  // ── Import ────────────────────────────────────────────────────────────────
  const handleImport = async (newRows) => {
    const rows = newRows.map(toDbCustomer);
    const { data, error } = await supabase.from("customers").insert(rows).select();
    if (error) throw new Error(error.message);
    if (data) setCustomers(p => [...p, ...data.map(mapCustomer)]);
  };

  // ── Presets ───────────────────────────────────────────────────────────────
  const handleSavePreset = async (name, text) => {
    if (presets.length >= 5) return;
    const row = { id: `pr_${Date.now()}`, name, text };
    const { data } = await supabase.from("presets").insert(row).select().single();
    setPresets(p => [...p, data ? mapPreset(data) : row]);
  };

  const handleDeletePreset = async (id) => {
    await supabase.from("presets").delete().eq("id", id);
    setPresets(p => p.filter(pr => pr.id !== id));
  };

  // ── Missed call: update customer + send booking-link SMS ──────────────────
  const handleMissedCall = async (phone, customer) => {
    const { data: { session } } = await supabase.auth.getSession();

    if (customer) {
      const today  = todayISO();
      const update = { missed_call_at: new Date().toISOString() };
      if (!customer.call1)      update.call1 = today;
      else if (!customer.call2) update.call2 = today;
      else                      update.call3 = today;
      await supabase.from("customers").update(update).eq("id", customer.id);
      setCustomers(p => p.map(c => c.id === customer.id ? { ...c, ...update } : c));
    }

    const firstName  = customer ? ` ${customer.name.split(" ")[0]}` : "";
    const bookingUrl = `${window.location.origin}/book?ref=${encodeURIComponent(phone)}`;
    const message    =
      `Hi${firstName}! Sorry we missed your call at Freeway Motor Sales. ` +
      `Book a time with us here: ${bookingUrl} — reply STOP to opt out`;

    const res = await fetch(
      `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/send-sms`,
      {
        method:  "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${session?.access_token}` },
        body:    JSON.stringify({ customerId: customer?.id ?? null, phone, message, name: customer?.name ?? "Valued Customer", vehicle: "" }),
      }
    );
    if (!res.ok) throw new Error("SMS send failed — check TextBee is running");

    const logRow = {
      id:       `missed_${Date.now()}`,
      type:     "sms",
      name:     customer?.name ?? "Unknown",
      phone,
      message,
      status:   "Missed Call SMS",
      remarks:  customer ? `Customer found (ID: ${customer.id})` : "No matching customer record",
      datetime: new Date().toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
    };
    await supabase.from("activity_logs").insert(logRow);
    setActivityLogs(p => [mapLog(logRow), ...p]);
  };

  // ── Derived (must be before any early return) ─────────────────────────────
  const todayLabel     = new Date().toLocaleDateString("en-US", { weekday:"long", year:"numeric", month:"long", day:"numeric" });
  const username       = user?.user_metadata?.username || user?.email?.split("@")[0] || "CRO";
  const inboundReplies = useMemo(() => conversations.filter(c => c.direction === "inbound"), [conversations]);
  const unreadCount    = useMemo(() => inboundReplies.filter(c => !c._read).length, [inboundReplies]);

  const handleOpenReplies = () => {
    setConversations(p => p.map(c => c.direction === "inbound" ? { ...c, _read: true } : c));
    setActiveView("replies");
  };

  // ── Loading screen ────────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-50" style={{ fontFamily:"'Inter','Helvetica Neue',Arial,sans-serif" }}>
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-[3px] border-blue-600 border-t-transparent rounded-full animate-spin"/>
          <p className="text-sm font-medium text-slate-500">Loading dashboard…</p>
        </div>
      </div>
    );
  }

  const NAV = [
    { id:"dashboard",   label:"Dashboard",        Icon:LayoutDashboard },
    { id:"library",     label:"Customer Library", Icon:Users },
    { id:"sms",         label:"SMS Queue",        Icon:MessageSquare, badge:smsQueue.length },
    { id:"replies",     label:"Replies",          Icon:MessageSquare, badge:unreadCount, onSelect: handleOpenReplies },
    { id:"logs",        label:"Activity Logs",    Icon:History },
    { id:"upload",      label:"Upload Data",      Icon:Upload },
    { id:"missedcall",  label:"Missed Call",      Icon:PhoneMissed,   onSelect: () => setMissedCallOpen(true) },
  ];

  const TITLES = {
    dashboard:"Dashboard", library:"Customer Library",
    sms:"SMS Approval Queue", replies:"Replies Inbox", logs:"Activity Logs", upload:"Import Data",
    missedcall:"Missed Call",
  };

  return (
    <div className="flex h-screen bg-slate-50 overflow-hidden" style={{ fontFamily:"'Inter','Helvetica Neue',Arial,sans-serif" }}>

      {/* ── Sidebar ── */}
      <aside className="w-60 flex-shrink-0 bg-slate-900 flex flex-col">
        <div className="px-5 py-5 border-b border-white/5">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 bg-blue-600 rounded-lg flex items-center justify-center flex-shrink-0">
              <Car className="w-4 h-4 text-white"/>
            </div>
            <div>
              <p className="text-sm font-semibold text-white leading-tight">AutoDesk CRM</p>
              <p className="text-xs text-slate-400">Service Department</p>
            </div>
          </div>
        </div>
        <nav className="flex-1 px-3 py-4 space-y-0.5">
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-widest px-3 pb-2">Workspace</p>
          {NAV.map(({id,label,Icon,badge,onSelect})=>{
            const active = activeView===id;
            const icons = { dashboard:LayoutDashboard, library:Users, sms:MessageSquare, replies:MessageSquare, logs:History, upload:Upload, missedcall:PhoneMissed };
            const NavIcon = icons[id] || Icon;
            return (
              <button key={id} onClick={()=>onSelect ? onSelect() : setActiveView(id)}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors text-left ${active?"bg-blue-600 text-white shadow-sm":"text-slate-400 hover:text-slate-100 hover:bg-white/5"}`}>
                <div className="flex items-center gap-3">
                  <NavIcon className="w-4 h-4 flex-shrink-0"/>
                  {label}
                  {id==="replies" && <span className="text-[10px] font-semibold bg-emerald-500/20 text-emerald-400 px-1.5 py-0.5 rounded-full leading-none">LIVE</span>}
                </div>
                {badge>0 && (
                  <span className={`text-xs font-bold min-w-[20px] h-5 px-1.5 flex items-center justify-center rounded-full ${active?"bg-blue-500 text-white":id==="replies"?"bg-emerald-500 text-white":"bg-blue-600 text-white"}`}>
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
        <div className="px-3 py-4 border-t border-white/5 space-y-0.5">
          <button className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-slate-400 hover:text-slate-100 hover:bg-white/5 transition-colors">
            <Settings className="w-4 h-4"/> Settings
          </button>
          <button
            onClick={signOut}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-slate-400 hover:text-red-400 hover:bg-white/5 transition-colors"
          >
            <LogOut className="w-4 h-4"/> Sign Out
          </button>
        </div>
      </aside>

      {/* ── Main ── */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <header className="flex-shrink-0 bg-white border-b border-slate-200 px-8 py-4 flex items-center justify-between">
          <div>
            <h1 className="text-lg font-semibold text-slate-800">{TITLES[activeView]}</h1>
            <p className="text-xs text-slate-400 mt-0.5">{todayLabel}</p>
          </div>
          <div className="flex items-center gap-2">
            <button className="relative w-9 h-9 flex items-center justify-center text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors">
              <Bell className="w-[18px] h-[18px]"/>
              {smsQueue.length>0 && <span className="absolute top-1.5 right-1.5 w-2 h-2 bg-red-500 rounded-full ring-2 ring-white"/>}
            </button>
            <div className="flex items-center gap-2.5 pl-3 ml-1 border-l border-slate-200">
              <div className="w-8 h-8 rounded-full bg-blue-600 flex items-center justify-center flex-shrink-0">
                <User className="w-4 h-4 text-white"/>
              </div>
              <div className="leading-tight">
                <p className="text-xs font-semibold text-slate-700 capitalize">{username}</p>
                <p className="text-xs text-slate-400">CRO · Service Dept.</p>
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-8 py-7">
          {activeView==="dashboard" && (
            <DashboardView customers={customers} queueCount={smsQueue.length} activityLogs={activityLogs} onNavigate={setActiveView}/>
          )}
          {activeView==="library" && (
            <CustomerLibraryView customers={customers} queuedCustomerIds={queuedCustomerIds}
              onMoveToQueue={handleMoveToQueue} onLogCall={setCallModalCustomer}/>
          )}
          {activeView==="sms" && (
            <SMSQueueView queue={smsQueue} onMessageChange={handleMessageChange}
              onApprove={handleApprove} onReject={handleReject}
              presets={presets} onSavePreset={handleSavePreset} onDeletePreset={handleDeletePreset}
              sendingIds={sendingIds} conversations={conversations} onViewThread={setThreadCustomer}/>
          )}
          {activeView==="replies" && (
            <RepliesInboxView
              conversations={conversations}
              customers={customers}
              onViewThread={setThreadCustomer}/>
          )}
          {activeView==="logs"   && <ActivityLogsView logs={activityLogs}/>}
          {activeView==="upload" && <DataImporterView customers={customers} onImport={handleImport}/>}
        </main>
      </div>

      {missedCallOpen && (
        <MissedCallModal
          customers={customers}
          onClose={() => setMissedCallOpen(false)}
          onSend={handleMissedCall}
        />
      )}

      {callModalCustomer && (
        <LogCallModal
          customer={callModalCustomer}
          onClose={()=>setCallModalCustomer(null)}
          onSubmit={handleLogCall}
        />
      )}

      {threadCustomer && (
        <ThreadModal
          customer={threadCustomer}
          conversations={conversations.filter(c =>
            threadCustomer.id ? c.customerId === threadCustomer.id : c.phone === threadCustomer.phone
          )}
          onClose={()=>setThreadCustomer(null)}
        />
      )}
    </div>
  );
}
