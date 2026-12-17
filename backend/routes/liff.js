const express = require('express');
const https = require('https');
const router = express.Router();
const User = require('../models/User');
const {
    verifyPassword,
    hashPassword,
    isLegacyPlaintextPassword,
    signSessionToken,
    createRateLimiter
} = require('../utils/auth');

const liffLoginLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 60,
    ipMax: 120,
    message: 'มีการพยายามเข้าสู่ระบบผ่าน LINE ถี่เกินไป กรุณารอสักครู่แล้วลองใหม่'
});

const liffBindLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 10,
    ipMax: 60,
    keyGenerator: (req, ip) => {
        const u = String(req.body?.username || '').trim().toLowerCase();
        return u ? `liff-bind:${ip}:${u}` : `liff-bind:${ip}`;
    },
    message: 'มีการพยายามผูกบัญชี LINE ถี่เกินไป กรุณารอสักครู่แล้วลองใหม่'
});

function httpsGetJson(url, headers = {}) {
    return new Promise((resolve) => {
        const req = https.get(url, { headers, timeout: 10000 }, (res) => {
            let body = '';
            res.on('data', (chunk) => { body += chunk; });
            res.on('end', () => {
                let json = null;
                try { json = JSON.parse(body); } catch (_) {}
                resolve({ statusCode: res.statusCode || 0, data: json });
            });
        });
        req.on('timeout', () => {
            req.destroy();
            resolve({ statusCode: 0, data: null });
        });
        req.on('error', () => resolve({ statusCode: 0, data: null }));
    });
}

async function verifyLineLiffAccessToken(accessToken) {
    const cleanToken = typeof accessToken === 'string' ? accessToken.trim() : '';
    if (!cleanToken) {
        return { ok: false, status: 400, error: 'กรุณาเปิดผ่านแอป LINE เพื่อยืนยันตัวตน (Missing LIFF accessToken)' };
    }

    const verifyRes = await httpsGetJson(
        `https://api.line.me/oauth2/v2.1/verify?access_token=${encodeURIComponent(cleanToken)}`
    );
    if (verifyRes.statusCode !== 200 || !verifyRes.data || !(Number(verifyRes.data.expires_in) > 0)) {
        return { ok: false, status: 401, error: 'ไม่สามารถยืนยันตัวตนกับ LINE ได้ กรุณาปิดแล้วเปิดผ่านแอป LINE ใหม่อีกครั้ง' };
    }

    const expectedChannelId = (process.env.LINE_LOGIN_CHANNEL_ID || '').trim();
    if (expectedChannelId && String(verifyRes.data.client_id || '') !== expectedChannelId) {
        return { ok: false, status: 401, error: 'LINE Token ไม่ตรงกับระบบ กรุณาเปิดผ่านแอป LINE ใหม่อีกครั้ง' };
    }

    const profileRes = await httpsGetJson('https://api.line.me/v2/profile', {
        Authorization: `Bearer ${cleanToken}`
    });
    if (profileRes.statusCode !== 200 || !profileRes.data || !profileRes.data.userId) {
        return { ok: false, status: 401, error: 'ไม่สามารถดึงข้อมูลผู้ใช้จาก LINE ได้ กรุณาลองใหม่อีกครั้ง' };
    }

    return { ok: true, lineUserId: String(profileRes.data.userId) };
}

