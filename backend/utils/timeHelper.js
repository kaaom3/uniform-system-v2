const SystemSettings = require('../models/SystemSettings');

function getBangkokParts(date = new Date()) {
    const d = date instanceof Date ? date : new Date(date);
    const fmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Bangkok',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23'
    });
    const parts = {};
    for (const p of fmt.formatToParts(d)) {
        if (p.type !== 'literal') parts[p.type] = p.value;
    }
    const hour = parseInt(parts.hour, 10);
    const minute = parseInt(parts.minute, 10);
    const dateStr = `${parts.year}-${parts.month}-${parts.day}`;
    const monthKey = `${parts.year}-${parts.month}`;
    const timeStr = `${parts.hour}:${parts.minute}`;
    return {
        year: parseInt(parts.year, 10),
        month: parseInt(parts.month, 10),
        day: parseInt(parts.day, 10),
        hour,
        minute,
        totalMinutes: hour * 60 + minute,
        dateStr,
        monthKey,
        timeStr
    };
}

function parseBangkokDateStr(dateInput) {
    if (!dateInput) return '';
    if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput.trim())) {
        return dateInput.trim();
    }
    if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(dateInput.trim())) {
        const d = new Date(dateInput);
        if (!Number.isNaN(d.getTime())) return getBangkokParts(d).dateStr;
    }
    const d = new Date(dateInput);
    if (Number.isNaN(d.getTime())) return '';
    return getBangkokParts(d).dateStr;
}

function getBangkokMonthKey(dateInput) {
    const ds = parseBangkokDateStr(dateInput);
    return ds ? ds.slice(0, 7) : '';
}

function addDaysToDateStr(dateStr, days) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + days));
    return dt.toISOString().slice(0, 10);
}

function diffCalendarDays(fromDateStr, toDateStr) {
    const [y1, m1, d1] = fromDateStr.split('-').map(Number);
    const [y2, m2, d2] = toDateStr.split('-').map(Number);
    const utc1 = Date.UTC(y1, m1 - 1, d1);
    const utc2 = Date.UTC(y2, m2 - 1, d2);
    return Math.round((utc2 - utc1) / (1000 * 60 * 60 * 24));
}

function toBangkokStorageDate(dateStr) {
    return new Date(`${dateStr}T12:00:00+07:00`);
}

function parseTimeToMinutes(timeStr, fallbackMinutes) {
    if (!timeStr || typeof timeStr !== 'string') return fallbackMinutes;
    const match = timeStr.trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!match) return fallbackMinutes;
    const h = parseInt(match[1], 10);
    const m = parseInt(match[2], 10);
    if (h < 0 || h > 23 || m < 0 || m > 59) return fallbackMinutes;
    return h * 60 + m;
}

function isWithinTimeRange(currentMinutes, openTime = '08:00', closeTime = '17:00') {
    const openMin = parseTimeToMinutes(openTime, 8 * 60);
    const closeMin = parseTimeToMinutes(closeTime, 17 * 60);
    if (openMin <= closeMin) {
        return currentMinutes >= openMin && currentMinutes <= closeMin;
    }
    return currentMinutes >= openMin || currentMinutes <= closeMin;
}

async function getOrCreateSystemSettings() {
    let settings = await SystemSettings.findOne({ key: 'global' });
    if (!settings) {
        settings = await SystemSettings.create({ key: 'global' });
    }
    return settings;
}

module.exports = {
    getBangkokParts,
    parseBangkokDateStr,
    getBangkokMonthKey,
    addDaysToDateStr,
    diffCalendarDays,
    toBangkokStorageDate,
    isWithinTimeRange,
    getOrCreateSystemSettings
};
