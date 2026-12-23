/**
 * Branch open/closed hours evaluator (with Split Shifts, Holiday/Special Hours Overrides,
 * First-Order Shift Buffers, Pre-Order While Closed, and 15-minute Scheduled Pickup Slots).
 */

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_LABELS = { sun: 'Sun', mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat' };

const DEFAULT_WEEKLY_HOURS = {
  sun: { closed: false, shifts: [{ open: '11:00', close: '22:00' }] },
  mon: { closed: false, shifts: [{ open: '11:00', close: '22:00' }] },
  tue: { closed: false, shifts: [{ open: '11:00', close: '22:00' }] },
  wed: { closed: false, shifts: [{ open: '11:00', close: '22:00' }] },
  thu: { closed: false, shifts: [{ open: '11:00', close: '22:00' }] },
  fri: { closed: false, shifts: [{ open: '11:00', close: '23:00' }] },
  sat: { closed: false, shifts: [{ open: '11:00', close: '23:00' }] },
};

const TIME_RE = /^\d{2}:\d{2}$/;

function normalizeDayEntry(entry, fallback) {
  if (!entry || typeof entry !== 'object') return { closed: false, shifts: [...fallback.shifts] };
  const closed = Boolean(entry.closed);
  let shifts = [];
  if (Array.isArray(entry.shifts) && entry.shifts.length) {
    shifts = entry.shifts
      .filter((s) => s && TIME_RE.test(s.open || '') && TIME_RE.test(s.close || ''))
      .map((s) => ({ open: s.open, close: s.close }));
  } else if (TIME_RE.test(entry.open || '') && TIME_RE.test(entry.close || '')) {
    shifts = [{ open: entry.open, close: entry.close }];
    if (TIME_RE.test(entry.open2 || '') && TIME_RE.test(entry.close2 || '')) {
      shifts.push({ open: entry.open2, close: entry.close2 });
    }
  }
  if (!shifts.length) shifts = [...fallback.shifts];
  shifts.sort((a, b) => toMinutes(a.open) - toMinutes(b.open));
  return {
    closed,
    shifts,
    // Keep open/close for legacy UI/consumers
    open: shifts[0].open,
    close: shifts[shifts.length - 1].close,
  };
}

function parseWeeklyHours(raw) {
  if (!raw) return JSON.parse(JSON.stringify(DEFAULT_WEEKLY_HOURS));
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const out = {};
    for (const k of DAY_KEYS) {
      out[k] = normalizeDayEntry(parsed?.[k], DEFAULT_WEEKLY_HOURS[k]);
    }
    return out;
  } catch {
    return JSON.parse(JSON.stringify(DEFAULT_WEEKLY_HOURS));
  }
}

function parseSpecialHours(raw) {
  if (!raw) return [];
  try {
    const arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((x) => x && /^\d{4}-\d{2}-\d{2}$/.test(String(x.date || '')))
      .map((x) => ({
        date: String(x.date),
        label: String(x.label || '').trim().slice(0, 80),
        closed: Boolean(x.closed),
        shifts: Array.isArray(x.shifts) && x.shifts.length
          ? x.shifts.filter((s) => s && TIME_RE.test(s.open || '') && TIME_RE.test(s.close || ''))
          : (TIME_RE.test(x.open || '') && TIME_RE.test(x.close || '') ? [{ open: x.open, close: x.close }] : []),
      }));
  } catch {
    return [];
  }
}

function getLocalClock(date, timeZone) {
  let tz = timeZone || 'America/Toronto';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(date);
  } catch {
    tz = 'America/Toronto';
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const map = {};
  for (const p of parts) map[p.type] = p.value;
  const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const hour = map.hour === '24' ? 0 : parseInt(map.hour, 10);
  const minute = parseInt(map.minute, 10);
  return {
    dayIndex: weekdayMap[map.weekday] ?? date.getDay(),
    dayKey: DAY_KEYS[weekdayMap[map.weekday] ?? date.getDay()],
    dateStr: `${map.year}-${map.month}-${map.day}`,
    minutesFromMidnight: hour * 60 + minute,
    timeZone: tz,
  };
}

