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
    const channelSecret = process.env.LINE_CHANNEL_SECRET;
    if (!channelSecret) return true;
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
    escapeRegex
};
