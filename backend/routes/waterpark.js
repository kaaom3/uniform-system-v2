const express = require('express');
const router = express.Router();
const User = require('../models/User');
const WaterparkRelative = require('../models/WaterparkRelative');
const WaterparkBooking = require('../models/WaterparkBooking');

const cron = require('node-cron');
const nodemailer = require('nodemailer');
const PDFDocument = require('pdfkit');
const https = require('https');
const path = require('path'); 
const fs = require('fs');     
const jwt = require('jsonwebtoken');
const { decrypt, maskIdCard } = require('../utils/crypto');
const { escapeRegex, getJwtSecret, requireAuth, requireAdmin, isWaterparkApprover } = require('../utils/auth');
const {
    getBangkokParts,
    parseBangkokDateStr,
    getBangkokMonthKey,
    addDaysToDateStr,
    diffCalendarDays,
    toBangkokStorageDate,
    isWithinTimeRange,
    getOrCreateSystemSettings
} = require('../utils/timeHelper');

function getBangkokDayBounds(dateStr) {
    return {
        start: new Date(`${dateStr}T00:00:00+07:00`),
        end: new Date(`${dateStr}T23:59:59.999+07:00`)
    };
}

function getBangkokMonthBounds(monthKey) {
    const [yStr, mStr] = String(monthKey).split('-');
    const y = parseInt(yStr, 10);
    const m = parseInt(mStr, 10);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const mm = String(m).padStart(2, '0');
    const dd = String(lastDay).padStart(2, '0');
    return {
        start: new Date(`${y}-${mm}-01T00:00:00+07:00`),
        end: new Date(`${y}-${mm}-${dd}T23:59:59.999+07:00`)
    };
}

// นำเข้าไลบรารี googleapis
const { google } = require('googleapis');
const OAuth2 = google.auth.OAuth2;

const tierMaxFree = {
    'Tier1_Staff': 4,
    'Tier2_Asst': 5,
    'Tier2_Manager': 5,
    'Tier3_Director': 999999,
    'Tier5_VIP': 999999
};

function formatThaiShortDate(dateStr) {
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr || '';
    const [y, m, d] = dateStr.split('-').map(Number);
    const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
    return `${d} ${months[m - 1] || ''} ${y + 543}`;
}

async function validateBookingRulesAndSettings(visitDateInput) {
    const settings = await getOrCreateSystemSettings();
    if (settings.wpBookingEnabled === false) {
        const err = new Error('เมนูจองสิทธิ์เข้าสวนน้ำปิดให้บริการชั่วคราว');
        err.statusCode = 403;
        throw err;
    }

    const now = getBangkokParts();
    if (settings.bookingHoursEnabled !== false) {
        const openTime = settings.bookingOpenTime || '08:00';
        const closeTime = settings.bookingCloseTime || '17:00';
        if (!isWithinTimeRange(now.totalMinutes, openTime, closeTime)) {
            const err = new Error(`ระบบเปิดให้จองสิทธิ์ได้ตั้งแต่เวลา ${openTime}–${closeTime} น. เท่านั้น (เวลาปัจจุบัน ${now.timeStr} น.)`);
            err.statusCode = 403;
            throw err;
        }
    }

    const visitDateStr = parseBangkokDateStr(visitDateInput);
    if (!visitDateStr) {
        const err = new Error('กรุณาระบุวันที่เข้าใช้บริการให้ถูกต้อง');
        err.statusCode = 400;
        throw err;
    }

    const diffDays = diffCalendarDays(now.dateStr, visitDateStr);
    if (diffDays <= 0) {
        const err = new Error('ไม่สามารถจองวันที่ผ่านมาแล้วหรือวันเดียวกันได้ กรุณาจองล่วงหน้าอย่างน้อย 1 วัน');
        err.statusCode = 400;
        throw err;
    }

    if (now.totalMinutes >= 12 * 60 && diffDays < 2) {
        const earliestDateStr = addDaysToDateStr(now.dateStr, 2);
        const err = new Error(`เนื่องจากเลยเวลา 12.00 น. แล้ว ไม่สามารถจองใช้สิทธิ์สำหรับวันถัดไปได้ กรุณาจองล่วงหน้าอย่างน้อย 2 วัน (ตั้งแต่วันที่ ${formatThaiShortDate(earliestDateStr)} เป็นต้นไป)`);
        err.statusCode = 400;
        throw err;
    }

    if (diffDays > 30) {
        const err = new Error('สามารถจองล่วงหน้าได้ไม่เกิน 30 วัน นับจากวันที่ทำรายการจอง');
        err.statusCode = 400;
        throw err;
    }

    return {
        settings,
        now,
        visitDateStr,
        monthKey: visitDateStr.slice(0, 7),
        diffDays,
        storageVisitDate: toBangkokStorageDate(visitDateStr)
    };
}

async function computeMonthlyFreeUsage(username, excludeBookingId = null) {
    const query = {
        username,
        status: { $in: ['Pending_Head', 'Pending_HR', 'Approved'] }
    };
    if (excludeBookingId) {
        query._id = { $ne: excludeBookingId };
    }
    const activeBookings = await WaterparkBooking.find(query).lean();
    const freeUsedByMonth = {};
    for (const b of activeBookings) {
        const mKey = getBangkokMonthKey(b.visitDate);
        if (!mKey) continue;
        let count = 0;
        if (typeof b.totalFreeGuestsUsed === 'number') {
            count = b.totalFreeGuestsUsed;
        } else if (Array.isArray(b.guests)) {
            count = b.guests.filter(g => g.ticketType === 'FREE').length;
        }
        freeUsedByMonth[mKey] = (freeUsedByMonth[mKey] || 0) + count;
    }
    return freeUsedByMonth;
}

function getHeadManagedDepartments(userDoc) {
    if (!userDoc || !userDoc.isHeadApprover) return [];
    const depts = new Set();
    if (userDoc.department && String(userDoc.department).trim()) {
        depts.add(String(userDoc.department).trim());
    }
    if (Array.isArray(userDoc.headDepartments)) {
        userDoc.headDepartments.forEach(d => {
            const trimmed = String(d || '').trim();
            if (trimmed) depts.add(trimmed);
        });
    }
    return [...depts];
}

function getExecManagedDepartments(userDoc) {
    if (!userDoc || !userDoc.isExecutiveApprover) return [];
    const depts = new Set();
    if (userDoc.department && String(userDoc.department).trim()) {
        depts.add(String(userDoc.department).trim());
    }
    if (Array.isArray(userDoc.execDepartments)) {
        userDoc.execDepartments.forEach(d => {
            const trimmed = String(d || '').trim();
            if (trimmed) depts.add(trimmed);
        });
    }
    return [...depts];
}

async function resolveBookingApprovers(tier, username, department, useT5Approval = false) {
    let headUsers = [];
    let initialStatus = 'Pending_HR';
    let headUsername = '';
    let isExecutiveApproval = false;
    let isT5Approval = false;

    const findT5Approvers = async () => User.find({
        isT5Approver: true,
        username: { $ne: username },
        status: { $ne: 'inactive' }
    });

    if (tier === 'Tier5_VIP' || tier === 'Tier3_Director' || (tier === 'Tier2_Manager' && useT5Approval === true)) {
        isT5Approval = true;
        initialStatus = 'Pending_Head';
        headUsers = await findT5Approvers();
        headUsername = headUsers.map(hu => hu.username).join(',');
    } else if (tier === 'Tier2_Manager') {
        const targetDept = String(department || '').trim();
        if (targetDept) {
            headUsers = await User.find({
                isExecutiveApprover: true,
                username: { $ne: username },
                status: { $ne: 'inactive' },
                $or: [
                    { department: targetDept },
                    { execDepartments: targetDept }
                ]
            });
        }
        if (headUsers.length > 0) {
            isExecutiveApproval = true;
            initialStatus = 'Pending_Head';
            headUsername = headUsers.map(hu => hu.username).join(',');
        } else {
            // แผนกนี้ไม่มี Director (ผู้อนุมัติระดับผู้บริหาร) ดูแล -> ส่งต่อไปยังผู้อนุมัติระดับ T5 (พิเศษ) อัตโนมัติ
            isT5Approval = true;
            initialStatus = 'Pending_Head';
            headUsers = await findT5Approvers();
            headUsername = headUsers.map(hu => hu.username).join(',');
        }
    } else {
        const targetDept = String(department || '').trim();
        if (targetDept) {
            headUsers = await User.find({
                isHeadApprover: true,
                username: { $ne: username },
                status: { $ne: 'inactive' },
                $or: [
                    { department: targetDept },
                    { headDepartments: targetDept }
                ]
            });
        }
        const list = headUsers.map(hu => hu.username);
        if (list.length > 0) {
            initialStatus = 'Pending_Head';
            headUsername = list.join(',');
        }
    }

    return { headUsers, initialStatus, headUsername, isExecutiveApproval, isT5Approval };
}

async function verifyWaterparkApprovalActor(booking, actorUsername) {
    if (booking.status !== 'Pending_Head' && booking.status !== 'Pending_HR') {
        return { ok: false, status: 400, message: 'รายการนี้ถูกดำเนินการไปแล้ว หรือไม่ได้อยู่ในสถานะรออนุมัติ' };
    }
    const actorUser = await User.findOne({ username: actorUsername }).lean();
    if (booking.isT5Approval) {
        if (booking.status !== 'Pending_Head') {
            return { ok: false, status: 400, message: 'รายการนี้ถูกดำเนินการไปแล้ว' };
        }
        if (!actorUser || !actorUser.isT5Approver) {
            return { ok: false, status: 403, message: 'รายการนี้ดำเนินการได้เฉพาะผู้อนุมัติระดับ T5 (พิเศษ) เท่านั้น' };
        }
        if (actorUser.username === booking.username) {
            return { ok: false, status: 403, message: 'ไม่สามารถดำเนินการคำขอของตนเองได้' };
        }
        return { ok: true, actorUser };
    }
    if (booking.isExecutiveApproval && booking.status === 'Pending_Head') {
        if (!actorUser || !actorUser.isExecutiveApprover || actorUser.status === 'inactive') {
            return { ok: false, status: 403, message: 'ต้องรอผู้อนุมัติระดับผู้บริหาร (Director) ประจำแผนกอนุมัติก่อน HR จึงจะดำเนินการได้' };
        }
        if (actorUser.username === booking.username) {
            return { ok: false, status: 403, message: 'ไม่สามารถดำเนินการคำขอของตนเองได้' };
        }
        const assignedExecs = (booking.headApprover || '').split(',').map(x => x.trim()).filter(Boolean);
        const isAssignedExec = assignedExecs.includes(actorUsername);
        let isDeptExec = false;
        if (!isAssignedExec) {
            const managedExecDepts = getExecManagedDepartments(actorUser);
            const reqUser = await User.findOne({ username: booking.username }).lean();
            const targetDept = String(reqUser?.department || booking.department || '').trim();
            if (targetDept && managedExecDepts.includes(targetDept)) {
                isDeptExec = true;
            }
        }
        if (!isAssignedExec && !isDeptExec) {
            return { ok: false, status: 403, message: 'รายการนี้ดำเนินการได้เฉพาะผู้บริหาร (Director) ที่ดูแลแผนกนี้เท่านั้น' };
        }
        return { ok: true, actorUser };
    }
    if (booking.status === 'Pending_Head') {
        const assignedHeads = (booking.headApprover || '').split(',').map(x => x.trim()).filter(Boolean);
        const isAssignedHead = assignedHeads.includes(actorUsername) && Boolean(actorUser && actorUser.isHeadApprover && actorUser.status !== 'inactive' && actorUser.username !== booking.username);
        let isDeptHead = false;
        if (!isAssignedHead && actorUser && actorUser.isHeadApprover && actorUser.username !== booking.username) {
            const managedDepts = getHeadManagedDepartments(actorUser);
            const reqUser = await User.findOne({ username: booking.username }).lean();
            const targetDept = String(reqUser?.department || booking.department || '').trim();
            if (targetDept && managedDepts.includes(targetDept)) {
                isDeptHead = true;
            }
        }
        if (!isAssignedHead && !isDeptHead) {
            return { ok: false, status: 403, message: 'ต้องรอหัวหน้าแผนกอนุมัติก่อน HR จึงจะดำเนินการได้' };
        }
    } else if (booking.status === 'Pending_HR') {
        if (!actorUser || !actorUser.isHrApprover) {
            return { ok: false, status: 403, message: 'รายการนี้ต้องอนุมัติโดย "ผู้อนุมัติฝ่ายบุคคล (HR)" เท่านั้น (บัญชี Admin ทั่วไปดูได้อย่างเดียว)' };
        }
        if (actorUser.username === booking.username) {
            return { ok: false, status: 403, message: 'ไม่สามารถดำเนินการคำขอของตนเองได้' };
        }
    }
    return { ok: true, actorUser };
}

