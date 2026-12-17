/**
 * สคริปต์กู้คืนฐานข้อมูลจากไฟล์สำรอง (.ejson.gz)
 * ใช้งานบน Windows Server:
 *   node restore_database.js                      (โหมดเลือกไฟล์จากรายการ)
 *   node restore_database.js <filename> --yes     (กู้คืนไฟล์ที่ระบุทันที)
 * หรือดับเบิลคลิกไฟล์ 7_restore_database.bat
 */
require('dotenv').config();
const path = require('path');
const readline = require('readline');
const mongoose = require('mongoose');
const {
    getBackupConfig,
    listDatabaseBackups,
    resolveSafeBackupPath,
    restoreDatabaseBackup
} = require('./utils/dbBackup');

function ask(rl, question) {
    return new Promise(resolve => rl.question(question, answer => resolve(answer.trim())));
}

async function main() {
    if (!process.env.MONGO_URI) {
        console.error('❌ ไม่พบ MONGO_URI ในไฟล์ backend/.env');
        process.exit(1);
    }

    const cfg = getBackupConfig();
    const backups = listDatabaseBackups(cfg.backupDir);
    if (backups.length === 0) {
        console.error(`❌ ไม่พบไฟล์สำรองข้อมูล (.ejson.gz) ในโฟลเดอร์: ${cfg.backupDir}`);
        process.exit(1);
    }

    const cliFilename = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : '';
    const autoConfirm = process.argv.includes('--yes');

    let targetPath = '';
    let selectedName = '';

    if (cliFilename) {
        targetPath = resolveSafeBackupPath(cliFilename, cfg.backupDir) || (path.isAbsolute(cliFilename) ? cliFilename : '');
        selectedName = path.basename(targetPath || cliFilename);
        if (!targetPath) {
            console.error(`❌ ไม่พบไฟล์สำรองชื่อ: ${cliFilename}`);
            process.exit(1);
        }
    } else {
        console.log('======================================================');
        console.log('♻️  กู้คืนฐานข้อมูลจากไฟล์สำรอง (Database Restore)');
        console.log('======================================================');
        console.log(`โฟลเดอร์สำรอง: ${cfg.backupDir}\n`);

        backups.forEach((b, idx) => {
            const sizeKB = (b.sizeBytes / 1024).toFixed(1);
            const dateStr = new Date(b.createdAt).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' });
            console.log(`  [${idx + 1}] ${b.filename}  (${sizeKB} KB | ${dateStr})`);
        });

        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        try {
            const pick = await ask(rl, `\nเลือกหมายเลขไฟล์ที่ต้องการกู้คืน (1-${backups.length}) หรือพิมพ์ 0 เพื่อยกเลิก: `);
            const index = parseInt(pick, 10) - 1;
            if (isNaN(index) || index < 0 || index >= backups.length) {
                console.log('ยกเลิกการกู้คืนข้อมูล');
                process.exit(0);
            }
            selectedName = backups[index].filename;
            targetPath = resolveSafeBackupPath(selectedName, cfg.backupDir);

            console.log(`\n⚠️  คำเตือน: ข้อมูลปัจจุบันจะถูกแทนที่ด้วยไฟล์: ${selectedName}`);
            console.log('   (ระบบจะสร้างไฟล์สำรองข้อมูลปัจจุบันเก็บไว้ก่อนกู้คืนให้อัตโนมัติ)');
            const confirm = await ask(rl, 'พิมพ์คำว่า YES เพื่อยืนยันการกู้คืน: ');
            if (confirm !== 'YES') {
                console.log('ยกเลิกการกู้คืนข้อมูล');
                process.exit(0);
            }
        } finally {
            rl.close();
        }
    }

    if (cliFilename && !autoConfirm) {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        try {
            const confirm = await ask(rl, `ยืนยันกู้คืนไฟล์ ${selectedName} ? พิมพ์ YES: `);
            if (confirm !== 'YES') {
                console.log('ยกเลิกการกู้คืนข้อมูล');
                process.exit(0);
            }
        } finally {
            rl.close();
        }
    }

    console.log('\n🔗 กำลังเชื่อมต่อฐานข้อมูล MongoDB...');
    await mongoose.connect(process.env.MONGO_URI, { useNewUrlParser: true, useUnifiedTopology: true });
    console.log('🛡️ กำลังสร้างไฟล์สำรองก่อนกู้คืนและดำเนินการกู้คืนข้อมูล...');

    const result = await restoreDatabaseBackup({
        filePath: targetPath,
        connection: mongoose.connection,
        createSafetyBackupFirst: true,
        backupDir: cfg.backupDir
    });

    console.log('\n🎉 กู้คืนฐานข้อมูลสำเร็จ 100%!');
    if (result.safetyBackup) {
        console.log(`   🛡️ ไฟล์สำรองก่อนกู้คืน: ${result.safetyBackup.filename}`);
    }
    console.log(`   📦 กู้คืนทั้งหมด: ${result.restoredCollections.length} ตาราง (${result.totalDocuments} รายการ)`);
    result.restoredCollections.forEach(c => {
        console.log(`      - ${c.name}: ${c.count} รายการ`);
    });

    await mongoose.disconnect();
}

main().catch(async (err) => {
    console.error('❌ กู้คืนฐานข้อมูลไม่สำเร็จ:', err.message || err);
    try { await mongoose.disconnect(); } catch (_) {}
    process.exit(1);
});
