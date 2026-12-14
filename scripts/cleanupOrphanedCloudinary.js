require('dotenv').config();
const { Pool } = require('pg');
const { runCloudinaryOrphanCleanup } = require('../services/cloudinaryCleanupService');

const DB_URL =
    process.env.DATABASE_URL ||
    'postgresql://dating_db_j6yd_user:6sKEcyem8WshFoyHlgJ7FijidmyJAEvC@dpg-d60010ggjchc739mpbcg-a.frankfurt-postgres.render.com/dating_db_j6yd';

async function main() {
    const shouldDelete = process.argv.includes('--delete');
    const pool = new Pool({ connectionString: DB_URL, ssl: { rejectUnauthorized: false } });
    try {
        const summary = await runCloudinaryOrphanCleanup(pool, { dryRun: !shouldDelete });
        console.log('CLOUDINARY_CLEANUP_RESULT', summary);
        if (!shouldDelete) {
            console.log('DRY RUN complete. Pass --delete to actually delete ONLY orphaned assets.');
        }
    } finally {
        await pool.end();
    }
}

main().catch((err) => {
    console.error('CLEANUP_ERROR:', err);
    process.exit(1);
});