// 💡 1. ฟังก์ชันช่วยสร้างและแปลงหน้าตาอีเมลเป็น Raw Data (เพื่อให้ API ของ Google อ่านเข้าใจ)
const getRawMessage = async (mailOptions) => {
    return new Promise((resolve, reject) => {
        // ใช้ Nodemailer แบบ Stream (ไม่ได้ส่งออกไปจริงๆ แค่เอามาสร้างโครงสร้างอีเมล)
        const transporter = nodemailer.createTransport({ streamTransport: true });
        transporter.sendMail(mailOptions, (err, info) => {
            if (err) return reject(err);
            const chunks = [];
            info.message.on('data', chunk => chunks.push(chunk));
            info.message.on('end', () => resolve(Buffer.concat(chunks)));
            info.message.on('error', reject);
        });
    });
};

// 💡 2. พระเอกของงานนี้: ยิงข้อมูลตรงเข้า HTTP API ของ Google แบบไม่ผ่านพอร์ต SMTP
const sendEmailViaGmailAPI = async (mailOptions) => {
    const oauth2Client = new OAuth2(
        process.env.GMAIL_CLIENT_ID,
        process.env.GMAIL_CLIENT_SECRET,
        "https://developers.google.com/oauthplayground"
    );

    oauth2Client.setCredentials({
        refresh_token: process.env.GMAIL_REFRESH_TOKEN
    });

    const gmail = google.gmail({ version: 'v1', auth: oauth2Client });
    
    // แปลงอีเมลเป็นรหัสลับแบบ Base64Url
    const messageBuffer = await getRawMessage(mailOptions);
    const encodedMessage = messageBuffer
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');

    // ยิงเข้า API ของ Google โดยตรง (ผ่านพอร์ต 443 ทะลุระบบบล็อกของ Render)
    const res = await gmail.users.messages.send({
        userId: 'me',
        requestBody: {
            raw: encodedMessage
        }
    });
    
    return { messageId: res.data.id };
};

const LOCAL_UPLOAD_DIR = process.env.LOCAL_UPLOAD_DIR
    ? path.resolve(process.env.LOCAL_UPLOAD_DIR)
    : path.join(__dirname, '../uploads/images');

const isStoredImageUrl = (imageUrl) => {
    if (!imageUrl || imageUrl === 'DELETED') return false;
    return imageUrl.startsWith('/uploads/images/');
};

const deleteStoredImage = async (imageUrl) => {
    if (!imageUrl || imageUrl === 'DELETED') return;
    if (!imageUrl.startsWith('/uploads/images/')) return;
    try {
        const filename = path.basename(imageUrl);
        const filePath = path.join(LOCAL_UPLOAD_DIR, filename);
        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
            console.log(`[Local Storage] Deleted image: ${filename}`);
        }
    } catch (err) {
        console.error('[Local Storage] Delete Error:', err.message);
    }
};

const fetchImageBuffer = (url) => {
    if (url && url.startsWith('/uploads/images/')) {
        try {
            const filePath = path.join(LOCAL_UPLOAD_DIR, path.basename(url));
            if (fs.existsSync(filePath)) return Promise.resolve(fs.readFileSync(filePath));
            return Promise.resolve(null);
        } catch (err) {
            return Promise.resolve(null);
        }
    }
    return new Promise((resolve) => {
        https.get(url, (res) => {
            if (res.statusCode !== 200) return resolve(null);
            const chunks = [];
            res.on('data', (chunk) => chunks.push(chunk));
            res.on('end', () => resolve(Buffer.concat(chunks)));
        }).on('error', () => resolve(null));
    });
};

router.get('/email-action', async (req, res) => {
    const { token } = req.query;
    
    const renderHtml = (title, message, colorCode) => `
        <html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${title}</title>
        <link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;700&display=swap" rel="stylesheet">
        <style>body{font-family:'Sarabun',sans-serif;background:#f3f4f6;display:flex;justify-content:center;align-items:center;height:100vh;margin:0;}
        .card{background:#fff;padding:40px;border-radius:16px;box-shadow:0 10px 15px -3px rgba(0,0,0,0.1);text-align:center;max-width:400px;border-top: 8px solid ${colorCode};}
        h2{color:${colorCode};margin-top:0;} p{color:#4b5563;font-size:16px;}</style></head>
        <body><div class="card"><h2>${title}</h2><p>${message}</p></div></body></html>
    `;

    if (!token) return res.send(renderHtml('❌ เกิดข้อผิดพลาด', 'ไม่พบ Token ยืนยันตัวตน', '#ef4444'));

    try {
        const decoded = jwt.verify(token, getJwtSecret());
        const { bookingId, action, headUser } = decoded;

        const booking = await WaterparkBooking.findById(bookingId);
        if (!booking) return res.send(renderHtml('❌ เกิดข้อผิดพลาด', 'ไม่พบรายการจองนี้ในระบบ (อาจถูกลบไปแล้ว)', '#ef4444'));

        if (booking.status !== 'Pending_Head') {
            return res.send(renderHtml('⚠️ ทำรายการไปแล้ว', 'รายการนี้ได้รับการตรวจสอบไปเรียบร้อยแล้ว ไม่สามารถทำซ้ำได้', '#f59e0b'));
        }

        const perm = await verifyWaterparkApprovalActor(booking, headUser);
        if (!perm.ok) {
            return res.send(renderHtml('⛔ ไม่มีสิทธิ์อนุมัติ', perm.message, '#ef4444'));
        }

        if (action === 'APPROVE') {
            if (booking.isT5Approval) {
                booking.status = 'Approved';
                booking.hrApprover = headUser;
                booking.approvalHistory.push({ action: 'HR_APPROVED', actor: headUser, note: 'ผู้อนุมัติระดับ T5 อนุมัติผ่าน Email (อนุมัติสมบูรณ์ทันที)' });
                await booking.save();
                return res.send(renderHtml('✅ อนุมัติสมบูรณ์!', `คุณได้อนุมัติคำขอของ <b>${booking.username}</b> เรียบร้อยแล้ว<br>รายการได้รับอนุมัติสมบูรณ์ทันที (ไม่ต้องรอ HR อนุมัติซ้ำ)`, '#10b981'));
            }
            booking.status = 'Pending_HR';
            const step1EmailNote = booking.isExecutiveApproval
                ? 'ผู้บริหาร (Director) อนุมัติผ่าน Email (ส่งต่อฝ่ายบุคคล)'
                : 'หัวหน้าอนุมัติผ่าน Email (One-Click)';
            booking.approvalHistory.push({ action: 'HEAD_APPROVED', actor: headUser, note: step1EmailNote });
            await booking.save();
            return res.send(renderHtml('✅ อนุมัติสำเร็จ!', `คุณได้อนุมัติคำขอของ <b>${booking.username}</b> เรียบร้อยแล้ว<br>ระบบได้ส่งเรื่องต่อให้ฝ่ายบุคคล (HR) ดำเนินการ`, '#10b981'));
        } 
        else if (action === 'REJECT') {
            booking.status = 'Rejected';
            booking.rejectReason = `ไม่อนุมัติ (กดปฏิเสธผ่าน Email โดย ${headUser})`;
            booking.approvalHistory.push({ action: 'REJECTED', actor: headUser, note: 'หัวหน้าปฏิเสธผ่าน Email (One-Click)' });
            await booking.save();
            return res.send(renderHtml('❌ ปฏิเสธคำขอสำเร็จ', `คุณได้ปฏิเสธคำขอของ <b>${booking.username}</b> เรียบร้อยแล้ว`, '#ef4444'));
        }
        else {
            return res.send(renderHtml('❌ คำสั่งไม่ถูกต้อง', 'ไม่พบคำสั่งดำเนินการที่ระบุในลิงก์', '#ef4444'));
        }

    } catch (err) {
        return res.send(renderHtml('❌ ลิงก์หมดอายุหรือไม่ถูกต้อง', 'ลิงก์นี้หมดอายุหรือข้อมูลไม่ถูกต้อง กรุณาเข้าระบบเพื่อทำรายการแทน', '#ef4444'));
    }
});

