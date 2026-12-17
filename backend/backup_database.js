/**
 * สคริปต์สำรองฐานข้อมูล MongoDB แบบทันที (เก็บทุก Collection + รักษาชนิดข้อมูล BSON/EJSON + บีบอัด .ejson.gz)
 * ใช้งานบน Windows Server:
 *   node backup_database.js
 * หรือดับเบิลคลิกไฟล์ 6_backup_database_now.bat
 */
require('dotenv').config();
const mongoose = require('mongoose');
const { runDatabaseBackup, getBackupConfig } = require('./utils/dbBackup');

async function main() {
    if (!process.env.MONGO_URI) {
        console.error('❌ ไม่พบ MONGO_URI ในไฟล์ backend/.env');
        process.exit(1);
    }

    const cfg = getBackupConfig();
    console.log('🔗 กำลังเชื่อมต่อฐานข้อมูล MongoDB...');
    await mongoose.connect(process.env.MONGO_URI, { useNewUrlParser: true, useUnifiedTopology: true });
    console.log('✅ เชื่อมต่อสำเร็จ กำลังสำรองข้อมูลทุก Collection...');

    const result = await runDatabaseBackup({
        connection: mongoose.connection,
        reason: 'manual'
    });

    const sizeKB = (result.sizeBytes / 1024).toFixed(2);
    console.log('\n🎉 สำรองฐานข้อมูลสำเร็จ!');
    console.log(`   📁 ไฟล์      : ${result.filePath}`);
    console.log(`   📦 ขนาดไฟล์  : ${sizeKB} KB`);
    console.log(`   🗂️ Collections: ${result.collectionCount} ตาราง (${result.totalDocuments} รายการ)`);
    result.collections.forEach(c => {
        console.log(`      - ${c.name}: ${c.count} รายการ`);
    });
    if (result.prunedFiles.length > 0) {
        console.log(`   🧹 ลบไฟล์สำรองเก่าเกิน ${cfg.retentionDays} วัน: ${result.prunedFiles.length} ไฟล์`);
    }

    await mongoose.disconnect();
}

main().catch(async (err) => {
    console.error('❌ สำรองฐานข้อมูลไม่สำเร็จ:', err.message || err);
    try { await mongoose.disconnect(); } catch (_) {}
    process.exit(1);
});