function toMinutes(hhmm) {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function formatTime12(mins) {
  const total = ((mins % 1440) + 1440) % 1440;
  const h24 = Math.floor(total / 60);
  const m = total % 60;
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 || 12;
  return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
}

function toSlotIso(dateStr, mins) {
  const h = String(Math.floor(mins / 60)).padStart(2, '0');
  const m = String(mins % 60).padStart(2, '0');
  return `${dateStr} ${h}:${m}:00`;
}

function addDays(dateStr, days) {
  const [y, mo, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function getEffectiveDayConfig(dateStr, dayKey, hours, specialMap) {
  if (specialMap.has(dateStr)) {
    const sp = specialMap.get(dateStr);
    return { closed: Boolean(sp.closed || !sp.shifts.length), shifts: sp.shifts || [], specialLabel: sp.label || '' };
  }
  const regular = hours[dayKey];
  return {
    closed: !regular || Boolean(regular.closed) || !regular.shifts?.length,
    shifts: regular?.shifts || [],
    specialLabel: '',
  };
}

function evaluateOpenStatus(branch, now = new Date()) {
  const hours = parseWeeklyHours(branch?.weekly_hours_json);
  const specials = parseSpecialHours(branch?.special_hours_json);
  const specialMap = new Map(specials.map((s) => [s.date, s]));
  const clock = getLocalClock(now, branch?.timezone);
  const todayCfg = getEffectiveDayConfig(clock.dateStr, clock.dayKey, hours, specialMap);
  const enforce = Boolean(Number(branch?.enforce_hours));
  const bufferMins = Math.max(0, Math.min(120, Number(branch?.first_order_buffer_mins ?? 15)));

  let isOpenNow = true;
  if (enforce) {
    if (todayCfg.closed) {
      isOpenNow = false;
    } else {
      isOpenNow = todayCfg.shifts.some((sh) => {
        const openM = toMinutes(sh.open);
        const closeM = toMinutes(sh.close);
        if (closeM > openM) {
          return clock.minutesFromMidnight >= openM && clock.minutesFromMidnight < closeM;
        }
        return clock.minutesFromMidnight >= openM || clock.minutesFromMidnight < closeM;
      });
    }
  }

  let nextOpenLabel = null;
  if (!isOpenNow) {
    for (let offset = 0; offset < 7; offset++) {
      const dateStr = addDays(clock.dateStr, offset);
      const dk = DAY_KEYS[(clock.dayIndex + offset) % 7];
      const cfg = getEffectiveDayConfig(dateStr, dk, hours, specialMap);
      if (cfg.closed || !cfg.shifts.length) continue;

      for (const sh of cfg.shifts) {
        const openM = toMinutes(sh.open);
        const firstPickupM = openM + bufferMins;
        if (offset === 0 && clock.minutesFromMidnight < openM) {
          nextOpenLabel = `Today at ${formatTime12(firstPickupM)}`;
          break;
        }
        if (offset > 0) {
          nextOpenLabel = `${offset === 1 ? 'Tomorrow' : DAY_LABELS[dk]} at ${formatTime12(firstPickupM)}`;
          break;
        }
      }
      if (nextOpenLabel) break;
    }
  }

  return { hours, specialMap, clock, enforce, isOpenNow, nextOpenLabel, bufferMins, todaySpecialLabel: todayCfg.specialLabel };
}

function buildPickupSlots(branch, slotCountsMap = new Map(), now = new Date()) {
  const allowOrderAhead = branch?.allow_order_ahead === undefined ? true : Boolean(Number(branch.allow_order_ahead));
  if (!allowOrderAhead) return [];

  const { hours, specialMap, clock, bufferMins } = evaluateOpenStatus(branch, now);
  const defaultPrep = Math.max(5, Number(branch?.default_prep_minutes || 20));
  const busyExtra = Math.max(0, Number(branch?.busy_extra_minutes || 0));
  const prepMinutes = defaultPrep + busyExtra;
  const maxPerSlot = Math.max(0, Number(branch?.max_orders_per_slot || 0));
  const slots = [];

  for (let dayOffset = 0; dayOffset <= 1; dayOffset++) {
    const dateStr = addDays(clock.dateStr, dayOffset);
    const dk = DAY_KEYS[(clock.dayIndex + dayOffset) % 7];
    const cfg = getEffectiveDayConfig(dateStr, dk, hours, specialMap);
    if (cfg.closed || !cfg.shifts.length) continue;

    for (const sh of cfg.shifts) {
      const openM = toMinutes(sh.open);
      const closeM = toMinutes(sh.close);
      const effectiveClose = closeM > openM ? closeM : 1440;
      // First pickup of every shift respects `first_order_buffer_mins` (e.g. 11:00 open + 15m = 11:15)
      const shiftFirstPickup = openM + bufferMins;
      const earliest = dayOffset === 0
        ? Math.max(shiftFirstPickup, Math.ceil((clock.minutesFromMidnight + prepMinutes) / 15) * 15)
        : shiftFirstPickup;

      for (let m = earliest; m <= effectiveClose - 15; m += 15) {
        const value = toSlotIso(dateStr, m);
        const count = Number(slotCountsMap.get(value) || 0);
        const isFull = maxPerSlot > 0 && count >= maxPerSlot;
        if (!isFull) {
          slots.push({
            value,
            label: `${dayOffset === 0 ? 'Today' : 'Tomorrow'} ${formatTime12(m)}`,
            orders_count: count,
          });
        }
        if (slots.length >= 48) return slots;
      }
    }
  }

  return slots;
}

async function getBranchAvailability(branch, site = {}, db = null, now = new Date()) {
  if (!branch) {
    return {
      is_open_now: false,
      is_paused: true,
      pause_reason: 'Branch unavailable',
      pause_until: null,
      tablet_online: false,
      last_tablet_heartbeat_at: null,
      prep_minutes: 20,
      default_prep_minutes: 20,
      busy_extra_minutes: 0,
      first_order_buffer_mins: 15,
      allow_order_ahead: true,
      allow_preorder_when_closed: true,
      enforce_hours: false,
      max_orders_per_slot: 0,
      fallback_phone: site?.footer_phone || '',
      next_open_label: null,
      pickup_slots: [],
    };
  }

  const pauseUntilDate = branch.pause_until ? new Date(branch.pause_until) : null;
  const pauseExpired = pauseUntilDate && pauseUntilDate.getTime() <= now.getTime();
  const isPaused = Boolean(Number(branch.ordering_paused)) && !pauseExpired;

  const thresholdMins = Math.max(1, Number(branch.tablet_offline_threshold_mins || 3));
  const lastHb = branch.last_tablet_heartbeat_at ? new Date(branch.last_tablet_heartbeat_at) : null;
  const tabletOnline = Boolean(lastHb && (now.getTime() - lastHb.getTime()) <= thresholdMins * 60 * 1000);

  const { enforce, isOpenNow, nextOpenLabel, bufferMins, todaySpecialLabel } = evaluateOpenStatus(branch, now);
  const defaultPrep = Math.max(5, Number(branch.default_prep_minutes || 20));
  const busyExtra = Math.max(0, Number(branch.busy_extra_minutes || 0));
  const maxPerSlot = Math.max(0, Number(branch.max_orders_per_slot || 0));
  const allowOrderAhead = branch.allow_order_ahead === undefined ? true : Boolean(Number(branch.allow_order_ahead));
  const allowPreorderWhenClosed = branch.allow_preorder_when_closed === undefined ? true : Boolean(Number(branch.allow_preorder_when_closed));

  const slotCountsMap = new Map();
  if (db && maxPerSlot > 0) {
    try {
      const [rows] = await db.query(
        `SELECT DATE_FORMAT(scheduled_pickup_at, '%Y-%m-%d %H:%i:00') AS slot_key, COUNT(*) AS cnt
         FROM orders
         WHERE branch_id = ?
           AND scheduled_pickup_at IS NOT NULL
           AND status NOT IN ('canceled', 'rejected')
           AND scheduled_pickup_at >= NOW() - INTERVAL 1 HOUR
         GROUP BY slot_key`,
        [branch.id]
      );
      for (const r of rows) slotCountsMap.set(r.slot_key, Number(r.cnt || 0));
    } catch {
      // ignore if column not yet migrated
    }
  }

  const pickupSlots = buildPickupSlots(branch, slotCountsMap, now);

  return {
    branch_id: branch.id,
    branch_name: branch.name,
    is_open_now: isOpenNow,
    is_paused: isPaused,
    pause_reason: isPaused ? (branch.pause_reason || 'Temporarily paused for online orders') : null,
    pause_until: isPaused && pauseUntilDate ? pauseUntilDate.toISOString() : null,
    tablet_online: tabletOnline,
    last_tablet_heartbeat_at: lastHb ? lastHb.toISOString() : null,
    prep_minutes: defaultPrep + busyExtra,
    default_prep_minutes: defaultPrep,
    busy_extra_minutes: busyExtra,
    first_order_buffer_mins: bufferMins,
    allow_order_ahead: allowOrderAhead,
    allow_preorder_when_closed: allowPreorderWhenClosed,
    enforce_hours: enforce,
    max_orders_per_slot: maxPerSlot,
    fallback_phone: branch.phone || site?.footer_phone || '',
    next_open_label: nextOpenLabel,
    today_special_label: todaySpecialLabel || null,
    pickup_slots: pickupSlots,
  };
}

module.exports = {
  DAY_KEYS,
  DAY_LABELS,
  DEFAULT_WEEKLY_HOURS,
  parseWeeklyHours,
  parseSpecialHours,
  getLocalClock,
  evaluateOpenStatus,
  buildPickupSlots,
  getBranchAvailability,
};
