const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const mongoose = require('mongoose');

const BACKUP_FILE_PATTERN = /^[A-Za-z0-9._-]+\.ejson\.gz$/;

function getBangkokTimestampParts(date = new Date()) {
    const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Bangkok',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
    });
    const parts = {};
    for (const p of formatter.formatToParts(date)) {
        if (p.type !== 'literal') parts[p.type] = p.value;
    }
    const hour = parts.hour === '24' ? '00' : parts.hour;
    const dateStr = `${parts.year}-${parts.month}-${parts.day}`;
    const timeCompact = `${hour}${parts.minute}${parts.second}`;
    const displayStr = `${dateStr} ${hour}:${parts.minute}:${parts.second} +07:00`;
    return { dateStr, timeCompact, displayStr };
}

function getBackupConfig() {
    const backupDir = process.env.BACKUP_DIR && process.env.BACKUP_DIR.trim()
        ? path.resolve(process.env.BACKUP_DIR.trim())
        : path.join(__dirname, '..', 'backups');
    const parsedRetention = parseInt(process.env.BACKUP_RETENTION_DAYS || '30', 10);
    const retentionDays = Number.isFinite(parsedRetention) && parsedRetention >= 1 ? parsedRetention : 30;
    const cronSchedule = (process.env.BACKUP_CRON || '0 2 * * *').trim();
    const enabled = String(process.env.BACKUP_ENABLED || 'true').trim().toLowerCase() !== 'false';
    return { backupDir, retentionDays, cronSchedule, enabled };
}

function getEjson() {
    const ejson = mongoose.mongo && mongoose.mongo.BSON && mongoose.mongo.BSON.EJSON;
    if (!ejson) {
        throw new Error('MongoDB BSON EJSON serializer is not available');
    }
    return ejson;
}

function sanitizeReason(reason) {
    const clean = String(reason || 'auto').toLowerCase().replace(/[^a-z0-9_-]/g, '');
    return clean || 'auto';
}

