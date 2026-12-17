require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https'); 
const iconv = require('iconv-lite'); 
const cron = require('node-cron');
const {
    getBackupConfig,
    runDatabaseBackup,
    listDatabaseBackups,
    resolveSafeBackupPath
} = require('./utils/dbBackup');

// ==========================================
// 📂 MODELS (นำเข้าฐานข้อมูล)
// ==========================================
const User = require('./models/User');
const Stock = require('./models/Stock');
const Request = require('./models/Request');
const Log = require('./models/Log');
const StockTransaction = require('./models/StockTransaction');
const PasswordReset = require('./models/PasswordReset');

// ==========================================
// 📂 ROUTERS & UTILS
// ==========================================
const WaterparkBooking = require('./models/WaterparkBooking');
const WaterparkRelative = require('./models/WaterparkRelative');

const waterparkRoutes = require('./routes/waterpark');
const liffRoutes = require('./routes/liff');
const { sendPushMessage } = require('./lineNotify');
const {
    hashPassword,
    verifyPassword,
    isLegacyPlaintextPassword,
    signSessionToken,
    createAttachAuthMiddleware,
    verifyLineWebhookSignature,
    requireAuth,
    requireAdmin,
    createRateLimiter,
    escapeRegex
} = require('./utils/auth');
const {
    getBangkokParts,
    addDaysToDateStr,
    isWithinTimeRange,
    getOrCreateSystemSettings
} = require('./utils/timeHelper');

const app = express();
app.set('trust proxy', 1);

// 🔒 จำกัด CORS เฉพาะโดเมนจริงของระบบ (Vercel Frontend, Tailscale Funnel Backend, และ localhost สำหรับพัฒนา)
const ALLOWED_ORIGINS = new Set([
    'https://staff-benefits-vananava.vercel.app',
    'https://vana-vir-app04.tail0f9b11.ts.net'
]);
[process.env.FRONTEND_URL, process.env.BACKEND_URL, ...(process.env.ALLOWED_ORIGINS || '').split(',')]
    .map(v => String(v || '').trim())
    .filter(Boolean)
    .forEach(raw => {
        try {
            ALLOWED_ORIGINS.add(new URL(raw).origin);
        } catch (_) {
            ALLOWED_ORIGINS.add(raw.replace(/\/+$/, ''));
        }
    });

app.use(cors({
    origin: (origin, callback) => {
        // อนุญาตคำขอแบบ same-origin หรือ server-to-server (ไม่มี Origin header เช่น LINE Webhook / ping)
        if (!origin) return callback(null, true);
        if (ALLOWED_ORIGINS.has(origin)) return callback(null, true);
        if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return callback(null, true);
        console.warn(`🚫 [CORS Blocked] Origin: ${origin}`);
        return callback(null, false);
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    exposedHeaders: ['Content-Disposition']
}));

app.use(express.json({
    verify: (req, res, buf) => {
        req.rawBody = buf;
    }
}));
app.use(createAttachAuthMiddleware(User));

// เปิดใช้งาน API ของระบบสวนน้ำ
app.use('/api/waterpark', waterparkRoutes);

// เปิดใช้งาน API ของระบบ LIFF
app.use('/api/liff', liffRoutes);

// เส้นทางสำหรับปลุกเซิร์ฟเวอร์ (Keep Awake)
app.get('/api/ping', (req, res) => res.json({ status: 'ok', message: 'Server is awake' }));

// ==========================================
// ⚙️ SYSTEM SETTINGS & MENU MANAGEMENT
// ==========================================
app.get('/api/settings', async (req, res) => {
    try {
        const settings = await getOrCreateSystemSettings();
        const now = getBangkokParts();
        const withinHours = !settings.bookingHoursEnabled ||
            isWithinTimeRange(now.totalMinutes, settings.bookingOpenTime, settings.bookingCloseTime);
        const minDaysAhead = now.totalMinutes < 12 * 60 ? 1 : 2;
        const minVisitDate = addDaysToDateStr(now.dateStr, minDaysAhead);
        const maxVisitDate = addDaysToDateStr(now.dateStr, 30);

        res.json({
            uniformMenuEnabled: settings.uniformMenuEnabled === true,
            wpBookingEnabled: settings.wpBookingEnabled !== false,
            wpRelativesEnabled: settings.wpRelativesEnabled !== false,
            wpHistoryEnabled: settings.wpHistoryEnabled !== false,
            bookingHoursEnabled: settings.bookingHoursEnabled !== false,
            bookingOpenTime: settings.bookingOpenTime || '08:00',
            bookingCloseTime: settings.bookingCloseTime || '17:00',
            serverTime: {
                dateStr: now.dateStr,
                monthKey: now.monthKey,
                timeStr: now.timeStr,
                totalMinutes: now.totalMinutes,
                isBeforeNoon: now.totalMinutes < 12 * 60,
                isWithinBookingHours: withinHours,
                minVisitDate,
                maxVisitDate
            }
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/settings', requireAdmin, async (req, res) => {
    try {
        const {
            uniformMenuEnabled,
            wpBookingEnabled,
            wpRelativesEnabled,
            wpHistoryEnabled,
            bookingHoursEnabled,
            bookingOpenTime,
            bookingCloseTime
        } = req.body;
        const actingAdmin = req.authUser.username;

        const timePattern = /^([01]\d|2[0-3]):([0-5]\d)$/;
        const safeOpen = timePattern.test(bookingOpenTime || '') ? bookingOpenTime : '08:00';
        const safeClose = timePattern.test(bookingCloseTime || '') ? bookingCloseTime : '17:00';

        const settings = await getOrCreateSystemSettings();
        settings.uniformMenuEnabled = uniformMenuEnabled === true;
        settings.wpBookingEnabled = wpBookingEnabled !== false;
        settings.wpRelativesEnabled = wpRelativesEnabled !== false;
        settings.wpHistoryEnabled = wpHistoryEnabled !== false;
        settings.bookingHoursEnabled = bookingHoursEnabled !== false;
        settings.bookingOpenTime = safeOpen;
        settings.bookingCloseTime = safeClose;
        settings.updatedBy = actingAdmin;
        await settings.save();

        await logAdminAction(
            actingAdmin,
            'System Settings',
            `อัปเดตเมนู/เวลา: ยูนิฟอร์ม=${settings.uniformMenuEnabled ? 'เปิด' : 'ปิด'}, จองสวนน้ำ=${settings.wpBookingEnabled ? 'เปิด' : 'ปิด'}, รายชื่อญาติ=${settings.wpRelativesEnabled ? 'เปิด' : 'ปิด'}, ประวัติ=${settings.wpHistoryEnabled ? 'เปิด' : 'ปิด'}, เวลา=${settings.bookingHoursEnabled ? `${safeOpen}-${safeClose}` : 'ไม่จำกัด'}`
        );

        res.json({ success: true, settings });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ==========================================
// 💾 STORAGE CONFIG (Local Server Only)
// ==========================================
const LOCAL_UPLOAD_DIR = process.env.LOCAL_UPLOAD_DIR
    ? path.resolve(process.env.LOCAL_UPLOAD_DIR)
    : path.join(__dirname, 'uploads', 'images');
const CSV_UPLOAD_DIR = path.join(__dirname, 'uploads');

fs.mkdirSync(LOCAL_UPLOAD_DIR, { recursive: true });
fs.mkdirSync(CSV_UPLOAD_DIR, { recursive: true });

// เสิร์ฟรูปภาพที่เก็บในเครื่อง Server และไฟล์หน้าเว็บ Frontend (รองรับ Tailscale Funnel / Windows Server)
app.use('/uploads/images', express.static(LOCAL_UPLOAD_DIR));
app.use(express.static(path.join(__dirname, '../frontend')));

console.log(`💾 Storage Mode: LOCAL (${LOCAL_UPLOAD_DIR})`);
const localStorage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, LOCAL_UPLOAD_DIR),
    filename: (req, file, cb) => {
        const ext = (path.extname(file.originalname) || '.jpg').toLowerCase();
        const safeExt = ['.jpg', '.jpeg', '.png', '.webp'].includes(ext) ? ext : '.jpg';
        cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${safeExt}`);
    }
});
const upload = multer({
    storage: localStorage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (/^image\/(jpeg|jpg|png|webp)$/.test(file.mimetype)) cb(null, true);
        else cb(new Error('อนุญาตเฉพาะไฟล์รูปภาพ (JPG, PNG, WEBP)'));
    }
});

// ==========================================
// 🔗 เชื่อมต่อ MONGODB
// ==========================================
mongoose.connect(process.env.MONGO_URI, { useNewUrlParser: true, useUnifiedTopology: true })
    .then(() => console.log('✅ Connected to MongoDB'))
    .catch(err => console.error('❌ MongoDB Error:', err));

const generateRequestId = () => 'REQ-' + Math.random().toString(36).substr(2, 9).toUpperCase();
const logAdminAction = async (adminName, action, details) => {
    try { await new Log({ adminName, action, details }).save(); } catch (e) {}
};

// ==========================================
// 🤖 LINE WEBHOOK
// ==========================================
const getLineAccessToken = () => (process.env.LINE_CHANNEL_ACCESS_TOKEN || '').trim();

async function replyLineMessage(replyToken, text) {
    return new Promise((resolve, reject) => {
        if (replyToken === '00000000000000000000000000000000' || replyToken === 'ffffffffffffffffffffffffffffffff') return resolve();
        const lineToken = getLineAccessToken();
        if (!lineToken) {
            console.warn('⚠️ [LINE Reply] ขาด LINE_CHANNEL_ACCESS_TOKEN ใน .env ไม่สามารถตอบกลับได้');
            return resolve();
        }

        const payload = JSON.stringify({ replyToken: replyToken, messages: [{ type: 'text', text: text }] });
        const options = {
            hostname: 'api.line.me', path: '/v2/bot/message/reply', method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${lineToken}`, 'Content-Length': Buffer.byteLength(payload) }
        };

        const req = https.request(options, (res) => {
            let body = ''; res.on('data', (chunk) => body += chunk);
            res.on('end', () => resolve(body));
        });

        req.on('error', (e) => reject(e));
        req.write(payload); req.end();
    });
}

app.post('/api/webhook/line', async (req, res) => {
    try {
        if (!verifyLineWebhookSignature(req)) {
            return res.status(401).send('Invalid LINE signature');
        }
        const events = req.body.events;
        res.status(200).send('OK');

        if (!events || events.length === 0) return;

        for (const event of events) {
            const replyToken = event.replyToken;
            if (event.type === 'follow') {
                const welcomeText = "สวัสดีครับ! 🙏 ยินดีต้อนรับสู่ระบบเบิก-คืนชุดยูนิฟอร์ม\n\n🔑 หากคุณลืมรหัสผ่าน ให้พิมพ์ข้อความส่งมาหาเราตามนี้ครับ:\n👉 ลืมรหัส [รหัสพนักงาน]\n\nตัวอย่างเช่น: ลืมรหัส 1001";
                await replyLineMessage(replyToken, welcomeText);
            }
            if (event.type === 'message' && event.message.type === 'text') {
                const text = event.message.text.trim();
                if (text.startsWith('ลืมรหัส')) {
                    const username = text.replace('ลืมรหัส', '').trim();
                    if (username) {
                        const user = await User.findOne({ username });
                        if (user) {
                            await new PasswordReset({ username, status: 'Pending' }).save();
                            await replyLineMessage(replyToken, `รับเรื่องแล้ว! ⏳\nระบบได้ส่งคำขอรีเซ็ตรหัสผ่านของพนักงาน "${username}" ให้แอดมินแล้วครับ กรุณารอแอดมินแจ้งรหัสผ่านชั่วคราวให้ทราบครับ`);
                            sendPushMessage({ username: username }, 'รีเซ็ตรหัสผ่าน');
                        } else {
                            await replyLineMessage(replyToken, `❌ ขออภัยครับ ไม่พบรหัสพนักงาน "${username}" ในระบบ กรุณาตรวจสอบอีกครั้ง`);
                        }
                    } else {
                        await replyLineMessage(replyToken, `พิมพ์คำสั่งไม่ถูกต้องครับ 😅\nกรุณาพิมพ์ "ลืมรหัส [รหัสพนักงาน]" \nตัวอย่าง: ลืมรหัส 1001`);
                    }
                }
            }
        }
    } catch (err) { console.error("❌ [Webhook Error]:", err); }
});

// ==========================================
// 🔑 AUTHENTICATION & USERS
// ==========================================
const DEFAULT_USER_PASSWORD = '000000';
const MIN_PASSWORD_LENGTH = 6;

const loginRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 10,
    ipMax: 120,
    keyGenerator: (req, ip) => {
        const u = String(req.body?.username || '').trim().toLowerCase();
        return u ? `login:${ip}:${u}` : `login:${ip}`;
    },
    message: 'พยายามเข้าสู่ระบบถี่เกินไป กรุณารอสักครู่ (15 นาที) แล้วลองใหม่อีกครั้ง'
});

const forgotPasswordRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 5,
    ipMax: 30,
    keyGenerator: (req, ip) => {
        const u = String(req.body?.username || '').trim().toLowerCase();
        return u ? `forgot:${ip}:${u}` : `forgot:${ip}`;
    },
    message: 'ส่งคำขอลืมรหัสผ่านถี่เกินไป กรุณารอสักครู่แล้วลองใหม่อีกครั้ง'
});

app.post('/api/auth/login', loginRateLimiter, async (req, res) => {
    try {
        const { username, password } = req.body;
        const user = await User.findOne({ username });
        if (!user || !verifyPassword(password, user.password)) return res.status(401).json({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' });
        if (user.status !== 'active') return res.status(403).json({ error: 'บัญชีนี้ถูกระงับการใช้งาน' });

        let needSave = false;
        if (isLegacyPlaintextPassword(user.password)) {
            user.password = hashPassword(password);
            needSave = true;
        }
        if (String(password) === DEFAULT_USER_PASSWORD && user.role !== 'admin' && !user.mustChangePassword) {
            user.mustChangePassword = true;
            needSave = true;
        }
        if (needSave) await user.save();
        
        res.json({ 
            username: user.username, 
            name: user.name, 
            department: user.department, 
            role: user.role, 
            isHeadApprover: user.isHeadApprover, // ส่งสถานะหัวหน้าเพื่อใช้ใน Frontend
            headDepartments: Array.isArray(user.headDepartments) ? user.headDepartments : [], // แผนกเพิ่มเติมที่หัวหน้าดูแล
            isHrApprover: user.isHrApprover === true, // ส่งสถานะผู้อนุมัติ HR (แยกจาก Admin)
            isExecutiveApprover: user.isExecutiveApprover === true, // ส่งสถานะผู้อนุมัติระดับผู้บริหาร
            execDepartments: Array.isArray(user.execDepartments) ? user.execDepartments : [], // แผนกเพิ่มเติมที่ Director ดูแล
            isT5Approver: user.isT5Approver === true, // ส่งสถานะผู้อนุมัติระดับ T5 (พิเศษ)
            mustChangePassword: user.mustChangePassword,
            token: signSessionToken(user)
        });
    } catch (err) { res.status(500).json({ error: 'Server Error' }); }
});

app.post('/api/auth/change-password', requireAuth, async (req, res) => {
    try {
        const { username, newPassword, forceChange } = req.body;
        const cleanNewPassword = String(newPassword || '').trim();
        if (!username || cleanNewPassword.length < MIN_PASSWORD_LENGTH) {
            return res.status(400).json({ error: `รหัสผ่านต้องมี ${MIN_PASSWORD_LENGTH} ตัวอักษรขึ้นไป` });
        }
        if (!forceChange && cleanNewPassword === DEFAULT_USER_PASSWORD) {
            return res.status(400).json({ error: `ไม่สามารถตั้งรหัสผ่านใหม่เป็น ${DEFAULT_USER_PASSWORD} ได้ กรุณาตั้งรหัสผ่านอื่นเพื่อความปลอดภัย` });
        }
        const targetUser = await User.findOne({ username });
        if (!targetUser) return res.status(404).json({ error: 'ไม่พบผู้ใช้งาน' });

        if (forceChange) {
            if (req.authUser.role !== 'admin') {
                return res.status(403).json({ error: 'เฉพาะ Admin เท่านั้นที่รีเซ็ตรหัสผ่านได้' });
            }
        } else {
            const isSelfToken = req.authUser.username === username;
            const isAdminToken = req.authUser.role === 'admin';
            if (!isSelfToken && !isAdminToken) {
                return res.status(403).json({ error: 'ไม่มีสิทธิ์เปลี่ยนรหัสผ่านของบัญชีนี้' });
            }
        }

        targetUser.password = hashPassword(cleanNewPassword);
        targetUser.mustChangePassword = Boolean(forceChange);
        await targetUser.save();
        if (forceChange) {
            await logAdminAction(req.authUser.username, 'User Management', `รีเซ็ตรหัสผ่านชั่วคราวให้: ${username}`);
        }
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: 'เปลี่ยนรหัสผ่านไม่สำเร็จ' }); }
});