// POST /api/liff/login
// เข้าสู่ระบบด้วย LINE LIFF Access Token (ยืนยันตัวตนกับเซิร์ฟเวอร์ LINE จริง)
router.post('/login', liffLoginLimiter, async (req, res) => {
    try {
        const { accessToken } = req.body || {};
        const lineAuth = await verifyLineLiffAccessToken(accessToken);
        if (!lineAuth.ok) {
            return res.status(lineAuth.status).json({ error: lineAuth.error });
        }

        const user = await User.findOne({ lineUserId: lineAuth.lineUserId });
        if (!user) {
            return res.status(404).json({ error: 'ไม่พบบัญชีที่ผูกกับ LINE นี้' });
        }

        if (user.status !== 'active') return res.status(403).json({ error: 'บัญชีนี้ถูกระงับการใช้งาน' });

        res.json({ 
            username: user.username, 
            name: user.name, 
            department: user.department, 
            role: user.role, 
            isHeadApprover: user.isHeadApprover, 
            headDepartments: Array.isArray(user.headDepartments) ? user.headDepartments : [],
            isHrApprover: user.isHrApprover === true,
            isExecutiveApprover: user.isExecutiveApprover === true,
            execDepartments: Array.isArray(user.execDepartments) ? user.execDepartments : [],
            isT5Approver: user.isT5Approver === true,
            mustChangePassword: user.mustChangePassword,
            token: signSessionToken(user)
        });
    } catch (err) {
        console.error('LIFF Login Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/liff/bind
// ผูกบัญชี LINE กับบัญชีผู้ใช้งานเดิม (ยืนยันตัวตนทั้ง LINE Token และรหัสผ่าน)
router.post('/bind', liffBindLimiter, async (req, res) => {
    try {
        const { accessToken, username, password } = req.body || {};
        if (!username || !password) {
            return res.status(400).json({ error: 'กรุณากรอกข้อมูลให้ครบถ้วน' });
        }

        const lineAuth = await verifyLineLiffAccessToken(accessToken);
        if (!lineAuth.ok) {
            return res.status(lineAuth.status).json({ error: lineAuth.error });
        }
        const lineUserId = lineAuth.lineUserId;

        const user = await User.findOne({ username });
        if (!user || !verifyPassword(password, user.password)) {
            return res.status(401).json({ error: 'รหัสพนักงานหรือรหัสผ่านไม่ถูกต้อง' });
        }

        if (user.status !== 'active') return res.status(403).json({ error: 'บัญชีนี้ถูกระงับการใช้งาน' });

        // ป้องกันการผูก LINE ซ้ำกับบัญชีพนักงานอื่น หรือรหัสพนักงานที่มีบัญชี LINE อื่นผูกอยู่แล้ว
        const existingOwner = await User.findOne({ lineUserId, username: { $ne: user.username } }).select('username').lean();
        if (existingOwner) {
            return res.status(409).json({ error: 'บัญชี LINE นี้ถูกผูกไว้กับรหัสพนักงานอื่นแล้ว กรุณาติดต่อ Admin เพื่อปลดการผูก LINE เดิมก่อน' });
        }
        if (user.lineUserId && user.lineUserId !== lineUserId) {
            return res.status(409).json({ error: 'รหัสพนักงานนี้ถูกผูกไว้กับบัญชี LINE อื่นแล้ว กรุณาติดต่อ Admin เพื่อปลดการผูก LINE เดิมก่อน' });
        }

        // ผูกบัญชี LINE และอัปเกรดรหัสผ่านเป็น Hash หากยังเป็นแบบเดิม
        user.lineUserId = lineUserId;
        if (isLegacyPlaintextPassword(user.password)) {
            user.password = hashPassword(password);
        }
        if (String(password) === '000000' && user.role !== 'admin') {
            user.mustChangePassword = true;
        }
        await user.save();

        res.json({ 
            username: user.username, 
            name: user.name, 
            department: user.department, 
            role: user.role, 
            isHeadApprover: user.isHeadApprover, 
            headDepartments: Array.isArray(user.headDepartments) ? user.headDepartments : [],
            isHrApprover: user.isHrApprover === true,
            isExecutiveApprover: user.isExecutiveApprover === true,
            execDepartments: Array.isArray(user.execDepartments) ? user.execDepartments : [],
            isT5Approver: user.isT5Approver === true,
            mustChangePassword: user.mustChangePassword,
            token: signSessionToken(user)
        });
    } catch (err) {
        console.error('LIFF Bind Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

module.exports = router;