function pruneOldBackups(backupDir, retentionDays = 30) {
    if (!fs.existsSync(backupDir)) return [];
    const cutoffMs = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
    const files = fs.readdirSync(backupDir)
        .filter(name => BACKUP_FILE_PATTERN.test(name))
        .map(name => {
            const fullPath = path.join(backupDir, name);
            const stat = fs.statSync(fullPath);
            return { name, fullPath, mtimeMs: stat.mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);

    const pruned = [];
    // เก็บไฟล์ล่าสุดไว้อย่างน้อย 1 ไฟล์เสมอเพื่อความปลอดภัย
    for (let i = 1; i < files.length; i++) {
        if (files[i].mtimeMs < cutoffMs) {
            try {
                fs.unlinkSync(files[i].fullPath);
                pruned.push(files[i].name);
            } catch (_) {}
        }
    }
    return pruned;
}

async function runDatabaseBackup({
    connection = mongoose.connection,
    reason = 'daily',
    backupDir,
    retentionDays
} = {}) {
    const cfg = getBackupConfig();
    const targetDir = backupDir ? path.resolve(backupDir) : cfg.backupDir;
    const keepDays = Number.isFinite(retentionDays) && retentionDays >= 1 ? retentionDays : cfg.retentionDays;

    if (!connection || connection.readyState !== 1 || !connection.db) {
        throw new Error('ฐานข้อมูลยังไม่ได้เชื่อมต่อ ไม่สามารถสำรองข้อมูลได้');
    }

    fs.mkdirSync(targetDir, { recursive: true });
    const EJSON = getEjson();
    const db = connection.db;
    const dbName = db.databaseName || 'uniform_db';

    const colInfos = await db.listCollections().toArray();
    const collectionsData = {};
    const indexesData = {};
    const collectionStats = [];
    let totalDocuments = 0;

    for (const colInfo of colInfos) {
        const colName = colInfo.name;
        if (!colName || colName.startsWith('system.')) continue;

        const col = db.collection(colName);
        const docs = await col.find({}).toArray();
        let indexes = [];
        try {
            const rawIndexes = await col.indexes();
            indexes = rawIndexes.filter(idx => idx.name !== '_id_');
        } catch (_) {}

        collectionsData[colName] = docs;
        indexesData[colName] = indexes;
        collectionStats.push({ name: colName, count: docs.length });
        totalDocuments += docs.length;
    }

    const now = new Date();
    const bkk = getBangkokTimestampParts(now);
    const safeReason = sanitizeReason(reason);
    const safeDbName = String(dbName).replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `${safeDbName}_backup_${bkk.dateStr}_${bkk.timeCompact}_${safeReason}.ejson.gz`;
    const finalPath = path.join(targetDir, filename);
    const tmpPath = `${finalPath}.tmp`;

    const payload = {
        format: 'uniform-system-ejson-v1',
        metadata: {
            database: dbName,
            reason: safeReason,
            createdAt: now.toISOString(),
            createdAtBangkok: bkk.displayStr,
            collectionCount: collectionStats.length,
            totalDocuments,
            collections: collectionStats
        },
        indexes: indexesData,
        collections: collectionsData
    };

    const ejsonStr = EJSON.stringify(payload, { relaxed: false });
    const compressed = zlib.gzipSync(Buffer.from(ejsonStr, 'utf8'), { level: 6 });

    fs.writeFileSync(tmpPath, compressed);
    fs.renameSync(tmpPath, finalPath);

    const prunedFiles = pruneOldBackups(targetDir, keepDays);

    return {
        filename,
        filePath: finalPath,
        sizeBytes: compressed.length,
        database: dbName,
        reason: safeReason,
        collectionCount: collectionStats.length,
        totalDocuments,
        collections: collectionStats,
        createdAt: now.toISOString(),
        createdAtBangkok: bkk.displayStr,
        prunedFiles
    };
}

function listDatabaseBackups(backupDir) {
    const cfg = getBackupConfig();
    const targetDir = backupDir ? path.resolve(backupDir) : cfg.backupDir;
    if (!fs.existsSync(targetDir)) return [];

    return fs.readdirSync(targetDir)
        .filter(name => BACKUP_FILE_PATTERN.test(name))
        .map(name => {
            const fullPath = path.join(targetDir, name);
            const stat = fs.statSync(fullPath);
            return {
                filename: name,
                sizeBytes: stat.size,
                createdAt: stat.mtime.toISOString()
            };
        })
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function resolveSafeBackupPath(filename, backupDir) {
    const clean = String(filename || '').trim();
    if (!BACKUP_FILE_PATTERN.test(clean)) return null;
    const cfg = getBackupConfig();
    const targetDir = backupDir ? path.resolve(backupDir) : cfg.backupDir;
    const resolved = path.resolve(targetDir, clean);
    const dirWithSep = targetDir.endsWith(path.sep) ? targetDir : targetDir + path.sep;
    if (!resolved.startsWith(dirWithSep)) return null;
    if (!fs.existsSync(resolved)) return null;
    return resolved;
}

async function restoreDatabaseBackup({
    filePath,
    connection = mongoose.connection,
    createSafetyBackupFirst = true,
    backupDir
} = {}) {
    if (!filePath || !fs.existsSync(filePath)) {
        throw new Error(`ไม่พบไฟล์สำรองข้อมูล: ${filePath}`);
    }
    if (!connection || connection.readyState !== 1 || !connection.db) {
        throw new Error('ฐานข้อมูลยังไม่ได้เชื่อมต่อ ไม่สามารถกู้คืนข้อมูลได้');
    }

    const EJSON = getEjson();
    const compressed = fs.readFileSync(filePath);
    const jsonStr = zlib.gunzipSync(compressed).toString('utf8');
    const parsed = EJSON.parse(jsonStr, { relaxed: false });

    if (!parsed || parsed.format !== 'uniform-system-ejson-v1' || !parsed.collections || typeof parsed.collections !== 'object') {
        throw new Error('รูปแบบไฟล์สำรองข้อมูลไม่ถูกต้องหรือไม่รองรับ');
    }

    let safetyBackup = null;
    if (createSafetyBackupFirst) {
        safetyBackup = await runDatabaseBackup({
            connection,
            reason: 'pre-restore',
            backupDir
        });
    }

    const db = connection.db;
    const restoredCollections = [];
    let totalDocuments = 0;

    for (const [colName, docs] of Object.entries(parsed.collections)) {
        if (!colName || colName.startsWith('system.')) continue;
        const col = db.collection(colName);
        await col.deleteMany({});
        if (Array.isArray(docs) && docs.length > 0) {
            await col.insertMany(docs, { ordered: false });
            totalDocuments += docs.length;
        }

        const idxList = parsed.indexes && Array.isArray(parsed.indexes[colName]) ? parsed.indexes[colName] : [];
        for (const idx of idxList) {
            if (!idx || !idx.key || idx.name === '_id_') continue;
            const opts = {};
            if (idx.name) opts.name = idx.name;
            if (idx.unique) opts.unique = true;
            if (idx.sparse) opts.sparse = true;
            if (typeof idx.expireAfterSeconds === 'number') opts.expireAfterSeconds = idx.expireAfterSeconds;
            try {
                await col.createIndex(idx.key, opts);
            } catch (_) {}
        }

        restoredCollections.push({ name: colName, count: Array.isArray(docs) ? docs.length : 0 });
    }

    return {
        metadata: parsed.metadata,
        restoredCollections,
        totalDocuments,
        safetyBackup
    };
}

module.exports = {
    getBackupConfig,
    runDatabaseBackup,
    listDatabaseBackups,
    resolveSafeBackupPath,
    pruneOldBackups,
    restoreDatabaseBackup
};