app.post('/api/auth/forgot-password', forgotPasswordRateLimiter, async (req, res) => {
    try {
        const { username } = req.body;
        const user = await User.findOne({ username });
        if (!user) return res.status(404).json({ error: 'ไม่พบรหัสพนักงานนี้ในระบบ' });
        await new PasswordReset({ username, status: 'Pending' }).save();
        sendPushMessage({ username: username }, 'รีเซ็ตรหัสผ่าน');
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/admin/password-resets', requireAdmin, async (req, res) => {
    try { res.json(await PasswordReset.find({ status: 'Pending' }).sort({ createdAt: -1 })); } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/admin/approve-reset', requireAdmin, async (req, res) => {
    try {
        const { resetId, username, newPassword } = req.body;
        const actingAdmin = req.authUser.username;
        const cleanPwd = String(newPassword || DEFAULT_USER_PASSWORD).trim();
        if (cleanPwd.length < MIN_PASSWORD_LENGTH) {
            return res.status(400).json({ error: `รหัสผ่านต้องมี ${MIN_PASSWORD_LENGTH} ตัวอักษรขึ้นไป` });
        }
        await User.findOneAndUpdate({ username }, { password: hashPassword(cleanPwd), mustChangePassword: true });
        await PasswordReset.findByIdAndUpdate(resetId, { status: 'Approved' });
        await logAdminAction(actingAdmin, 'Password Reset', `อนุมัติรีเซ็ตรหัสผ่านให้: ${username}`);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/users', requireAdmin, async (req, res) => {
    try { res.json(await User.find().select('-password')); } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/users', requireAdmin, async (req, res) => {
    try {
        const { userData, originalUsername } = req.body;
        const adminUser = req.authUser.username;
        const payload = { ...userData };

        if (payload.isHeadApprover) {
            const primaryDept = String(payload.department || '').trim();
            const rawDepts = Array.isArray(payload.headDepartments) ? payload.headDepartments : [];
            payload.headDepartments = [...new Set(
                rawDepts
                    .map(d => String(d || '').trim())
                    .filter(d => d && d !== primaryDept)
            )];
        } else {
            payload.headDepartments = [];
        }
        if (payload.isExecutiveApprover) {
            const primaryDept = String(payload.department || '').trim();
            const rawExecDepts = Array.isArray(payload.execDepartments) ? payload.execDepartments : [];
            payload.execDepartments = [...new Set(
                rawExecDepts
                    .map(d => String(d || '').trim())
                    .filter(d => d && d !== primaryDept)
            )];
        } else {
            payload.execDepartments = [];
        }
        payload.useT5Approval = payload.positionLevel === 'Tier2_Manager' && payload.useT5Approval === true;

        if (originalUsername) {
            const originalUser = await User.findOne({ username: originalUsername });
            if (!originalUser) return res.status(404).json({ error: 'ไม่พบผู้ใช้งานต้นฉบับ' });
            
            if (originalUsername !== payload.username) {
                const duplicate = await User.findOne({ username: payload.username });
                if (duplicate) return res.status(400).json({ error: 'Username นี้มีผู้ใช้งานแล้ว' });
                await Promise.all([
                    WaterparkBooking.updateMany({ username: originalUsername }, { $set: { username: payload.username } }),
                    WaterparkRelative.updateMany({ username: originalUsername }, { $set: { username: payload.username } }),
                    PasswordReset.updateMany({ username: originalUsername }, { $set: { username: payload.username } })
                ]);
            }
            
            // หากเปลี่ยนชื่อ-สกุล ให้ไปอัปเดตประวัติการเบิกด้วย
            if (originalUser.name !== payload.name || originalUser.department !== payload.department) {
                await Request.updateMany(
                    { requesterName: originalUser.name },
                    { $set: { requesterName: payload.name, department: payload.department } }
                );
                await WaterparkBooking.updateMany(
                    { username: payload.username },
                    { $set: { employeeName: payload.name, department: payload.department } }
                );
            }

            if (payload.password && String(payload.password).trim() !== '') {
                const cleanPwd = String(payload.password).trim();
                if (cleanPwd.length < MIN_PASSWORD_LENGTH) {
                    return res.status(400).json({ error: `รหัสผ่านต้องมี ${MIN_PASSWORD_LENGTH} ตัวอักษรขึ้นไป` });
                }
                payload.password = hashPassword(cleanPwd);
                if (cleanPwd === DEFAULT_USER_PASSWORD && payload.role !== 'admin') {
                    payload.mustChangePassword = true;
                }
            } else {
                delete payload.password;
            }
            
            await User.findOneAndUpdate({ username: originalUsername }, { $set: payload });
            await logAdminAction(adminUser, 'User Management', `อัปเดตข้อมูลผู้ใช้: ${originalUsername} -> ${payload.username}`);
            return res.json({ success: true });
        }

        const existing = await User.findOne({ username: payload.username });
        if (existing) {
            return res.status(400).json({ error: 'Username นี้มีผู้ใช้งานแล้ว' });
        }
        const initialPwd = (payload.password && String(payload.password).trim() !== '')
            ? String(payload.password).trim()
            : DEFAULT_USER_PASSWORD;
        if (initialPwd.length < MIN_PASSWORD_LENGTH) {
            return res.status(400).json({ error: `รหัสผ่านต้องมี ${MIN_PASSWORD_LENGTH} ตัวอักษรขึ้นไป` });
        }
        payload.password = hashPassword(initialPwd);
        payload.mustChangePassword = true;
        await new User(payload).save();
        await logAdminAction(adminUser, 'User Management', `สร้างผู้ใช้ใหม่: ${payload.username}`);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/users/bulk-waterpark-reg', requireAdmin, async (req, res) => {
    try {
        const { isUnlock } = req.body;
        const actingAdmin = req.authUser.username;
        const unlocked = Boolean(isUnlock);
        const result = await User.updateMany({}, { $set: { waterparkRegUnlocked: unlocked } });
        await logAdminAction(
            actingAdmin,
            'User Management',
            `${unlocked ? 'เปิดสิทธิ์จัดการรายชื่อญาติ' : 'ปิดสิทธิ์จัดการรายชื่อญาติ'} ให้พนักงานทั้งหมด (${result.modifiedCount || 0} บัญชี)`
        );
        res.json({ success: true, modifiedCount: result.modifiedCount || 0 });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ==========================================
// 🔴 API: พนักงานลาออก (จัดการพัสดุรายชิ้น)
// ==========================================
app.post('/api/users/:username/resign', requireAdmin, async (req, res) => {
    try {
        const username = req.params.username;
        const { resolutions } = req.body;
        const adminUser = req.authUser.username;

        // 1. หาข้อมูลผู้ใช้งานและปิดบัญชี (Inactive)
        const user = await User.findOne({ username });
        if (!user) return res.status(404).json({ error: 'ไม่พบผู้ใช้งานนี้' });
        
        user.status = 'inactive';
        await user.save();

        let returnedUsedCount = 0;
        let returnedDamagedCount = 0;
        let writtenOffCount = 0;

        // 2. จัดการพัสดุตามคำสั่งของแอดมินในแต่ละรายการ (แบ่งตามจำนวนที่ระบุ)
        if (resolutions && Array.isArray(resolutions)) {
            for (const resData of resolutions) {
                const reqItem = await Request.findOne({ requestId: resData.requestId, status: 'Approved' });
                if (!reqItem) continue;

                const stock = await Stock.findOne({ itemType: reqItem.itemType, size: reqItem.size });
                let notesArr = [];

                if (stock) {
                    if (resData.usedQty > 0) {
                        stock.usedStock += resData.usedQty;
                        await new StockTransaction({ itemType: reqItem.itemType, size: reqItem.size, transactionType: 'RETURN-USED', quantity: resData.usedQty, reason: `รับคืนมือสอง (พนักงานลาออก: ${user.name} (${user.username}))`, adminUser }).save();
                        returnedUsedCount += resData.usedQty;
                        notesArr.push(`มือสอง ${resData.usedQty}`);
                    }
                    if (resData.damagedQty > 0) {
                        stock.damagedStock += resData.damagedQty;
                        await new StockTransaction({ itemType: reqItem.itemType, size: reqItem.size, transactionType: 'RETURN-DAMAGED', quantity: resData.damagedQty, reason: `รับคืนชำรุด (พนักงานลาออก: ${user.name} (${user.username}))`, adminUser }).save();
                        returnedDamagedCount += resData.damagedQty;
                        notesArr.push(`ชำรุด ${resData.damagedQty}`);
                    }
                    await stock.save();
                }

                if (resData.lostQty > 0) {
                    writtenOffCount += resData.lostQty;
                    notesArr.push(`สูญหาย/ไม่คืน ${resData.lostQty}`);
                }

                reqItem.status = 'Returned';
                reqItem.notes = `คืนของแล้ว (ลาออก) -> ${notesArr.join(', ')} โดย ${adminUser}`;
                await reqItem.save();
            }
        }

        // 3. บันทึก Log การทำงานของแอดมิน
        await logAdminAction(adminUser, 'User Management', `ทำรายการพนักงานลาออก: ${username} (คืนมือสอง ${returnedUsedCount}, คืนชำรุด ${returnedDamagedCount}, สูญหาย ${writtenOffCount})`);

        res.json({ success: true, message: 'ดำเนินการสำเร็จ' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/users/:username/unbind-line', requireAdmin, async (req, res) => {
    try {
        const targetUsername = req.params.username;
        const actingAdmin = req.authUser.username;

        const user = await User.findOne({ username: targetUsername });
        if (!user) return res.status(404).json({ error: 'ไม่พบผู้ใช้งานนี้' });
        if (!user.lineUserId) {
            return res.json({ success: true, alreadyUnbound: true, message: 'บัญชีนี้ยังไม่ได้ผูกกับ LINE' });
        }

        user.lineUserId = '';
        await user.save();
        await logAdminAction(actingAdmin, 'User Management', `ปลดการผูกบัญชี LINE: ${targetUsername}`);
        res.json({ success: true, message: 'ปลดการผูกบัญชี LINE สำเร็จ' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/users/:username', requireAdmin, async (req, res) => {
    try {
        await User.findOneAndDelete({ username: req.params.username });
        await logAdminAction(req.authUser.username, 'User Management', `ลบผู้ใช้: ${req.params.username}`);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ==========================================
// 📂 API: FILE UPLOAD & CSV EXPORT
// ==========================================
const csvUpload = multer({ dest: CSV_UPLOAD_DIR });

app.post('/api/upload', requireAuth, (req, res) => {
    upload.single('image')(req, res, (uploadErr) => {
        if (uploadErr) {
            return res.status(400).json({ error: uploadErr.message || 'ไฟล์รูปภาพไม่ถูกต้องหรือขนาดใหญ่เกินกำหนด' });
        }
        try {
            if (!req.file) return res.status(400).json({ error: "ไม่พบไฟล์ที่อัปโหลด" });
            const imageUrl = `/uploads/images/${req.file.filename}`;
            console.log(`✅ อัปโหลดรูปสำเร็จ (local):`, imageUrl);
            res.json({ imageUrl });
        } catch (err) {
            console.error("❌ อัปโหลดรูปล้มเหลว:", err);
            res.status(500).json({ error: "อัปโหลดรูปล้มเหลว" });
        }
    });
});

app.post('/api/users/import', requireAdmin, csvUpload.single('csvfile'), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ error: "ไม่พบไฟล์ CSV" });
        const buffer = fs.readFileSync(req.file.path);
        let content = buffer.toString('utf8');
        if (content.includes('\uFFFD')) {
            content = iconv.decode(buffer, 'win874');
        } else {
            content = content.replace(/^\uFEFF/, '');
        }
        
        const lines = content.split(/\r\n|\n|\r/);
        let importedCount = 0;
        for(let i = 0; i < lines.length; i++) {
            let line = lines[i].trim();
            if (!line) continue;
            
            // ข้ามบรรทัดที่บอก sep= หรือ บรรทัดหัวตาราง (Header)
            if (line.toLowerCase().startsWith('sep=')) continue;
            if (line.toLowerCase().includes('username') && line.toLowerCase().includes('password')) continue;
            if (line.toLowerCase().includes('รหัสพนักงาน') && line.toLowerCase().includes('รหัสผ่าน')) continue;

            // รองรับทั้ง Comma (,) และ Semicolon (;)
            const delimiter = line.includes(';') ? ';' : ',';
            const [username, password, name, department, role, status] = line.split(delimiter);
            if (username && name) {
                const exist = await User.findOne({ username: { $regex: '^' + escapeRegex(username.trim()) + '$', $options: 'i' } });
                if (!exist) {
                    const csvPwd = (password && password.trim().length >= MIN_PASSWORD_LENGTH) ? password.trim() : DEFAULT_USER_PASSWORD;
                    await new User({ username: username.trim(), password: hashPassword(csvPwd), name: name.trim(), department: department ? department.trim() : '-', role: role ? role.trim() : 'user', status: status ? status.trim() : 'active', mustChangePassword: true }).save();
                    importedCount++;
                }
            }
        }
        res.json({ success: true, count: importedCount });
    } catch (err) {
        res.status(500).json({ error: "รูปแบบไฟล์ CSV ไม่ถูกต้อง" });
    } finally {
        if (req.file && fs.existsSync(req.file.path)) {
            try { fs.unlinkSync(req.file.path); } catch (_) {}
        }
    }
});

app.post('/api/requests/bulk-assign', requireAdmin, async (req, res) => {
    try {
        const { usernames, itemType, size, condition, quantityPerUser } = req.body;
        const adminUser = req.authUser.username;
        
        if (!usernames || !Array.isArray(usernames) || usernames.length === 0) {
            return res.status(400).json({ error: "กรุณาระบุรายชื่อพนักงานอย่างน้อย 1 คน" });
        }
        if (!itemType || !size || !condition || !quantityPerUser) {
            return res.status(400).json({ error: "กรุณาระบุข้อมูลพัสดุให้ครบถ้วน" });
        }

        const qtyPerUser = parseInt(quantityPerUser);
        if (isNaN(qtyPerUser) || qtyPerUser <= 0) {
            return res.status(400).json({ error: "จำนวนพัสดุต้องมากกว่า 0" });
        }

        // ค้นหาพนักงานทั้งหมดที่อยู่ในรายชื่อ (Case-insensitive)
        const matchedUsers = [];
        const missingUsernames = [];
        
        for (const un of usernames) {
            const user = await User.findOne({ username: { $regex: new RegExp('^' + escapeRegex(un.trim()) + '$', 'i') } });
            if (user) {
                matchedUsers.push(user);
            } else {
                missingUsernames.push(un);
            }
        }

        if (matchedUsers.length === 0) {
            return res.status(400).json({ error: "ไม่พบข้อมูลพนักงานทั้งหมดในระบบ" });
        }

        const totalQtyNeeded = matchedUsers.length * qtyPerUser;
        const reqCondition = (condition.trim().toUpperCase() === 'USED') ? 'Used' : 'New';

        // เช็คสต๊อก
        const stock = await Stock.findOne({ itemType: itemType.trim(), size: size.trim() });
        if (!stock) {
            return res.status(400).json({ error: `ไม่พบพัสดุ: ${itemType} (ไซส์ ${size}) ในระบบ` });
        }

        if (reqCondition === 'Used' && stock.usedStock < totalQtyNeeded) {
            return res.status(400).json({ error: `พัสดุมือสองไม่เพียงพอ! ต้องการ ${totalQtyNeeded} ชิ้น แต่มีแค่ ${stock.usedStock} ชิ้น` });
        } else if (reqCondition === 'New' && stock.newStock < totalQtyNeeded) {
            return res.status(400).json({ error: `พัสดุของใหม่ไม่เพียงพอ! ต้องการ ${totalQtyNeeded} ชิ้น แต่มีแค่ ${stock.newStock} ชิ้น` });
        }

        // หักสต๊อก 1 ครั้งสำหรับทั้งหมดรวมกัน
        if (reqCondition === 'Used') stock.usedStock = Math.max(0, stock.usedStock - totalQtyNeeded);
        else stock.newStock = Math.max(0, stock.newStock - totalQtyNeeded);
        await stock.save();

        // บันทึก Log การหักสต๊อก 1 รายการรวม
        const bulkUsernames = matchedUsers.map(u => u.username).filter(Boolean).join(', ');
        await new StockTransaction({
            itemType: itemType.trim(),
            size: size.trim(),
            transactionType: reqCondition === 'Used' ? 'OUT-USED' : 'OUT',
            quantity: -Math.abs(totalQtyNeeded),
            reason: `แจกจ่ายแบบกลุ่มให้ ${matchedUsers.length} คน (คนละ ${qtyPerUser})${bulkUsernames ? ` [${bulkUsernames}]` : ''}`,
            adminUser: adminUser || 'Admin'
        }).save();

        // สร้างประวัติเบิกให้แต่ละคน
        for (const user of matchedUsers) {
            const newReq = new Request({
                requestId: generateRequestId(),
                requesterName: user.name,
                department: user.department || '-',
                itemType: itemType.trim(),
                size: size.trim(),
                quantity: qtyPerUser,
                reason: 'แจกจ่ายแบบกลุ่มจาก Admin',
                status: 'Approved',
                notes: `นำเข้าอัตโนมัติ (${reqCondition === 'Used' ? 'มือสอง' : 'ของใหม่'})`
            });
            await newReq.save();
        }

        res.json({ 
            success: true, 
            importedCount: matchedUsers.length,
            missingUsers: missingUsernames
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/requests/import', requireAdmin, csvUpload.single('csvfile'), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ error: "ไม่พบไฟล์ CSV" });
        
        const buffer = fs.readFileSync(req.file.path);
        let content = buffer.toString('utf8');
        if (content.includes('\uFFFD')) {
            content = iconv.decode(buffer, 'win874');
        } else {
            content = content.replace(/^\uFEFF/, '');
        }
        
        const lines = content.split(/\r\n|\n|\r/);
        const parsedData = [];
        const requiredStock = {};
        
        for(let i = 0; i < lines.length; i++) { 
            let line = lines[i].trim();
            if (!line) continue;
            
            // ข้ามบรรทัดที่บอก sep= หรือ บรรทัดหัวตาราง (Header)
            if (line.toLowerCase().startsWith('sep=')) continue;
            if (line.toLowerCase().includes('username') && line.toLowerCase().includes('itemtype')) continue;
            if (line.toLowerCase().includes('รหัสพนักงาน') && line.toLowerCase().includes('ประเภทพัสดุ')) continue;

            // รองรับทั้ง Comma (,) และ Semicolon (;)
            const delimiter = line.includes(';') ? ';' : ',';
            const [username, itemType, size, quantityStr, condition] = line.split(delimiter);
            if (username && itemType && size && quantityStr) {
                const qty = parseInt(quantityStr.trim()) || 1;
                const reqCondition = (condition && condition.trim().toUpperCase() === 'USED') ? 'Used' : 'New';
                
                parsedData.push({ username: username.trim(), itemType: itemType.trim(), size: size.trim(), qty, reqCondition });
                
                const key = `${itemType.trim()}|${size.trim()}|${reqCondition}`;
                requiredStock[key] = (requiredStock[key] || 0) + qty;
            }
        }

        const shortages = [];
        for (const key in requiredStock) {
            const [itemType, size, condition] = key.split('|');
            const reqQty = requiredStock[key];
            const stock = await Stock.findOne({ itemType, size });

            if (!stock) {
                shortages.push(`❌ ไม่พบพัสดุ: ${itemType} (ไซส์ ${size}) ในระบบ`);
            } else {
                if (condition === 'Used' && stock.usedStock < reqQty) {
                    shortages.push(`❌ ${itemType} (ไซส์ ${size}) มือสอง: ต้องการ ${reqQty} ชิ้น แต่มีแค่ ${stock.usedStock} ชิ้น`);
                } else if (condition === 'New' && stock.newStock < reqQty) {
                    shortages.push(`❌ ${itemType} (ไซส์ ${size}) ของใหม่: ต้องการ ${reqQty} ชิ้น แต่มีแค่ ${stock.newStock} ชิ้น`);
                }
            }
        }

        if (shortages.length > 0) {
            return res.status(400).json({ error: "สต๊อกไม่เพียงพอสำหรับนำเข้าข้อมูล:\n" + shortages.join('\n') });
        }

        let importedCount = 0;
        for (const data of parsedData) {
            const user = await User.findOne({ username: { $regex: '^' + escapeRegex(data.username) + '$', $options: 'i' } });
            if (user) {
                const newReq = new Request({
                    requestId: generateRequestId(),
                    requesterName: user.name,
                    department: user.department || '-',
                    itemType: data.itemType,
                    size: data.size,
                    quantity: data.qty,
                    reason: 'นำเข้าข้อมูลย้อนหลัง (Import CSV)',
                    status: 'Approved',
                    notes: `นำเข้าอัตโนมัติ (${data.reqCondition === 'Used' ? 'มือสอง' : 'ของใหม่'})`
                });
                await newReq.save();

                const stock = await Stock.findOne({ itemType: data.itemType, size: data.size });
                if (stock) {
                    if (data.reqCondition === 'Used') stock.usedStock = Math.max(0, stock.usedStock - data.qty);
                    else stock.newStock = Math.max(0, stock.newStock - data.qty);
                    await stock.save();

                    await new StockTransaction({
                        itemType: data.itemType,
                        size: data.size,
                        transactionType: data.reqCondition === 'Used' ? 'OUT-USED' : 'OUT',
                        quantity: -Math.abs(data.qty),
                        reason: `ตัดสต๊อกอัตโนมัติ (ให้: ${user.name} (${user.username}))`,
                        adminUser: req.authUser.username || 'System'
                    }).save();
                }
                importedCount++;
            }
        }
        
        if (importedCount === 0) {
            console.log("CSV Debug: parsedData=", parsedData.length, "lines=", lines.length, "firstLine=", lines[0], "secondLine=", lines[1]);
        }
        res.json({ success: true, count: importedCount, debugLines: lines.length, debugParsed: parsedData.length });
    } catch (err) { 
        console.error("Import Requests Error:", err);
        res.status(500).json({ error: "เกิดข้อผิดพลาดในการประมวลผลไฟล์ CSV" }); 
    } finally {
        if (req.file && fs.existsSync(req.file.path)) {
            try { fs.unlinkSync(req.file.path); } catch (_) {}
        }
    }
});

app.get('/api/export/history', requireAdmin, async (req, res) => {
    try {
        const requests = await Request.find().sort({ createdAt: -1 });
        const csvEsc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        let csv = '\uFEFFเวลา,ผู้เบิก,แผนก,ประเภท,ไซส์,จำนวน,สถานะ,หมายเหตุ\n';
        requests.forEach(r => {
            csv += [
                csvEsc(new Date(r.createdAt).toLocaleString()),
                csvEsc(r.requesterName),
                csvEsc(r.department),
                csvEsc(r.itemType),
                csvEsc(r.size),
                Number(r.quantity) || 0,
                csvEsc(r.status),
                csvEsc(r.notes || r.reason || '-')
            ].join(',') + '\n';
        });
        res.header('Content-Type', 'text/csv; charset=utf-8');
        res.attachment(`History_Export_${Date.now()}.csv`);
        res.send(csv);
    } catch (err) { res.status(500).send("Export Error"); }
});

async function buildUserNameToUsernameMap() {
    const users = await User.find({}, 'username name').lean();
    const map = new Map();
    users.forEach(u => {
        if (u.name && u.username) {
            const key = u.name.trim();
            map.set(key, u.username);
            map.set(key.toLowerCase(), u.username);
        }
    });
    return map;
}

function enrichStockReasonWithUsername(reason, nameToUsernameMap) {
    if (!reason) return '-';
    const text = String(reason).trim().replace(/นำเข้า CSV ย้อนหลังให้/g, 'ให้');
    const patterns = [
        /^(เบิกจ่ายให้\s+)(.+?)(\s*\(มือสอง\))?$/,
        /^(รับคืนจาก\s+)(.+?)()$/,
        /^(รับคืน(?:มือสอง|ชำรุด)\s*\(พนักงานลาออก:\s*)(.+?)(\))$/,
        /^(ตัดสต๊อกอัตโนมัติ\s*\(ให้:\s*)(.+?)(\))$/,
        /^(เบิกจ่ายทดแทนให้\s+)(.+?)()$/
    ];
    for (const regex of patterns) {
        const match = text.match(regex);
        if (match) {
            const prefix = match[1];
            const rawName = match[2].trim();
            const suffix = match[3] || '';
            const username = nameToUsernameMap.get(rawName) || nameToUsernameMap.get(rawName.toLowerCase());
            if (username && !rawName.includes(`(${username})`)) {
                return `${prefix}${rawName} (${username})${suffix}`;
            }
            return text;
        }
    }
    return text;
}

app.get('/api/export/stock-history', requireAdmin, async (req, res) => {
    try {
        const { itemType, size } = req.query;
        let query = {};
        if (itemType) query.itemType = itemType;
        if (size) query.size = size;
        
        const [history, nameToUsernameMap] = await Promise.all([
            StockTransaction.find(query).sort({ createdAt: -1 }).lean(),
            buildUserNameToUsernameMap()
        ]);
        const esc = (v) => String(v ?? '').replace(/"/g, '""');
        let csv = '\uFEFFเวลา,พัสดุ,ไซส์,ประเภทรายการ,จำนวน(ชิ้น),เหตุผล,ผู้ทำรายการ\n';
        history.forEach(log => {
            const enrichedReason = enrichStockReasonWithUsername(log.reason, nameToUsernameMap);
            csv += `"${esc(new Date(log.createdAt).toLocaleString())}","${esc(log.itemType)}","${esc(log.size)}","${esc(log.transactionType)}",${log.quantity},"${esc(enrichedReason)}","${esc(log.adminUser)}"\n`; 
        });
        
        res.header('Content-Type', 'text/csv; charset=utf-8');
        res.attachment(`Stock_History_${itemType || 'All'}_${size || ''}_${Date.now()}.csv`);
        res.send(csv);
    } catch (err) { res.status(500).send("Export Error"); }
});

// ==========================================
// 📦 STOCK MANAGEMENT
// ==========================================

app.get('/api/stock', requireAuth, async (req, res) => {
    try {
        const stocks = await Stock.find().lean();
        
        const activeRequests = await Request.find({ status: { $in: ['Approved', 'Pending Return'] } }, 'itemType size quantity');
        
        const dispensedMap = activeRequests.reduce((acc, req) => {
            const key = `${req.itemType}_${req.size}`;
            acc[key] = (acc[key] || 0) + req.quantity;
            return acc;
        }, {});

        const enrichedStocks = stocks.map(stock => ({
            ...stock,
            dispensedStock: dispensedMap[`${stock.itemType}_${stock.size}`] || 0
        }));

        res.json(enrichedStocks);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/stock', requireAdmin, async (req, res) => {
    try {
        const { itemType, size, originalItemType, originalSize, imageUrl, category, newStock, usedStock, damagedStock, lowStockThreshold } = req.body;
        const adminUser = req.authUser.username;
        
        if (originalItemType && originalSize) {
            const stock = await Stock.findOne({ itemType: originalItemType, size: originalSize });
            if (!stock) return res.status(404).json({ error: 'ไม่พบพัสดุรายการนี้' });

            if (imageUrl !== undefined) stock.imageUrl = imageUrl; 
            if (lowStockThreshold !== undefined) stock.lowStockThreshold = lowStockThreshold; 
            await stock.save();
            
            await logAdminAction(adminUser, 'Stock Management', `อัปเดตข้อมูลพัสดุ: ${originalItemType}(${originalSize})`);
            return res.json({ success: true });
        }

        const existing = await Stock.findOne({ itemType, size });
        if (existing) return res.status(400).json({ error: 'พัสดุชื่อและไซส์นี้ มีข้อมูลอยู่ในระบบแล้ว' });

        await new Stock({ itemType, size, category, newStock, usedStock, damagedStock, lowStockThreshold, imageUrl }).save();
        await logAdminAction(adminUser, 'Stock Management', `สร้างพัสดุใหม่: ${itemType} (${size})`);
        
        if (newStock > 0) await new StockTransaction({ itemType, size, transactionType: 'IN', quantity: newStock, reason: 'ยอดยกมาเริ่มต้น (ของใหม่)', adminUser }).save();
        if (usedStock > 0) await new StockTransaction({ itemType, size, transactionType: 'IN', quantity: usedStock, reason: 'ยอดยกมาเริ่มต้น (มือสอง)', adminUser }).save();
        if (damagedStock > 0) await new StockTransaction({ itemType, size, transactionType: 'IN', quantity: damagedStock, reason: 'ยอดยกมาเริ่มต้น (ชำรุด)', adminUser }).save();

        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// เปิด/ปิด สถานะการใช้งานพัสดุ (Soft Delete)
app.put('/api/stock/toggle-status', requireAdmin, async (req, res) => {
    try {
        const { itemType, size, isActive } = req.body;
        const adminUser = req.authUser.username;
        const stock = await Stock.findOne({ itemType, size });
        if (!stock) return res.status(404).json({ error: 'ไม่พบรายการพัสดุนี้ในระบบ' });

        stock.isActive = isActive;
        await stock.save();

        const actionText = isActive ? 'เปิดใช้งาน' : 'ระงับการเบิกจ่าย';
        await logAdminAction(adminUser, 'Stock Management', `${actionText}พัสดุ: ${itemType} (${size})`);
        
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/stock/transaction', requireAdmin, async (req, res) => {
    try {
        const { itemType, size, transactionType, quantity, reason } = req.body;
        const adminUser = req.authUser.username;
        const qty = parseInt(quantity, 10);
        if (isNaN(qty) || qty <= 0) return res.status(400).json({ error: 'จำนวนต้องมากกว่า 0' });
        if (transactionType !== 'IN') return res.status(400).json({ error: 'ประเภทธุรกรรมไม่รองรับ' });

        const stock = await Stock.findOne({ itemType, size });
        if (!stock) return res.status(404).json({ error: 'ไม่พบรายการพัสดุนี้ในระบบ' });

        stock.newStock += qty;
        await stock.save();

        await new StockTransaction({ itemType, size, transactionType, quantity: qty, reason, adminUser }).save();
        await logAdminAction(adminUser, 'Stock Management', `รับเข้าพัสดุ: ${itemType}(${size}) +${qty} ชิ้น`);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/stock/advanced-adjust', requireAdmin, async (req, res) => {
    try {
        const { itemType, size, condition, mode, qty, reason } = req.body;
        const adminUser = req.authUser.username;
        const stock = await Stock.findOne({ itemType, size });
        if (!stock) return res.status(404).json({ error: 'ไม่พบรายการพัสดุนี้ในระบบ' });

        const conditionFieldMap = { 'New': 'newStock', 'Used': 'usedStock', 'Damaged': 'damagedStock' };
        const conditionNameMap = { 'New': 'ของใหม่', 'Used': 'มือสอง', 'Damaged': 'ชำรุด' };
        
        const targetField = conditionFieldMap[condition];
        if (!targetField) return res.status(400).json({ error: 'ประเภทสภาพพัสดุไม่ถูกต้อง' });

        const currentQty = stock[targetField];
        let diffQty = 0;

        if (mode === 'SET') diffQty = qty - currentQty; 
        else if (mode === 'ADD') diffQty = qty;
        else if (mode === 'DEDUCT') diffQty = -Math.abs(qty);

        if (currentQty + diffQty < 0) return res.status(400).json({ error: `ไม่สามารถลดยอดได้ (ปัจจุบันมีเพียง ${currentQty})` });
        if (diffQty === 0) return res.json({ success: true });

        stock[targetField] += diffQty;
        await stock.save();

        const detailedReason = `ปรับปรุงยอด(${conditionNameMap[condition]}): ${diffQty > 0 ? '+' : ''}${diffQty} ชิ้น - ${reason}`;
        await new StockTransaction({ itemType, size, transactionType: 'ADJUST', quantity: diffQty, reason: detailedReason, adminUser }).save();
        await logAdminAction(adminUser, 'Stock Adjustment', `ปรับปรุงพัสดุ: ${itemType}(${size}) ${detailedReason}`);
        
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/stock/history', requireAdmin, async (req, res) => {
    try {
        const [history, nameToUsernameMap] = await Promise.all([
            StockTransaction.find({ itemType: req.query.itemType, size: req.query.size }).sort({ createdAt: -1 }).lean(),
            buildUserNameToUsernameMap()
        ]);
        const enriched = history.map(log => ({
            ...log,
            reason: enrichStockReasonWithUsername(log.reason, nameToUsernameMap)
        }));
        res.json(enriched);
    }
    catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/reports/stock', requireAdmin, async (req, res) => {
    try {
        const stocks = await Stock.find().lean();
        const transactions = await StockTransaction.find({
            transactionType: { $in: ['IN', 'OUT', 'ADJUST'] }
        }).lean();

        // 1. Map transactions
        const stats = {};
        transactions.forEach(tx => {
            // นับเฉพาะ IN, OUT ธรรมดา (ซึ่งเป็นของใหม่) หรือ ADJUST ที่มีคำว่า (ของใหม่)
            if (tx.transactionType === 'ADJUST' && !(tx.reason || '').includes('(ของใหม่)')) {
                return; // ข้ามถ้าเป็นปรับปรุงมือสองหรือชำรุด
            }

            const key = `${tx.itemType}|${tx.size}`;
            if (!stats[key]) stats[key] = { totalIn: 0, totalOut: 0 };

            if (tx.quantity > 0) {
                stats[key].totalIn += tx.quantity;
            } else {
                stats[key].totalOut += Math.abs(tx.quantity);
            }
        });

        // 2. Group by Category -> ItemType -> Size
        const report = [];
        const categoryMap = {};

        stocks.forEach(stock => {
            const cat = stock.category || 'ไม่ระบุหมวดหมู่';
            if (!categoryMap[cat]) categoryMap[cat] = { category: cat, items: [] };

            let itemEntry = categoryMap[cat].items.find(i => i.itemType === stock.itemType);
            if (!itemEntry) {
                itemEntry = { itemType: stock.itemType, sizes: [] };
                categoryMap[cat].items.push(itemEntry);
            }

            const key = `${stock.itemType}|${stock.size}`;
            itemEntry.sizes.push({
                size: stock.size,
                totalIn: stats[key]?.totalIn || 0,
                totalOut: stats[key]?.totalOut || 0,
                balance: stock.newStock
            });
        });

        // Convert object map to array
        for (const cat in categoryMap) {
            report.push(categoryMap[cat]);
        }

        res.json(report);
    } catch (err) {
        console.error('Stock Report Error:', err);
        res.status(500).json({ error: err.message });
    }
});

// ==========================================
// 🛒 REQUESTS (การเบิก-คืน ยูนิฟอร์ม)
// ==========================================
app.get('/api/requests/me', requireAuth, async (req, res) => {
    try {
        const targetUsername = req.query.username || req.authUser.username;
        if (req.authUser.role !== 'admin' && req.authUser.username !== targetUsername) {
            return res.status(403).json({ error: 'ไม่มีสิทธิ์ดูข้อมูลการเบิกของผู้อื่น' });
        }
        const user = await User.findOne({ username: targetUsername });
        if (!user) return res.json([]);
        res.json(await Request.find({ requesterName: user.name }).sort({ createdAt: -1 })); 
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/requests/all', requireAdmin, async (req, res) => {
    try { res.json(await Request.find().sort({ createdAt: -1 })); } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/requests/new', requireAuth, async (req, res) => {
    try {
        const { itemType, size, quantity, reason, notes } = req.body;
        const requesterName = req.authUser.role === 'admin' && req.body.requesterName
            ? req.body.requesterName
            : req.authUser.name;
        const department = req.authUser.role === 'admin' && req.body.department
            ? req.body.department
            : (req.authUser.department || '-');
        const newReq = await new Request({
            requestId: generateRequestId(),
            requesterName,
            department,
            itemType,
            size,
            quantity,
            reason,
            notes,
            status: 'Pending'
        }).save();
        sendPushMessage(newReq, 'เบิกใหม่');
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/requests/return', requireAuth, async (req, res) => {
    try {
        const { originalRequestId, quantityToReturn, reasonDetails } = req.body;
        const qtyReturn = parseInt(quantityToReturn, 10);
        const originalReq = await Request.findOne({ requestId: originalRequestId });
        if (!originalReq || originalReq.status !== 'Approved') return res.status(404).json({ error: 'ไม่พบรายการที่อนุมัติแล้ว' });
        if (req.authUser.role !== 'admin' && originalReq.requesterName !== req.authUser.name) {
            return res.status(403).json({ error: 'ไม่มีสิทธิ์ทำรายการคืนแทนผู้อื่น' });
        }
        if (isNaN(qtyReturn) || qtyReturn <= 0 || qtyReturn > originalReq.quantity) {
            return res.status(400).json({ error: 'จำนวนที่ขอคืนไม่ถูกต้อง' });
        }
        
        if (qtyReturn < originalReq.quantity) {
            originalReq.quantity -= qtyReturn;
            await originalReq.save();
            const returnReq = await new Request({ requestId: generateRequestId(), requesterName: originalReq.requesterName, department: originalReq.department, itemType: originalReq.itemType, size: originalReq.size, quantity: qtyReturn, reason: `ขอคืนจากใบเบิก ${originalRequestId} (เหตุผล: ${reasonDetails})`, status: 'Pending Return' }).save();
            sendPushMessage(returnReq, 'ขอคืน/เปลี่ยน');
        } else {
            originalReq.status = 'Pending Return';
            originalReq.reason = `ขอคืนพัสดุทั้งหมด (เหตุผล: ${reasonDetails})`;
            await originalReq.save();
            sendPushMessage(originalReq, 'ขอคืน/เปลี่ยน');
        }
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/requests/holdings', requireAuth, async (req, res) => {
    try {
        const targetUsername = req.query.username || req.authUser.username;
        if (req.authUser.role !== 'admin' && req.authUser.username !== targetUsername) {
            return res.status(403).json({ error: 'ไม่มีสิทธิ์ดูข้อมูลพัสดุของผู้อื่น' });
        }
        const user = await User.findOne({ username: targetUsername });
        if(!user) return res.json({});
        const approved = await Request.find({ requesterName: user.name, status: 'Approved' });
        const holdings = {};
        approved.forEach(req => { const key = `${req.itemType} (ไซส์ ${req.size})`; holdings[key] = (holdings[key] || 0) + req.quantity; });
        res.json(holdings);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ==========================================
// 🛡️ ADMIN ACTIONS (อนุมัติ / ปฏิเสธ / รับคืน ยูนิฟอร์ม)
// ==========================================
app.get('/api/admin/pending-approvals', requireAdmin, async (req, res) => {
    try { res.json(await Request.find({ status: { $in: ['Pending', 'Pending Return'] } }).sort({ createdAt: 1 })); } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/admin/approve', requireAdmin, async (req, res) => {
    try {
        const { requestId, approvedQuantity, reason, stockType } = req.body;
        const adminUser = req.authUser.username;
        const qty = parseInt(approvedQuantity, 10);
        if (isNaN(qty) || qty <= 0) return res.status(400).json({ error: 'จำนวนที่อนุมัติต้องมากกว่า 0' });

        const request = await Request.findOne({ requestId });
        if (!request) return res.status(404).json({ error: 'ไม่พบคำขอเบิกนี้' });
        if (request.status !== 'Pending') return res.status(400).json({ error: 'คำขอนี้ไม่ได้อยู่ในสถานะรออนุมัติ' });

        const targetField = stockType === 'Used' ? 'usedStock' : 'newStock';
        const updatedStock = await Stock.findOneAndUpdate(
            { itemType: request.itemType, size: request.size, [targetField]: { $gte: qty } },
            { $inc: { [targetField]: -qty } },
            { new: true }
        );
        if (!updatedStock) {
            const exists = await Stock.exists({ itemType: request.itemType, size: request.size });
            if (!exists) return res.status(404).json({ error: 'ไม่พบพัสดุในระบบ' });
            return res.status(400).json({ error: `สต๊อก${stockType === 'Used' ? 'มือสอง' : 'ของใหม่'} ไม่เพียงพอ` });
        }

        const transactionType = stockType === 'Used' ? 'OUT-USED' : 'OUT';
        const reqUser = await User.findOne({ name: request.requesterName }).lean();
        const requesterLabel = reqUser ? `${request.requesterName} (${reqUser.username})` : request.requesterName;
        const logReason = `เบิกจ่ายให้ ${requesterLabel}${stockType === 'Used' ? ' (มือสอง)' : ''}`;
        await new StockTransaction({ itemType: request.itemType, size: request.size, transactionType, quantity: -Math.abs(qty), reason: logReason, adminUser }).save();

        request.status = 'Approved'; 
        request.quantity = qty; 
        request.notes = `อนุมัติโดย ${adminUser} ${stockType === 'Used' ? '[จ่ายมือสอง]' : ''} ${reason ? '(' + reason + ')' : ''}`; 
        await request.save();
        
        await logAdminAction(adminUser, 'Approval', `อนุมัติใบเบิก ${requestId}`);
        sendPushMessage(request, 'อนุมัติคำขอ'); 
        
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/admin/reject', requireAdmin, async (req, res) => {
    try {
        const { requestId, reason } = req.body;
        const adminUser = req.authUser.username;
        const request = await Request.findOne({ requestId });
        if (!request) return res.status(404).json({ error: 'ไม่พบคำขอนี้' });
        if (request.status !== 'Pending' && request.status !== 'Pending Return') {
            return res.status(400).json({ error: 'คำขอนี้ไม่ได้อยู่ในสถานะรอดำเนินการ' });
        }

        if (request.status === 'Pending Return') {
            const partialMatch = (request.reason || '').match(/^ขอคืนจากใบเบิก ([^\s(]+)/);
            if (partialMatch && partialMatch[1]) {
                await Request.updateOne(
                    { requestId: partialMatch[1], status: 'Approved' },
                    { $inc: { quantity: request.quantity } }
                );
                request.status = 'Rejected';
                request.notes = `ปฏิเสธการคืนโดย ${adminUser}: ${reason || '-'}`;
            } else {
                request.status = 'Approved';
                request.notes = `ปฏิเสธการคืนโดย ${adminUser}: ${reason || '-'}`;
            }
        } else {
            request.status = 'Rejected';
            request.notes = `ปฏิเสธโดย ${adminUser}: ${reason || '-'}`;
        }

        await request.save();
        await logAdminAction(adminUser, 'Approval', `ปฏิเสธคำขอ ${requestId}`);
        sendPushMessage(request, 'ปฏิเสธคำขอ'); 
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/admin/return-only', requireAdmin, async (req, res) => {
    try {
        const { requestId, returnCondition, damageReason } = req.body;
        const adminUser = req.authUser.username;
        const request = await Request.findOne({ requestId });
        if (!request) return res.status(404).json({ error: 'ไม่พบคำขอคืนนี้' });
        if (request.status !== 'Pending Return') return res.status(400).json({ error: 'คำขอนี้ไม่ได้อยู่ในสถานะรอรับคืน' });

        const stock = await Stock.findOne({ itemType: request.itemType, size: request.size });
        if (!stock) return res.status(404).json({ error: 'ไม่พบพัสดุในระบบ' });
        
        const targetField = returnCondition === 'Used' ? 'usedStock' : 'damagedStock';
        const transactionType = returnCondition === 'Used' ? 'RETURN-USED' : 'RETURN-DAMAGED';

        stock[targetField] += request.quantity;
        await stock.save();

        const reqUserReturn = await User.findOne({ name: request.requesterName }).lean();
        const returnLabel = reqUserReturn ? `${request.requesterName} (${reqUserReturn.username})` : request.requesterName;
        await new StockTransaction({ itemType: request.itemType, size: request.size, transactionType, quantity: request.quantity, reason: `รับคืนจาก ${returnLabel}`, adminUser }).save();
        request.status = 'Returned';
        request.notes = `รับคืนโดย ${adminUser} (สภาพ: ${returnCondition}${damageReason ? ' - ' + damageReason : ''})`;
        await request.save();
        await logAdminAction(adminUser, 'Return', `รับคืนพัสดุ ${requestId} (${returnCondition})`);
        sendPushMessage(request, 'อนุมัติคำขอ'); 
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/admin/return-disburse', requireAdmin, async (req, res) => {
    try {
        const { requestId, returnCondition, disbursementType, damageReason } = req.body;
        const adminUser = req.authUser.username;
        const request = await Request.findOne({ requestId });
        if (!request) return res.status(404).json({ error: 'ไม่พบคำขอเปลี่ยนนี้' });
        if (request.status !== 'Pending Return') return res.status(400).json({ error: 'คำขอนี้ไม่ได้อยู่ในสถานะรอรับคืน/เปลี่ยน' });

        const stock = await Stock.findOne({ itemType: request.itemType, size: request.size });
        if (!stock) return res.status(404).json({ error: 'ไม่พบพัสดุในระบบ' });
        
        const outField = disbursementType === 'Used' ? 'usedStock' : 'newStock';
        if (stock[outField] < request.quantity) {
            return res.status(400).json({ error: `สต๊อก${disbursementType === 'Used' ? 'มือสอง' : 'ของใหม่'}ไม่พอสำหรับเปลี่ยน` });
        }

        const targetField = returnCondition === 'Used' ? 'usedStock' : 'damagedStock';
        const tTypeIn = returnCondition === 'Used' ? 'RETURN-USED' : 'RETURN-DAMAGED';
        stock[targetField] += request.quantity;
        stock[outField] -= request.quantity;
        await stock.save();

        const reqUserDisburse = await User.findOne({ name: request.requesterName }).lean();
        const disburseLabel = reqUserDisburse ? `${request.requesterName} (${reqUserDisburse.username})` : request.requesterName;
        await new StockTransaction({ itemType: request.itemType, size: request.size, transactionType: tTypeIn, quantity: request.quantity, reason: `รับคืนจาก ${disburseLabel}`, adminUser }).save();
        await new StockTransaction({ itemType: request.itemType, size: request.size, transactionType: disbursementType === 'Used' ? 'OUT-USED' : 'OUT', quantity: -Math.abs(request.quantity), reason: `เบิกจ่ายทดแทนให้ ${disburseLabel}`, adminUser }).save();

        request.status = 'Returned';
        request.notes = `รับคืน(${returnCondition}${damageReason ? ' - ' + damageReason : ''}) และจ่ายทดแทน(${disbursementType === 'Used' ? 'มือสอง' : 'ของใหม่'})แล้ว`;
        await request.save();
        const newReq = await new Request({ requestId: generateRequestId(), requesterName: request.requesterName, department: request.department, itemType: request.itemType, size: request.size, quantity: request.quantity, reason: `ทดแทนของชำรุด`, status: 'Approved' }).save();
        await logAdminAction(adminUser, 'Return & Replace', `รับคืนและจ่ายทดแทน ${requestId}`);
        
        sendPushMessage(newReq, 'อนุมัติคำขอ'); 
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ==========================================
// 📊 LOGS
// ==========================================
app.get('/api/logs', requireAdmin, async (req, res) => {
    try { res.json(await Log.find().sort({ createdAt: -1 })); } catch (err) { res.status(500).json({ error: err.message }); }
});

// ==========================================
// 💾 DAILY DATABASE BACKUP (Auto Cron + Admin API)
// ==========================================
const backupConfig = getBackupConfig();
let isDatabaseBackupRunning = false;

app.get('/api/admin/backups', requireAdmin, async (req, res) => {
    try {
        const cfg = getBackupConfig();
        const backups = listDatabaseBackups(cfg.backupDir);
        res.json({
            enabled: cfg.enabled,
            cronSchedule: cfg.cronSchedule,
            retentionDays: cfg.retentionDays,
            isRunning: isDatabaseBackupRunning,
            backups
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/admin/backups/run', requireAdmin, async (req, res) => {
    if (isDatabaseBackupRunning) {
        return res.status(409).json({ error: 'ระบบกำลังสำรองฐานข้อมูลอยู่ กรุณารอสักครู่แล้วลองใหม่' });
    }
    isDatabaseBackupRunning = true;
    try {
        const result = await runDatabaseBackup({
            connection: mongoose.connection,
            reason: 'manual-admin'
        });
        await logAdminAction(
            req.authUser.username,
            'Database Backup',
            `สำรองฐานข้อมูลด้วยตนเอง: ${result.filename} (${result.collectionCount} ตาราง, ${result.totalDocuments} รายการ)`
        );
        res.json({
            success: true,
            backup: {
                filename: result.filename,
                sizeBytes: result.sizeBytes,
                collectionCount: result.collectionCount,
                totalDocuments: result.totalDocuments,
                createdAt: result.createdAt,
                createdAtBangkok: result.createdAtBangkok,
                prunedFiles: result.prunedFiles
            }
        });
    } catch (err) {
        console.error('❌ [Manual Backup Error]:', err);
        res.status(500).json({ error: err.message || 'สำรองฐานข้อมูลไม่สำเร็จ' });
    } finally {
        isDatabaseBackupRunning = false;
    }
});

app.get('/api/admin/backups/download/:filename', requireAdmin, async (req, res) => {
    try {
        const cfg = getBackupConfig();
        const safePath = resolveSafeBackupPath(req.params.filename, cfg.backupDir);
        if (!safePath) {
            return res.status(404).json({ error: 'ไม่พบไฟล์สำรองข้อมูลที่ระบุ' });
        }
        const safeFilename = path.basename(safePath);
        res.setHeader('Content-Type', 'application/gzip');
        res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
        res.sendFile(safePath);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

if (backupConfig.enabled) {
    if (cron.validate(backupConfig.cronSchedule)) {
        cron.schedule(backupConfig.cronSchedule, async () => {
            if (isDatabaseBackupRunning) {
                console.warn('⚠️ [Auto Backup] ข้ามรอบนี้เนื่องจากมีการสำรองข้อมูลกำลังทำงานอยู่');
                return;
            }
            isDatabaseBackupRunning = true;
            try {
                const result = await runDatabaseBackup({
                    connection: mongoose.connection,
                    reason: 'daily'
                });
                const sizeKB = (result.sizeBytes / 1024).toFixed(2);
                console.log(`✅ [Auto Backup] สำรองฐานข้อมูลประจำวันสำเร็จ: ${result.filename} (${sizeKB} KB | ${result.collectionCount} ตาราง | ${result.totalDocuments} รายการ)`);
                if (result.prunedFiles.length > 0) {
                    console.log(`🧹 [Auto Backup] ลบไฟล์เก่าเกิน ${backupConfig.retentionDays} วัน: ${result.prunedFiles.length} ไฟล์`);
                }
            } catch (err) {
                console.error('❌ [Auto Backup Error]:', err.message || err);
            } finally {
                isDatabaseBackupRunning = false;
            }
        }, { timezone: 'Asia/Bangkok' });
        console.log(`💾 [Auto Backup] Enabled — schedule: "${backupConfig.cronSchedule}" (Asia/Bangkok), retention: ${backupConfig.retentionDays} days, dir: ${backupConfig.backupDir}`);
    } else {
        console.error(`❌ [Auto Backup] Invalid BACKUP_CRON expression: "${backupConfig.cronSchedule}"`);
    }
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`🚀 Server is running on port ${PORT}`));