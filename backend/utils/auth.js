const crypto = require('crypto');
const jwt = require('jsonwebtoken');

function getJwtSecret() {
    if (process.env.JWT_SECRET && process.env.JWT_SECRET.trim()) {
        return process.env.JWT_SECRET.trim();
    }
    const seed = process.env.MONGO_URI || 'vana-default-session-seed-2026';
    return crypto.createHash('sha256').update(`session-secret:${seed}`).digest('hex');
}

function hashPassword(plain) {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(String(plain), salt, 64).toString('hex');
    return `scrypt$${salt}$${derived}`;
}

function verifyPassword(input, stored) {
    if (typeof input !== 'string' || typeof stored !== 'string' || !stored) return false;
    if (stored.startsWith('scrypt$')) {
        const parts = stored.split('$');
        if (parts.length !== 3) return false;
        const [, salt, hexHash] = parts;
        if (!salt || !hexHash) return false;
        const derived = crypto.scryptSync(input, salt, 64);
        const expected = Buffer.from(hexHash, 'hex');
        if (derived.length !== expected.length) return false;
        return crypto.timingSafeEqual(derived, expected);
    }
    return input === stored;
}

function isLegacyPlaintextPassword(stored) {
    return typeof stored === 'string' && stored.length > 0 && !stored.startsWith('scrypt$');
}

function signSessionToken(user) {
    return jwt.sign(
        {
            username: user.username,
            role: user.role || 'user'
        },
        getJwtSecret(),
        { expiresIn: '7d' }
    );
}

function verifySessionToken(token) {
    if (!token) return null;
    try {
        return jwt.verify(token, getJwtSecret());
    } catch (_) {
        return null;
    }
}

function extractBearerToken(req) {
    const authHeader = req.headers && req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
        return authHeader.slice(7).trim();
    }
    return '';
}

function createAttachAuthMiddleware(User) {
    return async (req, res, next) => {
        try {
            const token = extractBearerToken(req);
            if (!token) return next();
            const decoded = verifySessionToken(token);
            if (!decoded || !decoded.username) return next();
            const liveUser = await User.findOne({ username: decoded.username }).lean();
            if (liveUser && liveUser.status === 'active') {
                req.authUser = liveUser;
            }
        } catch (_) {}
        next();
    };
}

function verifyLineWebhookSignature(req) {
    const channelSecret = (process.env.LINE_CHANNEL_SECRET || '').trim();
    if (!channelSecret) {
        console.error('❌ [Security] LINE_CHANNEL_SECRET is not set — rejecting LINE webhook request');
        return false;
    }
    const signature = req.headers && req.headers['x-line-signature'];
    if (!signature || !req.rawBody) return false;
    const expected = crypto
        .createHmac('sha256', channelSecret)
        .update(req.rawBody)
        .digest('base64');
    const a = Buffer.from(signature);
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function isWaterparkApprover(user) {
    return Boolean(
        user &&
        (user.role === 'admin' ||
            user.isHeadApprover ||
            user.isHrApprover ||
            user.isExecutiveApprover ||
            user.isT5Approver)
    );
}

function requireAuth(req, res, next) {
    if (!req.authUser) {
        return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบใหม่อีกครั้ง (Unauthorized)' });
    }
    next();
}

function requireAdmin(req, res, next) {
    if (!req.authUser) {
        return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบใหม่อีกครั้ง (Unauthorized)' });
    }
    if (req.authUser.role !== 'admin') {
        return res.status(403).json({ error: 'เฉพาะ Admin เท่านั้นที่สามารถดำเนินการนี้ได้' });
    }
    next();
}

function requireApproverOrAdmin(req, res, next) {
    if (!req.authUser) {
        return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบใหม่อีกครั้ง (Unauthorized)' });
    }
    if (!isWaterparkApprover(req.authUser)) {
        return res.status(403).json({ error: 'ไม่มีสิทธิ์เข้าถึงส่วนนี้' });
    }
    next();
}

function getClientIp(req) {
    const raw = req.ip || req.socket?.remoteAddress || 'unknown';
    return String(raw).replace(/^::ffff:/, '');
}

function createRateLimiter({ windowMs = 15 * 60 * 1000, max = 20, ipMax = 120, keyGenerator = null, message = 'มีการพยายามใช้งานถี่เกินไป กรุณารอสักครู่แล้วลองใหม่' } = {}) {
    const keyHits = new Map();
    const ipHits = new Map();

    const pruneBucket = (map, now) => {
        for (const [k, entry] of map.entries()) {
            if (now >= entry.resetAt) map.delete(k);
        }
    };

    const timer = setInterval(() => {
        const now = Date.now();
        pruneBucket(keyHits, now);
        pruneBucket(ipHits, now);
    }, Math.max(windowMs, 60 * 1000));
    if (typeof timer.unref === 'function') timer.unref();

    const hitAndCheck = (map, key, limit, now) => {
        let entry = map.get(key);
        if (!entry || now >= entry.resetAt) {
            entry = { count: 0, resetAt: now + windowMs };
            map.set(key, entry);
        }
        entry.count += 1;
        return {
            exceeded: entry.count > limit,
            retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000))
        };
    };

    return (req, res, next) => {
        const now = Date.now();
        const ip = getClientIp(req);

        const ipCheck = hitAndCheck(ipHits, ip, ipMax, now);
        if (ipCheck.exceeded) {
            res.set('Retry-After', String(ipCheck.retryAfterSec));
            return res.status(429).json({ error: message });
        }

        if (typeof keyGenerator === 'function') {
            const customKey = keyGenerator(req, ip);
            if (customKey) {
                const keyCheck = hitAndCheck(keyHits, customKey, max, now);
                if (keyCheck.exceeded) {
                    res.set('Retry-After', String(keyCheck.retryAfterSec));
                    return res.status(429).json({ error: message });
                }
            }
        }

        next();
    };
}

function escapeRegex(value) {
    return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

module.exports = {
    getJwtSecret,
    hashPassword,
    verifyPassword,
    isLegacyPlaintextPassword,
    signSessionToken,
    verifySessionToken,
    createAttachAuthMiddleware,
    verifyLineWebhookSignature,
    isWaterparkApprover,
    requireAuth,
    requireAdmin,
    requireApproverOrAdmin,
    createRateLimiter,
    escapeRegex
};