router.get('/dashboard/:username', requireAuth, async (req, res) => {
    try {
        if (req.authUser.role !== 'admin' && req.authUser.username !== req.params.username) {
            return res.status(403).json({ error: 'ไม่มีสิทธิ์เข้าถึงข้อมูลของผู้อื่น' });
        }
        const user = await User.findOne({ username: req.params.username });
        if (!user) return res.status(404).json({ error: 'ไม่พบผู้ใช้งาน' });

        const tier = user.positionLevel || 'Tier1_Staff';
        const maxFree = tierMaxFree[tier] || 0;
        const [settings, freeUsedByMonth] = await Promise.all([
            getOrCreateSystemSettings(),
            computeMonthlyFreeUsage(user.username)
        ]);

        const now = getBangkokParts();
        const withinHours = !settings.bookingHoursEnabled ||
            isWithinTimeRange(now.totalMinutes, settings.bookingOpenTime, settings.bookingCloseTime);
        const minDaysAhead = now.totalMinutes < 12 * 60 ? 1 : 2;
        const minVisitDate = addDaysToDateStr(now.dateStr, minDaysAhead);
        const maxVisitDate = addDaysToDateStr(now.dateStr, 30);

        const targetMonthKey = req.query.visitDate
            ? (getBangkokMonthKey(req.query.visitDate) || now.monthKey)
            : (getBangkokMonthKey(minVisitDate) || now.monthKey);

        const freeUsed = freeUsedByMonth[targetMonthKey] || 0;
        const freeRemaining = maxFree === 999999 ? 999999 : Math.max(0, maxFree - freeUsed);
        const isFreeQuotaLocked = maxFree !== 999999 && freeRemaining <= 0;

        let relatives = [];
        if (tier === 'Tier1_Staff') {
            relatives = await WaterparkRelative.find({ username: user.username, isActive: true });
        }

        const allBookings = await WaterparkBooking.find({ username: user.username }).sort({ createdAt: -1 });

        res.json({
            tier,
            maxFree,
            freeUsed,
            freeRemaining,
            freeUsedByMonth,
            targetMonthKey,
            isFreeQuotaLocked,
            relatives,
            regUnlocked: user.waterparkRegUnlocked,
            allBookings,
            bookingRules: {
                wpBookingEnabled: settings.wpBookingEnabled !== false,
                wpRelativesEnabled: settings.wpRelativesEnabled !== false,
                wpHistoryEnabled: settings.wpHistoryEnabled !== false,
                bookingHoursEnabled: settings.bookingHoursEnabled !== false,
                bookingOpenTime: settings.bookingOpenTime || '08:00',
                bookingCloseTime: settings.bookingCloseTime || '17:00',
                isWithinBookingHours: withinHours,
                isBeforeNoon: now.totalMinutes < 12 * 60,
                serverDateStr: now.dateStr,
                serverTimeStr: now.timeStr,
                minVisitDate,
                maxVisitDate
            }
        });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/relatives', requireAuth, async (req, res) => {
    try {
        const settings = await getOrCreateSystemSettings();
        if (settings.wpRelativesEnabled === false) {
            return res.status(403).json({ error: 'เมนูจัดการรายชื่อญาติปิดให้บริการชั่วคราว' });
        }

        const { fullName, idCardNumber, idCardExpiry, idCardImageUrl } = req.body;
        const requestedUsername = req.body.username || req.authUser.username;
        if (req.authUser.role !== 'admin' && requestedUsername !== req.authUser.username) {
            return res.status(403).json({ error: 'ไม่มีสิทธิ์เพิ่มรายชื่อญาติแทนผู้อื่น' });
        }
        const username = requestedUsername;
        const user = await User.findOne({ username });
        if (!user) return res.status(404).json({ error: 'ไม่พบผู้ใช้งาน' });
        if (!user.waterparkRegUnlocked) {
            return res.status(403).json({ error: 'บัญชีของคุณถูกปิดสิทธิ์จัดการรายชื่อญาติ กรุณาติดต่อ Admin/HR' });
        }

        const count = await WaterparkRelative.countDocuments({ username, isActive: true });
        if (count >= 8) return res.status(400).json({ error: 'ลงทะเบียนญาติครบ 8 คนแล้ว (ติดล็อค)' });

        const relative = new WaterparkRelative({ username, fullName, idCardNumber, idCardExpiry, idCardImageUrl });
        await relative.save();
        res.json({ success: true, relative });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/relatives/:id', requireAuth, async (req, res) => {
    try {
        const settings = await getOrCreateSystemSettings();
        if (settings.wpRelativesEnabled === false) {
            return res.status(403).json({ error: 'เมนูจัดการรายชื่อญาติปิดให้บริการชั่วคราว' });
        }

        const relative = await WaterparkRelative.findById(req.params.id);
        if (!relative) return res.status(404).json({ error: 'ไม่พบข้อมูลญาติ' });
        if (req.authUser.role !== 'admin' && relative.username !== req.authUser.username) {
            return res.status(403).json({ error: 'ไม่มีสิทธิ์ลบรายชื่อญาติของผู้อื่น' });
        }

        const owner = await User.findOne({ username: relative.username });
        if (!owner || !owner.waterparkRegUnlocked) {
            return res.status(403).json({ error: 'บัญชีของคุณถูกปิดสิทธิ์จัดการรายชื่อญาติ กรุณาติดต่อ Admin/HR' });
        }
        
        if (relative.idCardImageUrl && relative.idCardImageUrl !== 'DELETED') {
            const isStillReferenced = await WaterparkBooking.exists({
                status: { $in: ['Pending_Head', 'Pending_HR', 'Approved', 'Returned'] },
                'guests.idCardImageUrl': relative.idCardImageUrl
            });
            if (!isStillReferenced) {
                await deleteStoredImage(relative.idCardImageUrl);
            }
        }

        await WaterparkRelative.updateOne(
            { _id: req.params.id },
            { $set: { isActive: false, idCardImageUrl: 'DELETED' } }
        );
        
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/book', requireAuth, async (req, res) => {
    try {
        const { visitDate, isEmployeeEntering, guests, urgentReason } = req.body;
        const username = req.body.username || req.authUser.username;
        if (req.authUser.role !== 'admin' && req.authUser.username !== username) {
            return res.status(403).json({ error: 'ไม่มีสิทธิ์ทำรายการแทนผู้ใช้อื่น' });
        }
        if (!Array.isArray(guests)) {
            return res.status(400).json({ error: 'รูปแบบรายชื่อผู้ติดตามไม่ถูกต้อง' });
        }
        if (!isEmployeeEntering && guests.length === 0) {
            return res.status(400).json({ error: 'กรุณาเพิ่มพนักงาน หรือ ผู้ติดตาม อย่างน้อย 1 คน' });
        }

        let ruleCheck;
        try {
            ruleCheck = await validateBookingRulesAndSettings(visitDate);
        } catch (ruleErr) {
            return res.status(ruleErr.statusCode || 400).json({ error: ruleErr.message });
        }

        const { diffDays, monthKey, storageVisitDate } = ruleCheck;
        let isUrgent = false;
        if (diffDays < 3) {
            isUrgent = true;
            if (!urgentReason || urgentReason.trim() === '') {
                return res.status(400).json({ error: 'กรุณาระบุเหตุผลสำหรับการจองด่วน (ล่วงหน้าน้อยกว่า 3 วัน)' });
            }
        }

        const user = await User.findOne({ username });
        if (!user) return res.status(404).json({ error: 'ไม่พบผู้ใช้งาน' });

        const tier = user.positionLevel || 'Tier1_Staff';
        const maxFree = tierMaxFree[tier] || 0;

        const freeUsedByMonth = await computeMonthlyFreeUsage(username);
        const freeUsedThisMonth = freeUsedByMonth[monthKey] || 0;
        let freeSpotsLeft = maxFree === 999999 ? 999999 : Math.max(0, maxFree - freeUsedThisMonth);

        let processedGuests = [];
        let totalFreeGuestsUsed = 0;
        let totalDiscountGuestsUsed = 0;

        for (const guest of guests) {
            let ticketType = '50_DISCOUNT';
            if (!guest.forceDiscount && freeSpotsLeft > 0) {
                ticketType = 'FREE';
                if (freeSpotsLeft !== 999999) freeSpotsLeft--;
                totalFreeGuestsUsed++;
            } else {
                totalDiscountGuestsUsed++;
            }

            processedGuests.push({
                fullName: guest.fullName,
                idCardNumber: guest.idCardNumber || '',
                idCardExpiry: guest.idCardExpiry || null,
                idCardImageUrl: guest.idCardImageUrl,
                ticketType
            });
        }

        const {
            headUsers,
            initialStatus,
            headUsername,
            isExecutiveApproval,
            isT5Approval
        } = await resolveBookingApprovers(tier, username, user.department, user.useT5Approval === true);

        const createdNote = (isT5Approval || isExecutiveApproval)
            ? 'ส่งคำขอจองสิทธิ์เข้าสวนน้ำ (รอฝ่ายบุคคลอนุมัติ)'
            : 'พนักงานส่งคำขอจองสิทธิ์เข้าสวนน้ำ';

        const bookingId = 'WP-' + Math.random().toString(36).substr(2, 8).toUpperCase();
        const booking = new WaterparkBooking({
            bookingId, username, employeeName: user.name, department: user.department || '-',
            visitDate: storageVisitDate, isEmployeeEntering, guests: processedGuests,
            totalFreeGuestsUsed, totalDiscountGuestsUsed,
            isUrgent, urgentReason,
            status: initialStatus,
            headApprover: headUsername,
            isExecutiveApproval,
            isT5Approval,
            approvalHistory: [{
                action: 'CREATED',
                actor: username,
                note: createdNote
            }]
        });

        await booking.save();
        try { sendPushMessage(booking, 'เบิกใหม่'); } catch(e) {}

        res.json({ success: true, booking });

        // ทำงานเบื้องหลัง: สร้างและส่งอีเมล (Background Task)
        if (initialStatus === 'Pending_Head') {
            if (process.env.EMAIL_USER && process.env.GMAIL_REFRESH_TOKEN && process.env.JWT_SECRET && process.env.BACKEND_URL) {
                console.log(`[Email System] เตรียมส่งอีเมลไปหาหัวหน้าแผนก: ${user.department}`);
                
                (async () => {
                    try {
                        const visitStr = new Date(visitDate).toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' });
                        
                        let guestsTableHtml = '';
                        if (processedGuests.length > 0) {
                            guestsTableHtml = `
                                <table style="width: 100%; border-collapse: collapse; margin-top: 15px; margin-bottom: 20px;">
                                    <thead>
                                        <tr style="background-color: #f1f5f9; text-align: left;">
                                            <th style="padding: 10px; border: 1px solid #cbd5e1; font-size: 14px;">ชื่อ-สกุล</th>
                                            <th style="padding: 10px; border: 1px solid #cbd5e1; font-size: 14px; text-align: center;">สิทธิ์ที่ได้รับ</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        ${processedGuests.map(g => `
                                            <tr>
                                                <td style="padding: 10px; border: 1px solid #cbd5e1; font-size: 14px;">${g.fullName}</td>
                                                <td style="padding: 10px; border: 1px solid #cbd5e1; font-size: 14px; text-align: center; font-weight: bold; color: ${g.ticketType === 'FREE' ? '#059669' : '#d97706'};">${g.ticketType === 'FREE' ? 'ฟรี' : 'สิทธิ์ 50%'}</td>
                                            </tr>
                                        `).join('')}
                                    </tbody>
                                </table>
                            `;
                        } else {
                            guestsTableHtml = '<p style="color: #64748b; font-size: 14px; font-style: italic;">(ไม่มีผู้ติดตามเพิ่มเติม พนักงานขอเข้าใช้บริการเพียงคนเดียว)</p>';
                        }
                        
                        const emailPromises = headUsers.map(async (hu) => {
                            const targetEmail = hu.email;
                            if (!targetEmail) {
                                console.log(`⚠️ [Email System] ข้ามการส่งอีเมลถึง ${hu.username} เนื่องจากไม่ได้ระบุอีเมลในระบบ`);
                                return;
                            }
                            
                            const approveToken = jwt.sign({ bookingId: booking._id, action: 'APPROVE', headUser: hu.username }, getJwtSecret(), { expiresIn: '7d' });
                            const rejectToken = jwt.sign({ bookingId: booking._id, action: 'REJECT', headUser: hu.username }, getJwtSecret(), { expiresIn: '7d' });

                            const approveLink = `${process.env.BACKEND_URL}/api/waterpark/email-action?token=${approveToken}`;
                            const rejectLink = `${process.env.BACKEND_URL}/api/waterpark/email-action?token=${rejectToken}`;

                            const mailOptions = {
                                from: `"Uniform & Waterpark System" <${process.env.EMAIL_USER}>`,
                                to: targetEmail,
                                subject: `${isT5Approval ? '[รออนุมัติ - ระดับ T5]' : isExecutiveApproval ? '[รออนุมัติ - ระดับผู้บริหาร]' : '[รออนุมัติ]'} คำขอเข้าสวนน้ำจาก ${user.name} (${bookingId})`,
                                html: `
                                    <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
                                        <div style="background-color: #1e40af; color: white; padding: 20px; text-align: center;">
                                            <h2 style="margin: 0;">คำขออนุมัติเข้าสวนน้ำ</h2>
                                        </div>
                                        <div style="padding: 20px;">
                                            <p>เรียน คุณ${hu.name},</p>
                                            <p>มีการส่งคำขอจองสิทธิ์เข้าใช้บริการสวนน้ำ จากพนักงานในแผนกของคุณ:</p>
                                            <ul style="line-height: 1.8;">
                                                <li><b>ผู้ขอสิทธิ์:</b> ${user.name}</li>
                                                <li><b>แผนก:</b> ${user.department || '-'}</li>
                                                <li><b>วันที่เข้าใช้บริการ:</b> ${visitStr} ${isUrgent ? '<b><span style="color:red;">(จองด่วน!)</span></b>' : ''}</li>
                                                ${isUrgent ? `<li><b>เหตุผลจองด่วน:</b> <span style="color:red;">${urgentReason}</span></li>` : ''}
                                                <li><b>จำนวนผู้ติดตาม:</b> ${processedGuests.length} คน (ฟรี ${totalFreeGuestsUsed}, สิทธิ์ 50% ${totalDiscountGuestsUsed})</li>
                                            </ul>
                                            
                                            <h3 style="margin-top: 25px; margin-bottom: 5px; color: #1e40af; border-left: 4px solid #1e40af; padding-left: 8px;">รายชื่อผู้ติดตาม</h3>
                                            ${guestsTableHtml}

                                            <p style="margin-top: 30px; text-align: center;">คุณสามารถกดอนุมัติหรือปฏิเสธได้ทันทีจากปุ่มด้านล่างนี้</p>
                                            <div style="text-align: center; margin-top: 20px;">
                                                <a href="${approveLink}" style="background-color: #10b981; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; margin-right: 10px; display: inline-block;">✅ อนุมัติคำขอ</a>
                                                <a href="${rejectLink}" style="background-color: #ef4444; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">❌ ไม่อนุมัติ</a>
                                            </div>
                                        </div>
                                        <div style="background-color: #f1f5f9; color: #64748b; padding: 15px; text-align: center; font-size: 12px;">
                                            นี่คืออีเมลอัตโนมัติจากระบบ โปรดอย่าตอบกลับ
                                        </div>
                                    </div>
                                `
                            };
                            
                            try {
                                const info = await sendEmailViaGmailAPI(mailOptions);
                                console.log(`✅ [Email System] ส่งอีเมลแจ้งเตือนถึง ${targetEmail} สำเร็จ (${info.messageId})`);
                            } catch (err) {
                                console.error(`❌ [Email System] ส่งอีเมลแจ้งเตือนถึง ${targetEmail} ล้มเหลว:`, err.message);
                            }
                        });
                        
                        await Promise.all(emailPromises);
                    } catch (err) {
                        console.error(`❌ [Email System] ระบบส่งอีเมลขัดข้อง:`, err.message);
                    }
                })();

            } else {
                console.warn("⚠️ [Email System] ข้ามการส่งอีเมลขออนุมัติ: ไม่พบตั้งค่า Environment Variables (API Keys)");
            }
        }

    } catch (err) { 
        console.error("❌ [API Error] /book:", err);
        res.status(500).json({ error: err.message }); 
    }
});

router.put('/book/:id', requireAuth, async (req, res) => {
    try {
        const { visitDate, isEmployeeEntering, guests, urgentReason } = req.body;
        const booking = await WaterparkBooking.findById(req.params.id);
        if (!booking) return res.status(404).json({ error: 'ไม่พบรายการจอง' });
        const username = req.body.username || booking.username;
        if (booking.username !== username || (req.authUser.role !== 'admin' && req.authUser.username !== booking.username)) {
            return res.status(403).json({ error: 'ไม่มีสิทธิ์แก้ไขคำขอของผู้อื่น' });
        }
        if (booking.status !== 'Returned') return res.status(400).json({ error: 'คำขอนี้ไม่ได้อยู่ในสถานะที่แก้ไขได้' });
        if (!Array.isArray(guests)) {
            return res.status(400).json({ error: 'รูปแบบรายชื่อผู้ติดตามไม่ถูกต้อง' });
        }
        if (!isEmployeeEntering && guests.length === 0) {
            return res.status(400).json({ error: 'กรุณาเพิ่มพนักงาน หรือ ผู้ติดตาม อย่างน้อย 1 คน' });
        }

        let ruleCheck;
        try {
            ruleCheck = await validateBookingRulesAndSettings(visitDate);
        } catch (ruleErr) {
            return res.status(ruleErr.statusCode || 400).json({ error: ruleErr.message });
        }

        const { diffDays, monthKey, storageVisitDate } = ruleCheck;
        let isUrgent = false;
        if (diffDays < 3) {
            isUrgent = true;
            if (!urgentReason || urgentReason.trim() === '') {
                return res.status(400).json({ error: 'กรุณาระบุเหตุผลสำหรับการจองด่วน (ล่วงหน้าน้อยกว่า 3 วัน)' });
            }
        }

        const user = await User.findOne({ username });
        if (!user) return res.status(404).json({ error: 'ไม่พบผู้ใช้งาน' });

        const tier = user.positionLevel || 'Tier1_Staff';
        const maxFree = tierMaxFree[tier] || 0;

        const freeUsedByMonth = await computeMonthlyFreeUsage(username, booking._id);
        const freeUsedThisMonth = freeUsedByMonth[monthKey] || 0;
        let freeSpotsLeft = maxFree === 999999 ? 999999 : Math.max(0, maxFree - freeUsedThisMonth);

        let processedGuests = [];
        let totalFreeGuestsUsed = 0;
        let totalDiscountGuestsUsed = 0;

        for (const guest of guests) {
            let ticketType = '50_DISCOUNT';
            if (!guest.forceDiscount && freeSpotsLeft > 0) {
                ticketType = 'FREE';
                if (freeSpotsLeft !== 999999) freeSpotsLeft--;
                totalFreeGuestsUsed++;
            } else {
                totalDiscountGuestsUsed++;
            }

            processedGuests.push({
                fullName: guest.fullName,
                idCardNumber: guest.idCardNumber || '',
                idCardExpiry: guest.idCardExpiry || null,
                idCardImageUrl: guest.idCardImageUrl,
                ticketType
            });
        }

        const {
            headUsers,
            initialStatus,
            headUsername,
            isExecutiveApproval,
            isT5Approval
        } = await resolveBookingApprovers(tier, username, user.department, user.useT5Approval === true);

        booking.visitDate = storageVisitDate;
        booking.isEmployeeEntering = isEmployeeEntering;
        booking.guests = processedGuests;
        booking.totalFreeGuestsUsed = totalFreeGuestsUsed;
        booking.totalDiscountGuestsUsed = totalDiscountGuestsUsed;
        booking.isUrgent = isUrgent;
        booking.urgentReason = isUrgent ? urgentReason : '';
        booking.status = initialStatus;
        booking.headApprover = headUsername;
        booking.isExecutiveApproval = isExecutiveApproval;
        booking.isT5Approval = isT5Approval;
        booking.rejectReason = '';

        const updatedNote = (isT5Approval || isExecutiveApproval)
            ? 'แก้ไขคำขอและส่งใหม่ (รอฝ่ายบุคคลอนุมัติ)'
            : 'พนักงานแก้ไขคำขอและส่งใหม่';

        booking.approvalHistory.push({
            action: 'CREATED',
            actor: username,
            note: updatedNote
        });

        await booking.save();

        res.json({ success: true, booking });

        if (initialStatus === 'Pending_Head') {
            if (process.env.EMAIL_USER && process.env.GMAIL_REFRESH_TOKEN && process.env.JWT_SECRET && process.env.BACKEND_URL) {
                console.log(`[Email System] เตรียมส่งอีเมล(หลังแก้ไข)ไปหาหัวหน้าแผนก: ${user.department}`);
                
                (async () => {
                    try {
                        const visitStr = new Date(visitDate).toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' });
                        
                        let guestsTableHtml = '';
                        if (processedGuests.length > 0) {
                            guestsTableHtml = `
                                <table style="width: 100%; border-collapse: collapse; margin-top: 15px; margin-bottom: 20px;">
                                    <thead>
                                        <tr style="background-color: #f1f5f9; text-align: left;">
                                            <th style="padding: 10px; border: 1px solid #cbd5e1; font-size: 14px;">ชื่อ-สกุล</th>
                                            <th style="padding: 10px; border: 1px solid #cbd5e1; font-size: 14px; text-align: center;">สิทธิ์ที่ได้รับ</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        ${processedGuests.map(g => `
                                            <tr>
                                                <td style="padding: 10px; border: 1px solid #cbd5e1; font-size: 14px;">${g.fullName}</td>
                                                <td style="padding: 10px; border: 1px solid #cbd5e1; font-size: 14px; text-align: center; font-weight: bold; color: ${g.ticketType === 'FREE' ? '#059669' : '#d97706'};">${g.ticketType === 'FREE' ? 'ฟรี' : 'สิทธิ์ 50%'}</td>
                                            </tr>
                                        `).join('')}
                                    </tbody>
                                </table>
                            `;
                        } else {
                            guestsTableHtml = '<p style="color: #64748b; font-size: 14px; font-style: italic;">(ไม่มีผู้ติดตามเพิ่มเติม พนักงานขอเข้าใช้บริการเพียงคนเดียว)</p>';
                        }
                        
                        const emailPromises = headUsers.map(async (hu) => {
                            const targetEmail = hu.email;
                            if (!targetEmail) {
                                console.log(`⚠️ [Email System] ข้ามการส่งอีเมลถึง ${hu.username} เนื่องจากไม่ได้ระบุอีเมลในระบบ`);
                                return;
                            }
                            
                            const approveToken = jwt.sign({ bookingId: booking._id, action: 'APPROVE', headUser: hu.username }, getJwtSecret(), { expiresIn: '7d' });
                            const rejectToken = jwt.sign({ bookingId: booking._id, action: 'REJECT', headUser: hu.username }, getJwtSecret(), { expiresIn: '7d' });

                            const approveLink = `${process.env.BACKEND_URL}/api/waterpark/email-action?token=${approveToken}`;
                            const rejectLink = `${process.env.BACKEND_URL}/api/waterpark/email-action?token=${rejectToken}`;

                            const mailOptions = {
                                from: `"Uniform & Waterpark System" <${process.env.EMAIL_USER}>`,
                                to: targetEmail,
                                subject: `${isT5Approval ? '[รออนุมัติ - ระดับ T5]' : isExecutiveApproval ? '[รออนุมัติ - ระดับผู้บริหาร]' : '[รออนุมัติ]'} คำขอเข้าสวนน้ำ(ส่งใหม่) จาก ${user.name} (${booking.bookingId})`,
                                html: `
                                    <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
                                        <div style="background-color: #1e40af; color: white; padding: 20px; text-align: center;">
                                            <h2 style="margin: 0;">พนักงานได้ส่งคำขอมาใหม่อีกครั้ง</h2>
                                        </div>
                                        <div style="padding: 20px;">
                                            <p>เรียน คุณ${hu.name},</p>
                                            <p>มีการแก้ไขและส่งคำขอจองสิทธิ์เข้าสวนน้ำ จากพนักงานในแผนกของคุณ:</p>
                                            <ul style="line-height: 1.8;">
                                                <li><b>ผู้ขอสิทธิ์:</b> ${user.name}</li>
                                                <li><b>แผนก:</b> ${user.department || '-'}</li>
                                                <li><b>วันที่เข้าใช้บริการ:</b> ${visitStr} ${isUrgent ? '<b><span style="color:red;">(จองด่วน!)</span></b>' : ''}</li>
                                                ${isUrgent ? `<li><b>เหตุจองด่วน:</b> <span style="color:red;">${urgentReason}</span></li>` : ''}
                                                <li><b>จำนวนผู้ติดตาม:</b> ${processedGuests.length} คน (ฟรี ${totalFreeGuestsUsed}, สิทธิ์ 50% ${totalDiscountGuestsUsed})</li>
                                            </ul>
                                            
                                            <h3 style="margin-top: 25px; margin-bottom: 5px; color: #1e40af; border-left: 4px solid #1e40af; padding-left: 8px;">รายชื่อผู้ติดตามใหม่</h3>
                                            ${guestsTableHtml}

                                            <p style="margin-top: 30px; text-align: center;">คุณสามารถกดอนุมัติหรือปฏิเสธได้ทันทีจากปุ่มด้านล่างนี้</p>
                                            <div style="text-align: center; margin-top: 20px;">
                                                <a href="${approveLink}" style="background-color: #10b981; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; margin-right: 10px; display: inline-block;">✅ อนุมัติคำขอ</a>
                                                <a href="${rejectLink}" style="background-color: #ef4444; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">❌ ไม่อนุมัติ</a>
                                            </div>
                                        </div>
                                        <div style="background-color: #f1f5f9; color: #64748b; padding: 15px; text-align: center; font-size: 12px;">
                                            นี่คืออีเมลอัตโนมัติจากระบบ โปรดอย่าตอบกลับ
                                        </div>
                                    </div>
                                `
                            };
                            
                            try {
                                const info = await sendEmailViaGmailAPI(mailOptions);
                                console.log(`✅ [Email System] ส่งอีเมลแจ้งเตือน(ส่งใหม่)ถึง ${targetEmail} สำเร็จ (${info.messageId})`);
                            } catch (err) {
                                console.error(`❌ [Email System] ส่งอีเมลแจ้งเตือน(ส่งใหม่)ถึง ${targetEmail} ล้มเหลว:`, err.message);
                            }
                        });
                        
                        await Promise.all(emailPromises);
                    } catch (err) {
                        console.error(`❌ [Email System] ระบบส่งอีเมลขัดข้อง:`, err.message);
                    }
                })();

            } else {
                console.warn("⚠️ [Email System] ข้ามการส่งอีเมลขออนุมัติ: ไม่พบตั้งค่า Environment Variables (API Keys)");
            }
        }

    } catch (err) { 
        console.error("❌ [API Error] /book/:id:", err);
        res.status(500).json({ error: err.message }); 
    }
});

router.post('/admin/affiliate-book', requireAdmin, async (req, res) => {
    try {
        const { affiliateName, affiliateCompany, affiliateIdCard, affiliateIdCardImageUrl, visitDate, guests } = req.body;
        const adminUser = req.authUser.username;
        if (!Array.isArray(guests)) {
            return res.status(400).json({ error: 'รูปแบบรายชื่อผู้ติดตามไม่ถูกต้อง' });
        }
        const visitDateStr = parseBangkokDateStr(visitDate);
        const visit = visitDateStr ? toBangkokStorageDate(visitDateStr) : new Date(visitDate);
        visit.setHours(0,0,0,0);
        
        let processedGuests = [];
        for (const guest of guests) {
            processedGuests.push({
                fullName: guest.fullName,
                idCardNumber: guest.idCardNumber || '',
                idCardExpiry: guest.idCardExpiry || null,
                idCardImageUrl: guest.idCardImageUrl,
                ticketType: '50_DISCOUNT' 
            });
        }

        const bookingId = 'WP-AFF-' + Math.random().toString(36).substr(2, 6).toUpperCase();
        const booking = new WaterparkBooking({
            bookingId, 
            username: 'AFFILIATE', 
            bookingType: 'AFFILIATE', 
            affiliateName,
            affiliateCompany,
            affiliateIdCard: (affiliateIdCard || '').trim(),
            affiliateIdCardImageUrl: affiliateIdCardImageUrl || '',
            visitDate: visit, 
            isEmployeeEntering: true, 
            guests: processedGuests,
            totalFreeGuestsUsed: 0,
            totalDiscountGuestsUsed: processedGuests.length,
            status: 'Approved', 
            hrApprover: adminUser,
            approvalHistory: [
                { action: 'CREATED', actor: adminUser, note: 'สร้างรายการจองสำหรับพนักงานเครือ' },
                { action: 'HR_APPROVED', actor: adminUser, note: 'อนุมัติอัตโนมัติ (ทำรายการโดย Admin)' }
            ]
        });

        await booking.save();
        res.json({ success: true, booking });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.put('/cancel/:id', requireAuth, async (req, res) => {
    try {
        const booking = await WaterparkBooking.findById(req.params.id);
        if (!booking) return res.status(404).json({ error: 'ไม่พบรายการจอง' });
        if (req.authUser.role !== 'admin' && req.authUser.username !== booking.username) {
            return res.status(403).json({ error: 'ไม่มีสิทธิ์ยกเลิกรายการของผู้อื่น' });
        }
        
        if (booking.status !== 'Pending_Head' && booking.status !== 'Pending_HR' && booking.status !== 'Returned') {
            return res.status(400).json({ error: 'ไม่สามารถยกเลิกได้ เนื่องจากรายการถูกดำเนินการไปแล้ว' });
        }

        booking.status = 'Cancelled';
        booking.approvalHistory.push({ action: 'CANCELLED', actor: req.authUser.username, note: 'พนักงานยกเลิกรายการด้วยตนเอง' });

        await booking.save();
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/approvals/pending', requireAuth, async (req, res) => {
    try {
        const username = req.authUser.username;
        const role = req.authUser.role;
        let query = {};
        
        const escapedUser = escapeRegex(username);
        if (role === 'admin') {
            query.status = { $in: ['Pending_Head', 'Pending_HR'] };
        } else {
            const actorDoc = req.authUser;
            const orConds = [
                { status: 'Pending_Head', headApprover: { $regex: new RegExp(`(?:^|,)${escapedUser}(?:,|$)`) } }
            ];
            if (actorDoc && actorDoc.isHeadApprover) {
                const managedDepts = getHeadManagedDepartments(actorDoc);
                if (managedDepts.length > 0) {
                    const deptUsers = await User.find({
                        department: { $in: managedDepts },
                        username: { $ne: username }
                    }).select('username').lean();
                    const deptUsernames = deptUsers.map(u => u.username);
                    if (deptUsernames.length > 0) {
                        orConds.push({
                            status: 'Pending_Head',
                            isExecutiveApproval: { $ne: true },
                            isT5Approval: { $ne: true },
                            username: { $in: deptUsernames }
                        });
                    }
                }
            }
            if (actorDoc && actorDoc.isExecutiveApprover) {
                const managedExecDepts = getExecManagedDepartments(actorDoc);
                if (managedExecDepts.length > 0) {
                    const execDeptUsers = await User.find({
                        department: { $in: managedExecDepts },
                        username: { $ne: username }
                    }).select('username').lean();
                    const execDeptUsernames = execDeptUsers.map(u => u.username);
                    if (execDeptUsernames.length > 0) {
                        orConds.push({
                            status: 'Pending_Head',
                            isExecutiveApproval: true,
                            isT5Approval: { $ne: true },
                            username: { $in: execDeptUsernames }
                        });
                    }
                }
            }
            if (actorDoc && actorDoc.isT5Approver) {
                orConds.push({ status: 'Pending_Head', isT5Approval: true, username: { $ne: username } });
            }
            if (actorDoc && actorDoc.isHrApprover) {
                orConds.push({ status: 'Pending_HR', username: { $ne: username } });
            }
            query.$or = orConds;
        }

        const rawBookings = await WaterparkBooking.find(query).sort({ createdAt: 1 });
        const ownerUsernames = [...new Set(rawBookings.map(b => b.username).filter(u => u && u !== 'AFFILIATE'))];
        const owners = ownerUsernames.length > 0 ? await User.find({ username: { $in: ownerUsernames } }).select('username name department').lean() : [];
        const ownerMap = new Map(owners.map(u => [u.username, u]));

        const bangkokTodayStr = getBangkokParts().dateStr;
        const bookings = [];

        for (let bDoc of rawBookings) {
            const b = bDoc.toJSON();
            const owner = ownerMap.get(b.username);
            if (!b.employeeName) b.employeeName = owner?.name || b.affiliateName || b.username;
            if (!b.department) b.department = owner?.department || (b.bookingType === 'AFFILIATE' ? b.affiliateCompany : '-') || '-';

            for (let g of b.guests) {
                if (g.idCardNumber) g.idCardNumber = maskIdCard(decrypt(g.idCardNumber));
                let expiryDateToCheck = g.idCardExpiry;

                if (!expiryDateToCheck) {
                    const rel = await WaterparkRelative.findOne({ username: b.username, fullName: g.fullName, isActive: true });
                    if (rel) expiryDateToCheck = rel.idCardExpiry;
                }

                if (expiryDateToCheck) {
                    const expStr = parseBangkokDateStr(expiryDateToCheck);
                    g.isExpired = Boolean(expStr && expStr < bangkokTodayStr);
                } else {
                    g.isExpired = false;
                }
            }
            bookings.push(b);
        }

        res.json(bookings);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/approvals/action', requireAuth, async (req, res) => {
    try {
        const { bookingId, action, reason } = req.body;
        const adminUser = req.authUser.username;
        const booking = await WaterparkBooking.findById(bookingId);
        if (!booking) return res.status(404).json({ error: 'ไม่พบรายการจอง' });

        const perm = await verifyWaterparkApprovalActor(booking, adminUser);
        if (!perm.ok) {
            return res.status(perm.status).json({ error: perm.message });
        }

        if (action === 'REJECT') {
            booking.status = 'Rejected';
            booking.rejectReason = `ปฏิเสธโดย ${adminUser}: ${reason}`;
            booking.approvalHistory.push({ action: 'REJECTED', actor: adminUser, note: `ปฏิเสธ: ${reason}` });
        } else if (action === 'APPROVE') {
            const bangkokTodayStr = getBangkokParts().dateStr;
            let hasExpired = false;
            
            for (let g of booking.guests) {
                let exp = g.idCardExpiry;
                if (!exp) {
                    const rel = await WaterparkRelative.findOne({ username: booking.username, fullName: g.fullName, isActive: true });
                    if (rel) exp = rel.idCardExpiry;
                }
                if (exp) {
                    const expStr = parseBangkokDateStr(exp);
                    if (expStr && expStr < bangkokTodayStr) {
                        hasExpired = true;
                        break;
                    }
                }
            }

            if (hasExpired) {
                return res.status(400).json({ error: 'ไม่อนุมัติ: มีผู้ติดตามที่บัตรประชาชนหมดอายุ กรุณาคลิก "ให้แก้ไขใหม่" แทน' });
            }

            if (booking.isT5Approval || booking.status === 'Pending_HR') {
                booking.status = 'Approved';
                booking.hrApprover = adminUser;
                const approveNote = booking.isT5Approval
                    ? 'ผู้อนุมัติระดับ T5 อนุมัติสมบูรณ์ทันที'
                    : 'ฝ่ายบุคคล (HR) อนุมัติขั้นสุดท้าย';
                booking.approvalHistory.push({ action: 'HR_APPROVED', actor: adminUser, note: approveNote });
            } else {
                booking.status = 'Pending_HR';
                const step1Note = booking.isExecutiveApproval
                    ? 'ผู้บริหาร (Director) ตรวจสอบและอนุมัติแล้ว (ส่งต่อฝ่ายบุคคล)'
                    : 'หัวหน้าแผนกตรวจสอบและอนุมัติแล้ว';
                booking.approvalHistory.push({ action: 'HEAD_APPROVED', actor: adminUser, note: step1Note });
            }
        } else {
            return res.status(400).json({ error: 'คำสั่ง action ไม่ถูกต้อง' });
        }

        await booking.save();
        res.json({ success: true, booking });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/approvals/return', requireAuth, async (req, res) => {
    try {
        const { bookingId, reason } = req.body;
        const adminUser = req.authUser.username;
        const booking = await WaterparkBooking.findById(bookingId);
        if (!booking) return res.status(404).json({ error: 'ไม่พบรายการจอง' });

        const perm = await verifyWaterparkApprovalActor(booking, adminUser);
        if (!perm.ok) {
            return res.status(perm.status).json({ error: perm.message });
        }

        booking.status = 'Returned';
        booking.rejectReason = `ให้แก้ไขใหม่โดย ${adminUser}: ${reason || 'ข้อมูลไม่ถูกต้อง'}`;
        
        booking.approvalHistory.push({ action: 'RETURNED', actor: adminUser, note: `ตีกลับให้แก้ไข: ${reason}` });

        await booking.save();
        res.json({ success: true, booking });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/audit/:id', requireAuth, async (req, res) => {
    try {
        const booking = await WaterparkBooking.findById(req.params.id);
        if (!booking) return res.status(404).json({ error: 'ไม่พบรายการจอง' });
        if (booking.username !== req.authUser.username && !isWaterparkApprover(req.authUser)) {
            return res.status(403).json({ error: 'ไม่มีสิทธิ์เข้าถึงเอกสารอนุมัติรายการนี้' });
        }
        const payload = booking.toJSON();
        const usernamesToResolve = new Set();
        if (booking.username && booking.username !== 'AFFILIATE') usernamesToResolve.add(booking.username);
        (booking.approvalHistory || []).forEach(h => {
            if (h && h.actor && h.actor !== 'SYSTEM') usernamesToResolve.add(h.actor);
        });
        const actorNameMap = {};
        if (usernamesToResolve.size > 0) {
            const matchedUsers = await User.find({ username: { $in: [...usernamesToResolve] } }).select('username name').lean();
            matchedUsers.forEach(u => { actorNameMap[u.username] = u.name; });
        }
        payload.actorNameMap = actorNameMap;
        payload.requesterFullName = booking.bookingType === 'AFFILIATE'
            ? `${booking.affiliateName || ''} (เครือ ${booking.affiliateCompany || ''})`
            : (actorNameMap[booking.username] || booking.employeeName || booking.username);
        res.json(payload);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/reports/by-month', requireAdmin, async (req, res) => {
    try {
        const monthParam = req.query.month; // Expected format: YYYY-MM
        if (!monthParam) return res.status(400).json({ error: 'กรุณาระบุเดือน (YYYY-MM)' });

        if (!/^\d{4}-\d{2}$/.test(monthParam)) return res.status(400).json({ error: 'รูปแบบเดือนต้องเป็น YYYY-MM' });
        const { start: startOfMonth, end: endOfMonth } = getBangkokMonthBounds(monthParam);

        const bookings = await WaterparkBooking.find({
            visitDate: { $gte: startOfMonth, $lte: endOfMonth },
            status: 'Approved'
        });

        // Group by Bangkok date string (YYYY-MM-DD)
        const summaryMap = {};

        bookings.forEach(b => {
            const dateStr = parseBangkokDateStr(b.visitDate);
            if (!dateStr) return;
            if (!summaryMap[dateStr]) {
                summaryMap[dateStr] = {
                    date: dateStr,
                    totalBookings: 0,
                    totalEmployeesEntering: 0,
                    totalGuests: 0,
                    totalFreeGuestsUsed: 0,
                    totalDiscountGuestsUsed: 0
                };
            }
            
            const daySum = summaryMap[dateStr];
            daySum.totalBookings += 1;
            if (b.isEmployeeEntering) daySum.totalEmployeesEntering += 1;
            daySum.totalGuests += b.guests.length;
            daySum.totalFreeGuestsUsed += b.totalFreeGuestsUsed || 0;
            daySum.totalDiscountGuestsUsed += b.totalDiscountGuestsUsed || 0;
        });

        // Convert map to sorted array
        const reportData = Object.values(summaryMap).sort((a, b) => new Date(a.date) - new Date(b.date));

        res.json(reportData);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/reports/by-date', requireAdmin, async (req, res) => {
    try {
        const dateParam = req.query.date;
        if (!dateParam) return res.status(400).json({ error: 'กรุณาระบุวันที่' });

        const targetDateStr = parseBangkokDateStr(dateParam);
        if (!targetDateStr) return res.status(400).json({ error: 'รูปแบบวันที่ไม่ถูกต้อง' });
        const { start: startOfDay, end: endOfDay } = getBangkokDayBounds(targetDateStr);

        const bookings = await WaterparkBooking.find({
            visitDate: { $gte: startOfDay, $lte: endOfDay },
            status: 'Approved'
        });

        let reportData = [];

        for (let b of bookings) {
            let dept = 'ไม่ระบุแผนก';
            let empName = b.username;

            if (b.bookingType === 'AFFILIATE') {
                dept = `[เครือ] ${b.affiliateCompany || 'ไม่ระบุ'}`;
                empName = b.affiliateName;
            } else {
                const user = await User.findOne({ username: b.username });
                if (user) {
                    dept = user.department || 'ไม่ระบุแผนก';
                    empName = user.name;
                }
            }

            let guestList = [];

            for (let g of b.guests) {
                let idCard = g.idCardNumber || '';
                if (!idCard) {
                    const rel = await WaterparkRelative.findOne({ username: b.username, fullName: g.fullName, isActive: true });
                    if (rel && rel.idCardNumber) idCard = rel.idCardNumber;
                }

                guestList.push({
                    name: g.fullName,
                    idCard: idCard,
                    type: g.ticketType === 'FREE' ? 'ฟรี' : 'สิทธิ์ 50%'
                });
            }

            reportData.push({
                _id: b._id,
                bookingId: b.bookingId,
                username: b.username,
                department: dept,
                employeeName: empName,
                isEmployeeEntering: b.isEmployeeEntering,
                guests: guestList,
                bookingType: b.bookingType || 'NORMAL',
                affiliateIdCard: b.affiliateIdCard || '',
                affiliateIdCardImageUrl: b.affiliateIdCardImageUrl || ''
            });
        }

        res.json({ date: startOfDay, data: reportData });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.put('/admin/cancel/:id', requireAuth, async (req, res) => {
    try {
        const booking = await WaterparkBooking.findById(req.params.id);
        if (!booking) return res.status(404).json({ error: 'ไม่พบรายการจอง' });

        const canCancel =
            req.authUser.role === 'admin' ||
            (req.authUser.isHrApprover === true && !booking.isT5Approval && booking.status === 'Pending_HR' && booking.username !== req.authUser.username);
        if (!canCancel) {
            return res.status(403).json({ error: 'เฉพาะ Admin หรือฝ่ายบุคคล (HR) ในขั้นตอนที่รับผิดชอบเท่านั้นที่ยกเลิกรายการได้' });
        }
        const bangkokTodayStr = getBangkokParts().dateStr;
        const visitStr = parseBangkokDateStr(booking.visitDate);
        if (visitStr && visitStr <= bangkokTodayStr) {
            return res.status(400).json({ error: 'ไม่สามารถยกเลิกได้ เนื่องจากถึงวันที่ขอเข้าใช้บริการแล้ว' });
        }

        const actorName = req.authUser.username;
        booking.status = 'Cancelled';
        booking.rejectReason = `ยกเลิกโดยแอดมิน: ${actorName}`;
        booking.approvalHistory.push({ action: 'CANCELLED', actor: actorName, note: 'แอดมินยกเลิกรายการ' });

        await booking.save();
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.put('/admin/remove-guest/:id', requireAuth, async (req, res) => {
    try {
        const { guestIndex } = req.body;
        const adminUser = req.authUser.username;
        const booking = await WaterparkBooking.findById(req.params.id);
        if (!booking) return res.status(404).json({ error: 'ไม่พบรายการจอง' });

        const canEdit =
            req.authUser.role === 'admin' ||
            (req.authUser.isHrApprover === true && !booking.isT5Approval && booking.status === 'Pending_HR' && booking.username !== req.authUser.username);
        if (!canEdit) {
            return res.status(403).json({ error: 'เฉพาะ Admin หรือฝ่ายบุคคล (HR) ในขั้นตอนที่รับผิดชอบเท่านั้นที่แก้ไขรายการได้' });
        }
        const bangkokTodayStr = getBangkokParts().dateStr;
        const visitStr = parseBangkokDateStr(booking.visitDate);
        if (visitStr && visitStr <= bangkokTodayStr) {
            return res.status(400).json({ error: 'ไม่สามารถแก้ข้อมูลได้ เนื่องจากถึงวันที่ขอเข้าใช้บริการแล้ว' });
        }

        if (guestIndex < 0 || guestIndex >= booking.guests.length) {
            return res.status(400).json({ error: 'ไม่พบข้อมูลผู้ติดตามที่ต้องการลบ' });
        }

        const removedGuest = booking.guests[guestIndex];
        
        if (removedGuest.idCardImageUrl && removedGuest.idCardImageUrl !== 'DELETED') {
            const isRelative = await WaterparkRelative.exists({ idCardImageUrl: removedGuest.idCardImageUrl });
            if (!isRelative) {
                await deleteStoredImage(removedGuest.idCardImageUrl);
            }
        }
        
        if (removedGuest.ticketType === 'FREE') {
            booking.totalFreeGuestsUsed = Math.max(0, (booking.totalFreeGuestsUsed || 0) - 1);
        } else if (removedGuest.ticketType === '50_DISCOUNT') {
            booking.totalDiscountGuestsUsed = Math.max(0, (booking.totalDiscountGuestsUsed || 0) - 1);
        }

        const guestName = removedGuest.fullName;
        booking.guests.splice(guestIndex, 1);

        booking.approvalHistory.push({ action: 'EDITED', actor: adminUser, note: `แอดมินลบผู้ติดตาม: ${guestName}` });

        if (booking.guests.length === 0 && !booking.isEmployeeEntering) {
            booking.status = 'Cancelled';
            booking.rejectReason = `ยกเลิกอัตโนมัติ (ลบผู้ใช้สิทธิ์หมดแล้ว) โดยแอดมิน: ${adminUser}`;
            booking.approvalHistory.push({ action: 'CANCELLED', actor: 'SYSTEM', note: 'ยกเลิกอัตโนมัติเนื่องจากลบผู้ติดตามหมดแล้ว' });
        }

        await booking.save();
        res.json({ success: true, booking });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/admin/relatives/:username', requireAdmin, async (req, res) => {
    try {
        const relatives = await WaterparkRelative.find({ username: req.params.username }).sort({ createdAt: -1 });
        res.json(relatives);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

cron.schedule('0 17 * * 0', async () => {
    try {
        console.log('[Cron Job] Weekly PDF Report & Cleanup starting (Sunday 17:00)...');
        
        if (!process.env.EMAIL_USER || !process.env.GMAIL_REFRESH_TOKEN || !process.env.REPORT_EMAIL_TO) {
            console.error('[Cron Job] ไม่ได้ตั้งค่า EMAIL ในระบบ (.env) ข้ามการส่งอีเมล');
            return;
        }

        const bangkokTodayStr = getBangkokParts().dateStr;
        const { start: bangkokTodayStart } = getBangkokDayBounds(bangkokTodayStr);

        const bookings = await WaterparkBooking.find({
            visitDate: { $lt: bangkokTodayStart },
            status: { $in: ['Approved', 'Rejected', 'Cancelled'] },
            $or: [
                { 'guests.idCardImageUrl': { $regex: '^/uploads/images/' } },
                { affiliateIdCardImageUrl: { $regex: '^/uploads/images/' } }
            ]
        });

        if (bookings.length === 0) {
            console.log('[Cron Job] สัปดาห์นี้ไม่มีรูปให้เคลียร์หรือรายงาน');
            return;
        }

        const doc = new PDFDocument({ margin: 50 });
        const buffers = [];
        doc.on('data', buffers.push.bind(buffers));

        const fontPath = path.join(__dirname, '../fonts/THSarabunNew.ttf');
        if (fs.existsSync(fontPath)) {
            doc.registerFont('THSarabunNew', fontPath);
            doc.font('THSarabunNew');
        } else {
            console.warn('[Cron Job] ⚠️ ไม่พบไฟล์ฟอนต์ THSarabunNew.ttf ในโฟลเดอร์ fonts/ จะใช้ฟอนต์เริ่มต้นแทน');
        }

        doc.fontSize(22).text('รายงานตรวจสอบรายชื่อบุคคลภายนอกเข้าสวนน้ำ', { align: 'center' });
        doc.fontSize(14).text(`สร้างรายงานเมื่อ: ${new Date().toLocaleString('th-TH')}`, { align: 'center' });
        doc.moveDown(2);

        let hasValidImages = false;
        const externalGuestImages = new Set();

        for (let b of bookings) {
            if (b.bookingType === 'AFFILIATE' && isStoredImageUrl(b.affiliateIdCardImageUrl)) {
                hasValidImages = true;
                externalGuestImages.add(b.affiliateIdCardImageUrl);
                doc.fontSize(16).text(`รหัสการจอง (Booking ID): ${b.bookingId}`);
                doc.fontSize(14).text(`พนักงานในเครือ: ${b.affiliateName} (เครือ ${b.affiliateCompany})`);
                doc.text(`เลขบัตรประชาชน: ${b.affiliateIdCard || 'ไม่ระบุ'}`);
                doc.moveDown(0.5);
                const empImgBuffer = await fetchImageBuffer(b.affiliateIdCardImageUrl);
                if (empImgBuffer) {
                    try { doc.image(empImgBuffer, { fit: [300, 200], align: 'left' }); }
                    catch (e) { doc.text('[ ไม่สามารถโหลดภาพลง PDF ได้ ]'); }
                } else {
                    doc.text('[ ไม่พบไฟล์รูปภาพจาก URL ]');
                }
                doc.moveDown(2);
            }
            for (let g of b.guests) {
                if (isStoredImageUrl(g.idCardImageUrl)) {
                    
                    const isRelative = await WaterparkRelative.exists({ idCardImageUrl: g.idCardImageUrl });
                    
                    if (!isRelative) {
                        hasValidImages = true;
                        externalGuestImages.add(g.idCardImageUrl); 

                        doc.fontSize(16).text(`รหัสการจอง (Booking ID): ${b.bookingId}`);
                        
                        const requesterText = b.bookingType === 'AFFILIATE' ? `${b.affiliateName} (เครือ ${b.affiliateCompany})` : b.username;
                        doc.fontSize(14).text(`พนักงานที่ขอสิทธิ์: ${requesterText}`);
                        
                        doc.text(`ชื่อผู้ติดตาม: ${g.fullName}`);
                        doc.text(`เลขบัตรประชาชน: ${g.idCardNumber || 'ไม่ระบุ'}`);
                        doc.moveDown(0.5);

                        const imgBuffer = await fetchImageBuffer(g.idCardImageUrl);
                        if (imgBuffer) {
                            try {
                                doc.image(imgBuffer, { fit: [300, 200], align: 'left' });
                            } catch(e) {
                                doc.text('[ ไม่สามารถโหลดภาพลง PDF ได้ ]');
                            }
                        } else {
                            doc.text('[ ไม่พบไฟล์รูปภาพจาก URL ]');
                        }
                        doc.moveDown(2);
                    }
                }
            }
        }

        const pdfPromise = new Promise((resolve) => {
            doc.on('end', () => {
                resolve(Buffer.concat(buffers));
            });
        });
        doc.end();
        const pdfBuffer = await pdfPromise;

        let shouldDeleteImages = !hasValidImages;
        if (hasValidImages) {
            try {
                await sendEmailViaGmailAPI({
                    from: `"Uniform & Waterpark System" <${process.env.EMAIL_USER}>`,
                    to: process.env.REPORT_EMAIL_TO,
                    subject: 'รายงานตรวจสอบและลบรูปบุคคลภายนอกสวนน้ำ (อัตโนมัติ)',
                    text: 'นี่คืออีเมลอัตโนมัติจากระบบ\n\nแนบไฟล์รายงาน PDF ประจำสัปดาห์ สำหรับตรวจสอบรูปบัตรประชาชนบุคคลภายนอกที่เข้าใช้งานสวนน้ำ\nระบบได้ทำการส่งรูปและทำการ "ลบรูปออกจากระบบคลังภาพ" เรียบร้อยแล้วเพื่อความปลอดภัยของข้อมูล (PDPA)',
                    attachments: [
                        {
                            filename: `Waterpark_Report_${bangkokTodayStr}.pdf`,
                            content: pdfBuffer,
                            contentType: 'application/pdf'
                        }
                    ]
                });
                shouldDeleteImages = true;
                console.log('[Cron Job] Weekly report email sent successfully.');
            } catch (err) {
                console.error('[Cron Job] Weekly report email failed (images preserved for retry):', err.message);
            }
        }

        if (!shouldDeleteImages) return;

        let deletedCount = 0;
        for (let b of bookings) {
            let isModified = false;
            if (b.affiliateIdCardImageUrl && externalGuestImages.has(b.affiliateIdCardImageUrl)) {
                await deleteStoredImage(b.affiliateIdCardImageUrl);
                b.affiliateIdCardImageUrl = 'DELETED';
                isModified = true;
                deletedCount++;
            }
            for (let g of b.guests) {
                if (g.idCardImageUrl && externalGuestImages.has(g.idCardImageUrl)) {
                    await deleteStoredImage(g.idCardImageUrl);
                    g.idCardImageUrl = 'DELETED'; 
                    isModified = true;
                    deletedCount++;
                }
            }
            if (isModified) {
                await b.save();
            }
        }

        console.log(`[Cron Job] Cleanup complete. Deleted ${deletedCount} images.`);

    } catch (error) {
        console.error('[Cron Job] Error during weekly cleanup:', error);
    }
}, {
    scheduled: true,
    timezone: "Asia/Bangkok"
});

cron.schedule('0 8 * * *', async () => {
    try {
        console.log('[Cron Job] Daily Admissions Report starting...');
        
        const targetEmail = process.env.ADMISSIONS_EMAIL_TO || process.env.REPORT_EMAIL_TO;

        if (!process.env.EMAIL_USER || !process.env.GMAIL_REFRESH_TOKEN || !targetEmail) {
            console.error('[Cron Job] ไม่ได้ตั้งค่า EMAIL ข้ามการส่งอีเมลรายวัน');
            return;
        }

        const bangkokTodayStr = getBangkokParts().dateStr;
        const { start: startOfDay, end: endOfDay } = getBangkokDayBounds(bangkokTodayStr);

        const bookings = await WaterparkBooking.find({
            visitDate: { $gte: startOfDay, $lte: endOfDay },
            status: 'Approved'
        });

        if (bookings.length === 0) {
            console.log('[Cron Job] วันนี้ไม่มีรายการจองเข้าสวนน้ำที่ได้รับการอนุมัติ');
            return;
        }

        const grouped = {};
        for (let b of bookings) {
            let dept = 'ไม่ระบุแผนก';
            let empName = b.username;
            
            if (b.bookingType === 'AFFILIATE') {
                dept = `[เครือ] ${b.affiliateCompany || 'ไม่ระบุ'}`;
                empName = b.affiliateName;
            } else {
                const user = await User.findOne({ username: b.username });
                dept = user ? (user.department || 'ไม่ระบุแผนก') : 'ไม่ระบุแผนก';
                empName = user ? user.name : b.username;
            }
            
            if (!grouped[dept]) grouped[dept] = [];
            grouped[dept].push({ ...b.toObject(), employeeName: empName, isAffiliate: b.bookingType === 'AFFILIATE' });
        }

        const doc = new PDFDocument({ margin: 30, size: 'A4', layout: 'landscape' });
        const buffers = [];
        doc.on('data', buffers.push.bind(buffers));

        const fontPath = path.join(__dirname, '../fonts/THSarabunNew.ttf');
        const hasThaiFont = fs.existsSync(fontPath);
        if (hasThaiFont) {
            doc.registerFont('THSarabunNew', fontPath);
            doc.font('THSarabunNew');
        }

        const dateStr = toBangkokStorageDate(bangkokTodayStr).toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Asia/Bangkok' });

        let y = 30;

        function drawDottedLine(startX, startY, endX) {
            doc.moveTo(startX, startY).lineTo(endX, startY).dash(2, { space: 2 }).stroke('#cccccc').undash();
        }

        function drawTableHeader() {
            doc.rect(30, y, 780, 25).fillAndStroke('#f1f5f9', '#999999');
            doc.fillColor('#000000').fontSize(14);
            if (hasThaiFont) doc.font('THSarabunNew');
            
            doc.text('ลำดับ', 30, y + 6, { width: 40, align: 'center' });
            doc.text('ชื่อพนักงาน', 70, y + 6, { width: 115, align: 'center' });
            doc.text('ชื่อผู้ใช้สิทธิ์', 185, y + 6, { width: 155, align: 'center' });
            doc.text('ประเภทสิทธิ์', 340, y + 6, { width: 80, align: 'center' });
            doc.text('เลขบัตรประชาชน', 420, y + 6, { width: 115, align: 'center' });
            doc.text('ลายเซ็นผู้ใช้สิทธิ์', 535, y + 6, { width: 115, align: 'center' });
            doc.text('รับทราบโดย (Admissions)', 650, y + 6, { width: 160, align: 'center' });

            doc.moveTo(70, y).lineTo(70, y + 25).stroke('#999999');
            doc.moveTo(185, y).lineTo(185, y + 25).stroke('#999999');
            doc.moveTo(340, y).lineTo(340, y + 25).stroke('#999999');
            doc.moveTo(420, y).lineTo(420, y + 25).stroke('#999999');
            doc.moveTo(535, y).lineTo(535, y + 25).stroke('#999999');
            doc.moveTo(650, y).lineTo(650, y + 25).stroke('#999999');
            
            y += 25;
        }

        function checkPageAdd(heightNeeded) {
            if (y + heightNeeded > 550) {
                doc.addPage({ margin: 30, size: 'A4', layout: 'landscape' });
                y = 30;
                drawTableHeader();
            }
        }

        doc.fontSize(20).text('เอกสารลงนามผู้รับสิทธิ์สวัสดิการเข้าสวนน้ำ (สำหรับแผนก Admissions)', 30, y, { align: 'center' });
        y += 25;
        doc.fontSize(16).fillColor('#555555').text(`ประจำวันที่เข้าใช้บริการ: ${dateStr}`, 30, y, { align: 'center' });
        y += 35;

        drawTableHeader();

        let globalIndex = 1;
        const sortedDepts = Object.keys(grouped).sort();

        for (const dept of sortedDepts) {
            checkPageAdd(25);
            doc.rect(30, y, 780, 25).fillAndStroke('#e2e8f0', '#999999');
            doc.fillColor('#000000').fontSize(14);
            if (hasThaiFont) doc.font('THSarabunNew');
            doc.text(`แผนก: ${dept}`, 40, y + 6, { width: 760, align: 'left' });
            y += 25;

            for (const booking of grouped[dept]) {
                const totalRows = (booking.isEmployeeEntering ? 1 : 0) + booking.guests.length;
                if (totalRows === 0) continue;
                
                checkPageAdd(totalRows * 25);
                const empStartY = y;

                if (booking.isEmployeeEntering) {
                    const currentY = y;
                    doc.rect(185, currentY, 625, 25).stroke('#999999');
                    
                    const empLabel = booking.isAffiliate ? '(พนักงานเครือ)' : '(พนักงาน)';
                    
                    doc.fillColor('#000000').text(`${booking.employeeName} ${empLabel}`, 195, currentY + 6, { width: 135 });
                    doc.fillColor('#2563eb').text(`เข้าฟรี`, 340, currentY + 6, { width: 80, align: 'center' });
                    doc.fillColor('#000000').text(booking.affiliateIdCard || `-`, 420, currentY + 6, { width: 115, align: 'center' });
                    
                    drawDottedLine(545, currentY + 18, 640);
                    drawDottedLine(660, currentY + 18, 800);

                    doc.moveTo(340, currentY).lineTo(340, currentY + 25).stroke('#999999');
                    doc.moveTo(420, currentY).lineTo(420, currentY + 25).stroke('#999999');
                    doc.moveTo(535, currentY).lineTo(535, currentY + 25).stroke('#999999');
                    doc.moveTo(650, currentY).lineTo(650, currentY + 25).stroke('#999999');

                    y += 25;
                }

                for (const guest of booking.guests) {
                    const currentY = y;
                    doc.rect(185, currentY, 625, 25).stroke('#999999');
                    
                    let idCard = guest.idCardNumber || '';
                    if (!idCard) {
                        const rel = await WaterparkRelative.findOne({ username: booking.username, fullName: guest.fullName, isActive: true });
                        if (rel && rel.idCardNumber) idCard = rel.idCardNumber;
                    }
                    
                    const tType = guest.ticketType === 'FREE' ? 'ฟรี' : 'สิทธิ์ 50%';
                    const typeColor = guest.ticketType === 'FREE' ? '#059669' : '#d97706';

                    doc.fillColor('#000000').text(guest.fullName, 195, currentY + 6, { width: 135 });
                    doc.fillColor(typeColor).text(tType, 340, currentY + 6, { width: 80, align: 'center' });
                    doc.fillColor('#000000').text(idCard || '-', 420, currentY + 6, { width: 115, align: 'center' });
                    
                    drawDottedLine(545, currentY + 18, 640);
                    drawDottedLine(660, currentY + 18, 800);

                    doc.moveTo(340, currentY).lineTo(340, currentY + 25).stroke('#999999');
                    doc.moveTo(420, currentY).lineTo(420, currentY + 25).stroke('#999999');
                    doc.moveTo(535, currentY).lineTo(535, currentY + 25).stroke('#999999');
                    doc.moveTo(650, currentY).lineTo(650, currentY + 25).stroke('#999999');

                    y += 25;
                }
                
                const empEndY = y;
                const empHeight = empEndY - empStartY;
                
                doc.rect(30, empStartY, 40, empHeight).stroke('#999999'); 
                doc.rect(70, empStartY, 115, empHeight).stroke('#999999'); 

                const textY = empStartY + (empHeight / 2) - 8;
                doc.fillColor('#000000').text(`${globalIndex++}`, 30, textY, { width: 40, align: 'center' });
                doc.text(`${booking.employeeName}`, 75, textY, { width: 105, align: 'left' });
            }
        }

        doc.fontSize(12).fillColor('#666666').text(`พิมพ์โดย: ระบบอัตโนมัติ | เวลา: ${new Date().toLocaleString('th-TH')}`, 30, 560, { width: 780, align: 'right' });

        const pdfPromise = new Promise((resolve) => {
            doc.on('end', () => resolve(Buffer.concat(buffers)));
        });
        doc.end();
        const pdfBuffer = await pdfPromise;

        try {
            await sendEmailViaGmailAPI({
                from: `"Uniform & Waterpark System" <${process.env.EMAIL_USER}>`,
                to: targetEmail,
                subject: `[อัตโนมัติ] ใบลงนามรับสิทธิ์เข้าสวนน้ำประจำวัน (${dateStr})`,
                text: `เรียน แผนก Admissions,\n\nระบบขอส่งไฟล์ "ใบลงนามผู้รับสิทธิ์สวัสดิการเข้าสวนน้ำ" ประจำวันนี้ (${dateStr})\nรูปแบบไฟล์ถูกจัดเตรียมในรูปแบบตาราง (แนวนอน) พร้อมให้สั่งพิมพ์ (Print) ทันทีครับ\n\n(อีเมลฉบับนี้ส่งโดยระบบอัตโนมัติ)`,
                attachments: [{
                    filename: `Admissions_Signature_Form_${bangkokTodayStr}.pdf`,
                    content: pdfBuffer,
                    contentType: 'application/pdf'
                }]
            });
            console.log('[Cron Job] Daily Admissions Report email sent successfully.');
        } catch (err) {
            console.error('[Cron Job] Daily Admissions Report email failed:', err.message);
        }

    } catch (error) {
        console.error('[Cron Job] Error during daily admissions report:', error);
    }
}, {
    scheduled: true,
    timezone: "Asia/Bangkok" 
});


// ==========================================
// 🚀 ADMIN PROXY BOOKING (For Tier3_Director)
// ==========================================

// 1. Get all Tier3_Directors
router.get('/admin/directors', requireAdmin, async (req, res) => {
    try {
        const directors = await User.find({ positionLevel: 'Tier3_Director' }).select('username name department');
        res.json(directors);
    } catch (err) {
        console.error("❌ [API Error] /admin/directors:", err);
        res.status(500).json({ error: err.message });
    }
});

// 2. Proxy Booking
router.post('/admin/proxy-book', requireAdmin, async (req, res) => {
    try {
        const { targetUsername, visitDate, guests } = req.body;
        const adminUser = req.authUser.username;
        
        const bangkokTodayStr = getBangkokParts().dateStr;
        const visitDateStr = parseBangkokDateStr(visitDate);
        if (!visitDateStr) return res.status(400).json({ error: 'รูปแบบวันที่เข้าใช้บริการไม่ถูกต้อง' });
        if (visitDateStr < bangkokTodayStr) return res.status(400).json({ error: 'ไม่สามารถทำรายการจองย้อนหลังได้' });
        const visitStorageDate = toBangkokStorageDate(visitDateStr);

        const user = await User.findOne({ username: targetUsername });
        if (!user) return res.status(404).json({ error: 'ไม่พบผู้ใช้งาน' });
        
        if (user.positionLevel !== 'Tier3_Director') {
            return res.status(400).json({ error: 'สามารถจองแทนได้เฉพาะตำแหน่ง Tier3_Director เท่านั้น' });
        }

        const bookingId = 'WP-' + Date.now();
        
        let freeUsed = 0;
        let discountUsed = 0;
        const validGuests = guests && Array.isArray(guests) ? guests : [];
        
        validGuests.forEach(g => {
            if (g.ticketType === 'FREE') freeUsed++;
            if (g.ticketType === '50_DISCOUNT') discountUsed++;
        });

        // Set status to Pending_HR explicitly
        const status = 'Pending_HR';

        const newBooking = new WaterparkBooking({
            bookingId,
            username: user.username,
            employeeName: user.name,
            department: user.department || '-',
            visitDate: visitStorageDate,
            isEmployeeEntering: true,
            guests: validGuests,
            totalFreeGuestsUsed: freeUsed,
            totalDiscountGuestsUsed: discountUsed,
            isUrgent: false, // Override urgent checks
            urgentReason: 'ทำรายการแทนโดย Admin',
            status,
            approvalHistory: [
                {
                    action: 'PROXY_BOOKED',
                    actor: adminUser || 'Admin',
                    note: `ทำรายการแทน ${user.name}`
                }
            ]
        });

        await newBooking.save();
        res.json({ success: true, bookingId });
    } catch (err) {
        console.error("❌ [API Error] /admin/proxy-book:", err);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;