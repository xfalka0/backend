const db = require('../db');
const { sanitizeUser } = require('../utils/helpers');
const { getActiveCustomerIds } = require('../utils/autoMessageSystem');
const { getOnlineCustomerSocketUserIds } = require('../utils/presenceManager');
const { isUserPremiumActive } = require('../utils/vipUtils');
const {
    ensureMessageAttributionColumns,
    PAYMENT_ATTRIBUTION_SELECT,
    PAYMENT_ATTRIBUTION_LATERAL_SQL
} = require('../utils/paymentAttribution');

const TR_TZ = 'Europe/Istanbul';
const NET_FACTOR = 0.65; // %35 Google Play / vergi kesintisi sonrası net gelir
const toNet = (val) => Number((parseFloat(val || 0) * NET_FACTOR).toFixed(2));
const toGross = (val) => Number(parseFloat(val || 0).toFixed(2));

const OVERVIEW_CACHE_TTL_MS = 30000;
let overviewCache = { data: null, expiresAt: 0 };
let overviewInFlight = null;
let statsIndexesPromise = null;

async function ensureStatsIndexes() {
    if (!statsIndexesPromise) {
        statsIndexesPromise = (async () => {
            try {
                await db.query('CREATE INDEX IF NOT EXISTS idx_payments_created_at ON payments (created_at DESC)');
                await db.query('CREATE INDEX IF NOT EXISTS idx_payments_user_id_text ON payments ((user_id::text))');
                await db.query('CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages (created_at DESC)');
                await db.query('CREATE INDEX IF NOT EXISTS idx_activities_action_created ON activities (action_type, created_at DESC)');
                await db.query('CREATE INDEX IF NOT EXISTS idx_activities_user_action ON activities (user_id, action_type)');
                await db.query('CREATE INDEX IF NOT EXISTS idx_users_role_created ON users (role, created_at DESC)');
            } catch (err) {
                statsIndexesPromise = null;
                console.warn('[STATS] Index ensure warning:', err.message);
            }
        })();
    }
    return statsIndexesPromise;
}

function formatDailyReportRows(rows) {
    return (rows || []).map((row) => ({
        date: row.date,
        registered: row.registered,
        cohortPaying: row.cohort_paying,
        cohortRatePct: row.registered > 0 ? Number(((row.cohort_paying / row.registered) * 100).toFixed(1)) : 0,
        cohortRevenue: toNet(row.cohort_revenue || 0),
        grossCohortRevenue: toGross(row.cohort_revenue || 0),
        totalBuyers: row.total_buyers,
        totalOrders: row.total_orders,
        totalRevenue: toNet(row.total_revenue || 0),
        grossTotalRevenue: toGross(row.total_revenue || 0)
    }));
}

async function queryDailyReportByDates(startDateStr, endDateStr) {
    const res = await db.query(`
        WITH rng AS (
            SELECT
                $1::date AS s_date,
                $2::date AS e_date,
                (($1::date)::timestamp AT TIME ZONE '${TR_TZ}') AS s_at,
                ((($2::date + 1)::timestamp) AT TIME ZONE '${TR_TZ}') AS e_at
        ),
        days AS (
            SELECT generate_series(rng.s_date, rng.e_date, INTERVAL '1 day')::date AS day
            FROM rng
        ),
        pay_totals AS (
            SELECT p.user_id::text AS uid, COALESCE(SUM(p.amount), 0)::numeric(12,2) AS paid_total
            FROM payments p CROSS JOIN rng
            WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
              AND p.created_at >= rng.s_at
            GROUP BY p.user_id::text
        ),
        u_cohort AS (
            SELECT
                ((u.created_at AT TIME ZONE 'UTC') AT TIME ZONE '${TR_TZ}')::date AS reg_day,
                COUNT(*) FILTER (WHERE COALESCE(pt.paid_total, 0) > 0)::int AS cohort_paying_count,
                COALESCE(pt.paid_total, 0) AS user_paid_total
            FROM users u
            CROSS JOIN rng
            LEFT JOIN pay_totals pt ON pt.uid = u.id::text
            WHERE u.role = 'user'
              AND COALESCE(u.account_status, 'active') != 'deleted'
              AND u.created_at >= rng.s_at
              AND u.created_at < rng.e_at
            GROUP BY 1, u.id, pt.paid_total
        ),
        u_day_agg AS (
            SELECT reg_day AS day,
                   COUNT(*)::int AS registered_count,
                   SUM(cohort_paying_count)::int AS cohort_paying_count,
                   COALESCE(SUM(user_paid_total), 0)::numeric(12,2) AS cohort_revenue
            FROM u_cohort
            GROUP BY reg_day
        ),
        p_day_agg AS (
            SELECT ((p.created_at AT TIME ZONE 'UTC') AT TIME ZONE '${TR_TZ}')::date AS day,
                   COUNT(DISTINCT p.user_id)::int AS day_buyers_count,
                   COUNT(*)::int AS day_orders_count,
                   COALESCE(SUM(p.amount), 0)::numeric(12,2) AS day_revenue
            FROM payments p CROSS JOIN rng
            WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
              AND p.created_at >= rng.s_at
              AND p.created_at < rng.e_at
            GROUP BY 1
        )
        SELECT
            TO_CHAR(d.day, 'YYYY-MM-DD') AS date,
            COALESCE(ua.registered_count, 0)::int AS registered,
            COALESCE(ua.cohort_paying_count, 0)::int AS cohort_paying,
            COALESCE(ua.cohort_revenue, 0)::numeric(12,2) AS cohort_revenue,
            COALESCE(pa.day_buyers_count, 0)::int AS total_buyers,
            COALESCE(pa.day_orders_count, 0)::int AS total_orders,
            COALESCE(pa.day_revenue, 0)::numeric(12,2) AS total_revenue
        FROM days d
        LEFT JOIN u_day_agg ua ON ua.day = d.day
        LEFT JOIN p_day_agg pa ON pa.day = d.day
        ORDER BY d.day DESC
    `, [startDateStr, endDateStr]);
    return formatDailyReportRows(res.rows);
}

async function getDailyReportHistory(req) {
    await ensureStatsIndexes();
    const todayTr = new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
    let start;
    let end;

    if (req.query.start || req.query.end) {
        const parsed = parseDateRange(req.query.start, req.query.end);
        start = parsed.start;
        end = parsed.end > todayTr ? todayTr : parsed.end;
    } else if (String(req.query.days || '').toLowerCase() === 'all') {
        const minRes = await db.query(`
            SELECT TO_CHAR(
                LEAST(
                    COALESCE((SELECT MIN(((created_at AT TIME ZONE 'UTC') AT TIME ZONE '${TR_TZ}')::date) FROM users WHERE role = 'user' AND COALESCE(account_status, 'active') != 'deleted'), CURRENT_DATE),
                    COALESCE((SELECT MIN(((created_at AT TIME ZONE 'UTC') AT TIME ZONE '${TR_TZ}')::date) FROM payments WHERE COALESCE(status, 'completed') IN ('completed', 'completed_vip')), CURRENT_DATE)
                ),
                'YYYY-MM-DD'
            ) AS min_day
        `);
        const minDay = minRes.rows[0]?.min_day || todayTr;
        const minTs = new Date(`${minDay}T00:00:00Z`).getTime();
        const maxBackTs = new Date(`${todayTr}T00:00:00Z`).getTime() - 730 * 86400000;
        start = minTs < maxBackTs ? new Date(maxBackTs).toISOString().slice(0, 10) : minDay;
        end = todayTr;
    } else {
        const days = Math.min(Math.max(parseInt(req.query.days || '30', 10) || 30, 1), 730);
        const startTs = new Date(`${todayTr}T00:00:00Z`).getTime() - (days - 1) * 86400000;
        start = new Date(startTs).toISOString().slice(0, 10);
        end = todayTr;
    }

    // Clamp span to max 730 days
    const sTs = new Date(`${start}T00:00:00Z`).getTime();
    const eTs = new Date(`${end}T00:00:00Z`).getTime();
    if (eTs - sTs > 730 * 86400000) {
        start = new Date(eTs - 730 * 86400000).toISOString().slice(0, 10);
    }

    const rows = await queryDailyReportByDates(start, end);
    return {
        start,
        end,
        daysCount: rows.length,
        rows
    };
}

function calcDeltaPct(current, previous) {
    const cur = Number(current) || 0;
    const prev = Number(previous) || 0;
    if (prev <= 0) return cur > 0 ? 100 : 0;
    return Number((((cur - prev) / prev) * 100).toFixed(1));
}

function parseDateRange(startStr, endStr) {
    const todayTr = new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
    const clean = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || '').trim()) ? String(s).trim() : null);
    const start = clean(startStr) || todayTr;
    const end = clean(endStr) || start;
    return start <= end ? { start, end } : { start: end, end: start };
}

function sanitizeAvatarList(rows, req) {
    return (rows || []).map((row) => {
        const cleaned = sanitizeUser({ avatar_url: row.avatar_url || row.user_avatar }, req);
        const av = cleaned ? cleaned.avatar_url : (row.avatar_url || row.user_avatar);
        return row.user_avatar !== undefined
            ? { ...row, user_avatar: av }
            : { ...row, avatar_url: av };
    });
}

function resolveOnlineCustomerIds() {
    const merged = new Set([
        ...getOnlineCustomerSocketUserIds(),
        ...getActiveCustomerIds(),
    ]);
    return Array.from(merged);
}

/**
 * Shared real-time Live Activity & Funnel Radar query (used by both full overview and /api/admin/live-pulse).
 */
async function getLivePulseStats(req) {
    const onlineIds = resolveOnlineCustomerIds();
    const [hotZeroCoinRes, signalCountsRes] = await Promise.all([
        db.query(`
            SELECT u.id, u.username, u.display_name, u.email, u.avatar_url, u.balance, u.city, u.age,
                   u.last_login_at, u.created_at,
                   (u.id::text = ANY($1::text[])) AS is_online,
                   COALESCE((SELECT COUNT(*) FROM payments p WHERE p.user_id::text = u.id::text AND COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')), 0)::int AS pay_count,
                   (SELECT c.id FROM chats c WHERE c.user_id = u.id ORDER BY c.last_message_at DESC NULLS LAST LIMIT 1) AS last_chat_id
            FROM users u
            WHERE u.role = 'user'
              AND COALESCE(u.account_status, 'active') = 'active'
              AND u.balance <= 10
              AND (u.id::text = ANY($1::text[]) OR COALESCE(u.last_login_at, u.created_at) >= NOW() - INTERVAL '12 hours')
            ORDER BY (u.id::text = ANY($1::text[])) DESC, COALESCE(u.last_login_at, u.created_at) DESC
            LIMIT 15
        `, [onlineIds]),
        db.query(`
            SELECT
                (SELECT COUNT(DISTINCT user_id)::int FROM activities WHERE action_type = 'free_messages_exhausted' AND created_at >= NOW() - INTERVAL '24 hours') AS exhausted_24h,
                (SELECT COUNT(DISTINCT user_id)::int FROM activities WHERE action_type = 'push_unregistered' AND created_at >= NOW() - INTERVAL '24 hours') AS push_unreg_24h,
                (SELECT COUNT(*)::int FROM users WHERE role = 'user' AND COALESCE(ai_hook_sent, false) = true) AS ai_hooks_total,
                (SELECT COUNT(*)::int FROM users u WHERE u.role = 'user' AND COALESCE(u.ai_hook_sent, false) = true AND EXISTS (SELECT 1 FROM payments p WHERE p.user_id::text = u.id::text AND COALESCE(p.status, 'completed') IN ('completed', 'completed_vip'))) AS ai_hooks_paid
        `),
    ]);
    const sig = signalCountsRes.rows[0] || {};
    return {
        liveOnlineCount: onlineIds.length,
        hotZeroCoinUsers: sanitizeAvatarList(hotZeroCoinRes.rows, req),
        exhausted24h: sig.exhausted_24h || 0,
        pushUnregistered24h: sig.push_unreg_24h || 0,
        aiHooksTotal: sig.ai_hooks_total || 0,
        aiHooksPaid: sig.ai_hooks_paid || 0,
        aiHookConversionPct: sig.ai_hooks_total > 0 ? Number(((sig.ai_hooks_paid / sig.ai_hooks_total) * 100).toFixed(1)) : 0,
    };
}

/**
 * Computes full executive overview metrics for the redesigned Admin Dashboard.
 */
async function getDashboardOverviewStats(req) {
    const forceRefresh = req?.query?.refresh === '1';
    if (!forceRefresh && overviewCache.data && Date.now() < overviewCache.expiresAt) {
        return overviewCache.data;
    }
    if (!forceRefresh && overviewInFlight) {
        return overviewInFlight;
    }

    overviewInFlight = (async () => {
        try {
            const result = await computeDashboardOverviewStats(req);
            overviewCache = { data: result, expiresAt: Date.now() + OVERVIEW_CACHE_TTL_MS };
            return result;
        } finally {
            overviewInFlight = null;
        }
    })();

    return overviewInFlight;
}

async function computeDashboardOverviewStats(req) {
    await Promise.all([ensureMessageAttributionColumns(), ensureStatsIndexes()]);
    const activeIds = resolveOnlineCustomerIds();

    const [
        revSummaryRes,
        userSummaryRes,
        revByPkgRes,
        revByMethodRes,
        topCitiesRes,
        genderRes,
        funnelRes,
        speedRes,
        peakHoursRegRes,
        peakHoursPayRes,
        recentPaymentsRes,
        livePulseData,
        loyalBuyersRes,
        expiringPremiumRes,
        newUsersPeriodsRes,
        newUsersTodayListRes,
        newUsersYesterdayListRes,
        newUsersWeekListRes,
        newUsersMonthListRes,
        dailyReportRes,
        todayActivityRes,
        todayPackagesRes,
        yesterdayActivityRes,
        yesterdayPackagesRes,
        optionalTodayRes
    ] = await Promise.all([
        // 1. Real payments revenue & conversion summary (Europe/Istanbul day boundaries)
        db.query(`
            WITH bounds AS (
                SELECT
                    (date_trunc('day', NOW() AT TIME ZONE '${TR_TZ}') AT TIME ZONE '${TR_TZ}') AS today_start,
                    ((date_trunc('day', NOW() AT TIME ZONE '${TR_TZ}') - INTERVAL '1 day') AT TIME ZONE '${TR_TZ}') AS yesterday_start,
                    (date_trunc('week', NOW() AT TIME ZONE '${TR_TZ}') AT TIME ZONE '${TR_TZ}') AS week_start,
                    ((date_trunc('week', NOW() AT TIME ZONE '${TR_TZ}') - INTERVAL '7 days') AT TIME ZONE '${TR_TZ}') AS prev_week_start,
                    (date_trunc('month', NOW() AT TIME ZONE '${TR_TZ}') AT TIME ZONE '${TR_TZ}') AS month_start,
                    ((date_trunc('month', NOW() AT TIME ZONE '${TR_TZ}') - INTERVAL '1 month') AT TIME ZONE '${TR_TZ}') AS prev_month_start
            ),
            completed AS (
                SELECT p.*, b.today_start, b.yesterday_start, b.week_start, b.prev_week_start, b.month_start, b.prev_month_start
                FROM payments p CROSS JOIN bounds b
                WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
            ),
            buyer_counts AS (
                SELECT user_id, COUNT(*)::int AS orders, COALESCE(SUM(amount), 0) AS spent
                FROM completed
                GROUP BY user_id
            )
            SELECT
                COALESCE((SELECT SUM(amount) FROM completed), 0)::numeric(12,2) AS total_revenue,
                COALESCE((SELECT SUM(amount) FROM completed WHERE created_at >= today_start), 0)::numeric(12,2) AS today_revenue,
                COALESCE((SELECT SUM(amount) FROM completed WHERE created_at >= yesterday_start AND created_at < today_start), 0)::numeric(12,2) AS yesterday_revenue,
                COALESCE((SELECT SUM(amount) FROM completed WHERE created_at >= week_start), 0)::numeric(12,2) AS week_revenue,
                COALESCE((SELECT SUM(amount) FROM completed WHERE created_at >= prev_week_start AND created_at < week_start), 0)::numeric(12,2) AS prev_week_revenue,
                COALESCE((SELECT SUM(amount) FROM completed WHERE created_at >= month_start), 0)::numeric(12,2) AS month_revenue,
                COALESCE((SELECT SUM(amount) FROM completed WHERE created_at >= prev_month_start AND created_at < month_start), 0)::numeric(12,2) AS prev_month_revenue,
                (SELECT COUNT(*)::int FROM completed) AS total_orders,
                (SELECT COUNT(*)::int FROM completed WHERE created_at >= today_start) AS today_orders,
                (SELECT COUNT(*)::int FROM completed WHERE created_at >= yesterday_start AND created_at < today_start) AS yesterday_orders,
                (SELECT COUNT(*)::int FROM buyer_counts) AS paying_users,
                (SELECT COUNT(*)::int FROM buyer_counts WHERE orders >= 2) AS repeat_buyers
        `),

        // 2. Customer counts & growth across periods
        db.query(`
            WITH bounds AS (
                SELECT
                    (date_trunc('day', NOW() AT TIME ZONE '${TR_TZ}') AT TIME ZONE '${TR_TZ}') AS today_start,
                    ((date_trunc('day', NOW() AT TIME ZONE '${TR_TZ}') - INTERVAL '1 day') AT TIME ZONE '${TR_TZ}') AS yesterday_start,
                    (date_trunc('week', NOW() AT TIME ZONE '${TR_TZ}') AT TIME ZONE '${TR_TZ}') AS week_start,
                    ((date_trunc('week', NOW() AT TIME ZONE '${TR_TZ}') - INTERVAL '7 days') AT TIME ZONE '${TR_TZ}') AS prev_week_start,
                    (date_trunc('month', NOW() AT TIME ZONE '${TR_TZ}') AT TIME ZONE '${TR_TZ}') AS month_start,
                    ((date_trunc('month', NOW() AT TIME ZONE '${TR_TZ}') - INTERVAL '1 month') AT TIME ZONE '${TR_TZ}') AS prev_month_start
            )
            SELECT
                COUNT(*)::int AS total_users,
                COUNT(*) FILTER (WHERE u.created_at >= b.today_start)::int AS today_users,
                COUNT(*) FILTER (WHERE u.created_at >= b.yesterday_start AND u.created_at < b.today_start)::int AS yesterday_users,
                COUNT(*) FILTER (WHERE u.created_at >= b.week_start)::int AS week_users,
                COUNT(*) FILTER (WHERE u.created_at >= b.prev_week_start AND u.created_at < b.week_start)::int AS prev_week_users,
                COUNT(*) FILTER (WHERE u.created_at >= b.month_start)::int AS month_users,
                COUNT(*) FILTER (WHERE u.created_at >= b.prev_month_start AND u.created_at < b.month_start)::int AS prev_month_users,
                COUNT(*) FILTER (WHERE u.balance <= 0)::int AS zero_coin_users,
                COUNT(*) FILTER (WHERE u.is_premium = true OR (COALESCE(u.premium_expire_date, u.vip_expire_date) > NOW()))::int AS active_premium_users
            FROM users u CROSS JOIN bounds b
            WHERE u.role = 'user' AND COALESCE(u.account_status, 'active') != 'deleted'
        `),

        // 3. Package breakdown
        db.query(`
            SELECT
                COALESCE(NULLIF(TRIM(p.package_name_snapshot), ''), cp.name, 'Diğer Paket') AS name,
                COUNT(*)::int AS orders,
                COALESCE(SUM(p.amount), 0)::numeric(12,2) AS revenue,
                COALESCE(SUM(p.coin_amount), 0)::int AS coins
            FROM payments p
            LEFT JOIN coin_packages cp ON p.package_id = cp.id
            WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
            GROUP BY 1
            ORDER BY revenue DESC
            LIMIT 10
        `),

        // 4. Payment method breakdown
        db.query(`
            SELECT
                COALESCE(NULLIF(TRIM(payment_method), ''), 'belirsiz') AS method,
                COUNT(*)::int AS orders,
                COALESCE(SUM(amount), 0)::numeric(12,2) AS revenue
            FROM payments
            WHERE COALESCE(status, 'completed') IN ('completed', 'completed_vip')
            GROUP BY 1
            ORDER BY revenue DESC
        `),

        // 5. Top 6 cities
        db.query(`
            SELECT COALESCE(NULLIF(TRIM(city), ''), 'Belirtilmedi') AS city, COUNT(*)::int AS count
            FROM users
            WHERE role = 'user' AND COALESCE(account_status, 'active') != 'deleted'
            GROUP BY 1
            ORDER BY count DESC
            LIMIT 6
        `),

        // 6. Gender split
        db.query(`
            SELECT
                COUNT(*) FILTER (WHERE LOWER(COALESCE(gender, '')) IN ('erkek', 'male'))::int AS male,
                COUNT(*) FILTER (WHERE LOWER(COALESCE(gender, '')) IN ('kadin', 'kadın', 'female'))::int AS female,
                COUNT(*) FILTER (WHERE LOWER(COALESCE(gender, '')) NOT IN ('erkek', 'male', 'kadin', 'kadın', 'female'))::int AS other
            FROM users
            WHERE role = 'user' AND COALESCE(account_status, 'active') != 'deleted'
        `),

        // 7. Conversion funnel (All time & Last 7 days) - pre-aggregated CTEs (no per-row subqueries)
        db.query(`
            WITH msg_senders AS (
                SELECT DISTINCT sender_id FROM messages
            ),
            exhausted_users AS (
                SELECT DISTINCT user_id FROM activities WHERE action_type = 'free_messages_exhausted'
            ),
            pay_agg AS (
                SELECT user_id::text AS uid, COUNT(*)::int AS pay_count
                FROM payments
                WHERE COALESCE(status, 'completed') IN ('completed', 'completed_vip')
                GROUP BY user_id::text
            ),
            cust AS (
                SELECT u.onboarding_completed, u.balance, u.created_at,
                       (ms.sender_id IS NOT NULL) AS has_messaged,
                       (eu.user_id IS NOT NULL) AS has_exhausted_event,
                       COALESCE(pa.pay_count, 0) AS pay_count
                FROM users u
                LEFT JOIN msg_senders ms ON ms.sender_id = u.id
                LEFT JOIN exhausted_users eu ON eu.user_id = u.id
                LEFT JOIN pay_agg pa ON pa.uid = u.id::text
                WHERE u.role = 'user' AND COALESCE(u.account_status, 'active') != 'deleted'
            )
            SELECT
                COUNT(*)::int AS all_registered,
                COUNT(*) FILTER (WHERE onboarding_completed = true)::int AS all_onboarded,
                COUNT(*) FILTER (WHERE has_messaged)::int AS all_messaged,
                COUNT(*) FILTER (WHERE has_exhausted_event OR balance <= 0 OR pay_count > 0)::int AS all_exhausted,
                COUNT(*) FILTER (WHERE pay_count >= 1)::int AS all_paid,
                COUNT(*) FILTER (WHERE pay_count >= 2)::int AS all_repeat,
                COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')::int AS w7_registered,
                COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days' AND onboarding_completed = true)::int AS w7_onboarded,
                COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days' AND has_messaged)::int AS w7_messaged,
                COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days' AND (has_exhausted_event OR balance <= 0 OR pay_count > 0))::int AS w7_exhausted,
                COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days' AND pay_count >= 1)::int AS w7_paid,
                COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days' AND pay_count >= 2)::int AS w7_repeat
            FROM cust
        `),

        // 8. Ek Öneri 1: First-30-min ad quality conversion speed
        db.query(`
            WITH first_pay AS (
                SELECT u.id, u.created_at AS reg_at, MIN(p.created_at) AS first_pay_at
                FROM users u
                LEFT JOIN payments p
                    ON p.user_id::text = u.id::text
                   AND COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
                WHERE u.role = 'user'
                  AND COALESCE(u.account_status, 'active') != 'deleted'
                  AND u.created_at >= NOW() - INTERVAL '7 days'
                GROUP BY u.id, u.created_at
            )
            SELECT
                COUNT(*)::int AS total_7d,
                COUNT(*) FILTER (WHERE first_pay_at IS NOT NULL)::int AS paid_7d,
                COUNT(*) FILTER (WHERE first_pay_at IS NOT NULL AND first_pay_at <= reg_at + INTERVAL '30 minutes')::int AS paid_within_30m_7d,
                COUNT(*) FILTER (WHERE reg_at >= (date_trunc('day', NOW() AT TIME ZONE '${TR_TZ}') AT TIME ZONE '${TR_TZ}'))::int AS total_today,
                COUNT(*) FILTER (WHERE reg_at >= (date_trunc('day', NOW() AT TIME ZONE '${TR_TZ}') AT TIME ZONE '${TR_TZ}') AND first_pay_at IS NOT NULL AND first_pay_at <= reg_at + INTERVAL '30 minutes')::int AS paid_within_30m_today,
                COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (first_pay_at - reg_at)) / 60.0) FILTER (WHERE first_pay_at IS NOT NULL AND first_pay_at >= reg_at)), 0)::int AS avg_minutes_to_pay
            FROM first_pay
        `),

        // 9. Ek Öneri 3: 24-hour Peak Hours (Registrations, 7 days, TR time)
        db.query(`
            SELECT EXTRACT(HOUR FROM ((created_at AT TIME ZONE 'UTC') AT TIME ZONE '${TR_TZ}'))::int AS hour, COUNT(*)::int AS count
            FROM users
            WHERE role = 'user' AND created_at >= NOW() - INTERVAL '7 days'
            GROUP BY 1
            ORDER BY 1 ASC
        `),

        // 10. Ek Öneri 3: 24-hour Peak Hours (Payments, 7 days, TR time)
        db.query(`
            SELECT EXTRACT(HOUR FROM ((created_at AT TIME ZONE 'UTC') AT TIME ZONE '${TR_TZ}'))::int AS hour,
                   COUNT(*)::int AS count,
                   COALESCE(SUM(amount), 0)::numeric(12,2) AS revenue
            FROM payments
            WHERE COALESCE(status, 'completed') IN ('completed', 'completed_vip') AND created_at >= NOW() - INTERVAL '7 days'
            GROUP BY 1
            ORDER BY 1 ASC
        `),

        // 11. Live payments stream (last 15)
        db.query(`
            SELECT p.id, p.user_id, p.amount, p.coin_amount, p.payment_method, p.created_at,
                   COALESCE(NULLIF(TRIM(p.package_name_snapshot), ''), cp.name, 'Paket') AS package_name,
                   COALESCE(u.display_name, u.username, 'Kullanıcı') AS user_name,
                   u.email AS user_email, u.avatar_url AS user_avatar,
                   ${PAYMENT_ATTRIBUTION_SELECT}
            FROM payments p
            LEFT JOIN users u ON p.user_id::text = u.id::text
            LEFT JOIN coin_packages cp ON p.package_id = cp.id
            ${PAYMENT_ATTRIBUTION_LATERAL_SQL}
            WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
            ORDER BY p.created_at DESC
            LIMIT 15
        `),

        // 12. Live Activity & Funnel Radar (shared query helper)
        getLivePulseStats(req),

        // 13. Ek Öneri 2: Top loyal / repeat buyers
        db.query(`
            SELECT u.id, u.username, u.display_name, u.email, u.avatar_url, u.balance, u.vip_level,
                   u.is_premium, u.premium_expire_date, u.vip_expire_date,
                   COUNT(p.id)::int AS orders,
                   COALESCE(SUM(p.amount), 0)::numeric(12,2) AS total_tl,
                   COALESCE(SUM(p.coin_amount), 0)::int AS total_coins,
                   MAX(p.created_at) AS last_purchase_at
            FROM payments p
            JOIN users u ON p.user_id::text = u.id::text
            WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip') AND u.role = 'user'
            GROUP BY u.id
            ORDER BY total_tl DESC, orders DESC
            LIMIT 10
        `),

        // 14. Ek Öneri 2: Expiring Premium subscriptions (within 7 days)
        db.query(`
            SELECT id, username, display_name, email, avatar_url, balance, vip_level,
                   COALESCE(premium_expire_date, vip_expire_date) AS expires_at
            FROM users
            WHERE role = 'user'
              AND COALESCE(account_status, 'active') = 'active'
              AND COALESCE(premium_expire_date, vip_expire_date) BETWEEN NOW() AND NOW() + INTERVAL '7 days'
            ORDER BY expires_at ASC
            LIMIT 10
        `),

        // 16. New users periods summary + conversion % per period (filtered to prev_month_start..now + single pay JOIN)
        db.query(`
            WITH bounds AS (
                SELECT
                    (date_trunc('day', NOW() AT TIME ZONE '${TR_TZ}') AT TIME ZONE '${TR_TZ}') AS today_start,
                    ((date_trunc('day', NOW() AT TIME ZONE '${TR_TZ}') - INTERVAL '1 day') AT TIME ZONE '${TR_TZ}') AS yesterday_start,
                    ((date_trunc('day', NOW() AT TIME ZONE '${TR_TZ}') - INTERVAL '2 days') AT TIME ZONE '${TR_TZ}') AS day_before_start,
                    (date_trunc('week', NOW() AT TIME ZONE '${TR_TZ}') AT TIME ZONE '${TR_TZ}') AS week_start,
                    ((date_trunc('week', NOW() AT TIME ZONE '${TR_TZ}') - INTERVAL '7 days') AT TIME ZONE '${TR_TZ}') AS prev_week_start,
                    (date_trunc('month', NOW() AT TIME ZONE '${TR_TZ}') AT TIME ZONE '${TR_TZ}') AS month_start,
                    ((date_trunc('month', NOW() AT TIME ZONE '${TR_TZ}') - INTERVAL '1 month') AT TIME ZONE '${TR_TZ}') AS prev_month_start
            ),
            pay_totals AS (
                SELECT user_id::text AS uid, COALESCE(SUM(amount), 0)::numeric(12,2) AS paid_tl
                FROM payments
                WHERE COALESCE(status, 'completed') IN ('completed', 'completed_vip')
                GROUP BY user_id::text
            ),
            u_pay AS (
                SELECT u.id, u.created_at, COALESCE(pt.paid_tl, 0)::numeric(12,2) AS paid_tl
                FROM users u
                CROSS JOIN bounds b
                LEFT JOIN pay_totals pt ON pt.uid = u.id::text
                WHERE u.role = 'user'
                  AND COALESCE(u.account_status, 'active') != 'deleted'
                  AND u.created_at >= LEAST(b.prev_month_start, b.prev_week_start, b.day_before_start)
            )
            SELECT
                COUNT(*) FILTER (WHERE u.created_at >= b.today_start)::int AS today_count,
                COUNT(*) FILTER (WHERE u.created_at >= b.today_start AND u.paid_tl > 0)::int AS today_paying,
                COALESCE(SUM(u.paid_tl) FILTER (WHERE u.created_at >= b.today_start), 0)::numeric(12,2) AS today_rev,

                COUNT(*) FILTER (WHERE u.created_at >= b.yesterday_start AND u.created_at < b.today_start)::int AS yesterday_count,
                COUNT(*) FILTER (WHERE u.created_at >= b.yesterday_start AND u.created_at < b.today_start AND u.paid_tl > 0)::int AS yesterday_paying,
                COALESCE(SUM(u.paid_tl) FILTER (WHERE u.created_at >= b.yesterday_start AND u.created_at < b.today_start), 0)::numeric(12,2) AS yesterday_rev,
                COUNT(*) FILTER (WHERE u.created_at >= b.day_before_start AND u.created_at < b.yesterday_start)::int AS day_before_count,

                COUNT(*) FILTER (WHERE u.created_at >= b.week_start)::int AS week_count,
                COUNT(*) FILTER (WHERE u.created_at >= b.week_start AND u.paid_tl > 0)::int AS week_paying,
                COALESCE(SUM(u.paid_tl) FILTER (WHERE u.created_at >= b.week_start), 0)::numeric(12,2) AS week_rev,
                COUNT(*) FILTER (WHERE u.created_at >= b.prev_week_start AND u.created_at < b.week_start)::int AS prev_week_count,

                COUNT(*) FILTER (WHERE u.created_at >= b.month_start)::int AS month_count,
                COUNT(*) FILTER (WHERE u.created_at >= b.month_start AND u.paid_tl > 0)::int AS month_paying,
                COALESCE(SUM(u.paid_tl) FILTER (WHERE u.created_at >= b.month_start), 0)::numeric(12,2) AS month_rev,
                COUNT(*) FILTER (WHERE u.created_at >= b.prev_month_start AND u.created_at < b.month_start)::int AS prev_month_count
            FROM u_pay u CROSS JOIN bounds b
        `),

        fetchNewUsersPeriodList(`created_at >= (date_trunc('day', NOW() AT TIME ZONE '${TR_TZ}') AT TIME ZONE '${TR_TZ}')`, activeIds),
        fetchNewUsersPeriodList(`created_at >= ((date_trunc('day', NOW() AT TIME ZONE '${TR_TZ}') - INTERVAL '1 day') AT TIME ZONE '${TR_TZ}') AND created_at < (date_trunc('day', NOW() AT TIME ZONE '${TR_TZ}') AT TIME ZONE '${TR_TZ}')`, activeIds),
        fetchNewUsersPeriodList(`created_at >= (date_trunc('week', NOW() AT TIME ZONE '${TR_TZ}') AT TIME ZONE '${TR_TZ}')`, activeIds),
        fetchNewUsersPeriodList(`created_at >= (date_trunc('month', NOW() AT TIME ZONE '${TR_TZ}') AT TIME ZONE '${TR_TZ}')`, activeIds),

        // 17. Daily cohort & revenue report (last 14 days, TR time)
        db.query(`
            WITH days AS (
                SELECT generate_series(
                    (date_trunc('day', NOW() AT TIME ZONE '${TR_TZ}')::date - INTERVAL '13 days')::date,
                    (date_trunc('day', NOW() AT TIME ZONE '${TR_TZ}')::date),
                    INTERVAL '1 day'
                )::date AS day
            ),
            pay_totals_14d AS (
                SELECT user_id::text AS uid, COALESCE(SUM(amount), 0)::numeric(12,2) AS paid_total
                FROM payments
                WHERE COALESCE(status, 'completed') IN ('completed', 'completed_vip')
                GROUP BY user_id::text
            ),
            u_cohort AS (
                SELECT
                    ((u.created_at AT TIME ZONE 'UTC') AT TIME ZONE '${TR_TZ}')::date AS reg_day,
                    COUNT(*)::int AS registered_count,
                    COUNT(*) FILTER (WHERE COALESCE(pt.paid_total, 0) > 0)::int AS cohort_paying_count,
                    COALESCE(pt.paid_total, 0) AS user_paid_total
                FROM users u
                LEFT JOIN pay_totals_14d pt ON pt.uid = u.id::text
                WHERE u.role = 'user'
                  AND COALESCE(u.account_status, 'active') != 'deleted'
                  AND u.created_at >= ((date_trunc('day', NOW() AT TIME ZONE '${TR_TZ}') - INTERVAL '13 days') AT TIME ZONE '${TR_TZ}')
                GROUP BY 1, u.id, pt.paid_total
            ),
            u_day_agg AS (
                SELECT reg_day AS day,
                       COUNT(*)::int AS registered_count,
                       SUM(cohort_paying_count)::int AS cohort_paying_count,
                       COALESCE(SUM(user_paid_total), 0)::numeric(12,2) AS cohort_revenue
                FROM u_cohort
                GROUP BY reg_day
            ),
            p_day_agg AS (
                SELECT ((p.created_at AT TIME ZONE 'UTC') AT TIME ZONE '${TR_TZ}')::date AS day,
                       COUNT(DISTINCT p.user_id)::int AS day_buyers_count,
                       COUNT(*)::int AS day_orders_count,
                       COALESCE(SUM(p.amount), 0)::numeric(12,2) AS day_revenue
                FROM payments p
                WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
                  AND p.created_at >= ((date_trunc('day', NOW() AT TIME ZONE '${TR_TZ}') - INTERVAL '13 days') AT TIME ZONE '${TR_TZ}')
                GROUP BY 1
            )
            SELECT
                TO_CHAR(d.day, 'YYYY-MM-DD') AS date,
                COALESCE(ua.registered_count, 0)::int AS registered,
                COALESCE(ua.cohort_paying_count, 0)::int AS cohort_paying,
                COALESCE(ua.cohort_revenue, 0)::numeric(12,2) AS cohort_revenue,
                COALESCE(pa.day_buyers_count, 0)::int AS total_buyers,
                COALESCE(pa.day_orders_count, 0)::int AS total_orders,
                COALESCE(pa.day_revenue, 0)::numeric(12,2) AS total_revenue
            FROM days d
            LEFT JOIN u_day_agg ua ON ua.day = d.day
            LEFT JOIN p_day_agg pa ON pa.day = d.day
            ORDER BY d.day DESC
        `),

        // 18. Detailed today activity, DAU, messages, gender & cohort breakdown
        db.query(`
            WITH bounds AS (
                SELECT (date_trunc('day', NOW() AT TIME ZONE '${TR_TZ}') AT TIME ZONE '${TR_TZ}') AS today_start
            ),
            user_pay_totals AS (
                SELECT user_id::text AS uid, COUNT(*)::int AS total_orders
                FROM payments
                WHERE COALESCE(status, 'completed') IN ('completed', 'completed_vip')
                GROUP BY user_id::text
            )
            SELECT
                (SELECT COUNT(DISTINCT p.user_id)::int FROM payments p CROSS JOIN bounds b WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip') AND p.created_at >= b.today_start) AS today_buyers,
                (SELECT COUNT(*)::int FROM payments p CROSS JOIN bounds b JOIN user_pay_totals upt ON upt.uid = p.user_id::text WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip') AND p.created_at >= b.today_start AND upt.total_orders >= 2) AS today_repeat_orders,
                (SELECT COUNT(*)::int FROM users u CROSS JOIN bounds b WHERE u.role = 'user' AND COALESCE(u.account_status, 'active') != 'deleted' AND COALESCE(u.last_login_at, u.created_at) >= b.today_start) AS today_dau,
                (SELECT COUNT(*)::int FROM users u CROSS JOIN bounds b WHERE u.role = 'user' AND COALESCE(u.account_status, 'active') != 'deleted' AND u.created_at >= b.today_start AND u.onboarding_completed = true) AS today_onboarded,
                (SELECT COUNT(*)::int FROM users u CROSS JOIN bounds b WHERE u.role = 'user' AND COALESCE(u.account_status, 'active') != 'deleted' AND u.created_at >= b.today_start AND LOWER(COALESCE(u.gender, '')) IN ('erkek', 'male')) AS today_male,
                (SELECT COUNT(*)::int FROM users u CROSS JOIN bounds b WHERE u.role = 'user' AND COALESCE(u.account_status, 'active') != 'deleted' AND u.created_at >= b.today_start AND LOWER(COALESCE(u.gender, '')) IN ('kadin', 'kadın', 'female')) AS today_female,
                (SELECT COUNT(DISTINCT m.sender_id)::int FROM messages m JOIN users u ON m.sender_id = u.id CROSS JOIN bounds b WHERE u.role = 'user' AND m.created_at >= b.today_start) AS today_messaged_users,
                (SELECT COUNT(*)::int FROM messages m JOIN users u ON m.sender_id = u.id CROSS JOIN bounds b WHERE u.role = 'user' AND m.created_at >= b.today_start) AS today_messages_count
        `),

        // 19. Top packages sold today
        db.query(`
            WITH bounds AS (
                SELECT (date_trunc('day', NOW() AT TIME ZONE '${TR_TZ}') AT TIME ZONE '${TR_TZ}') AS today_start
            )
            SELECT
                COALESCE(NULLIF(TRIM(p.package_name_snapshot), ''), cp.name, 'Diğer Paket') AS name,
                COUNT(*)::int AS orders,
                COALESCE(SUM(p.amount), 0)::numeric(12,2) AS revenue
            FROM payments p
            LEFT JOIN coin_packages cp ON p.package_id = cp.id
            CROSS JOIN bounds b
            WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
              AND p.created_at >= b.today_start
            GROUP BY 1
            ORDER BY orders DESC, revenue DESC
            LIMIT 5
        `),

        // 19b. Detailed yesterday activity, DAU, messages, gender & cohort breakdown
        db.query(`
            WITH bounds AS (
                SELECT
                    (date_trunc('day', NOW() AT TIME ZONE '${TR_TZ}') AT TIME ZONE '${TR_TZ}') AS today_start,
                    ((date_trunc('day', NOW() AT TIME ZONE '${TR_TZ}') - INTERVAL '1 day') AT TIME ZONE '${TR_TZ}') AS yesterday_start
            ),
            user_pay_totals AS (
                SELECT user_id::text AS uid, COUNT(*)::int AS total_orders
                FROM payments
                WHERE COALESCE(status, 'completed') IN ('completed', 'completed_vip')
                GROUP BY user_id::text
            )
            SELECT
                (SELECT COUNT(DISTINCT p.user_id)::int FROM payments p CROSS JOIN bounds b WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip') AND p.created_at >= b.yesterday_start AND p.created_at < b.today_start) AS day_buyers,
                (SELECT COUNT(*)::int FROM payments p CROSS JOIN bounds b JOIN user_pay_totals upt ON upt.uid = p.user_id::text WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip') AND p.created_at >= b.yesterday_start AND p.created_at < b.today_start AND upt.total_orders >= 2) AS day_repeat_orders,
                (SELECT COUNT(*)::int FROM users u CROSS JOIN bounds b WHERE u.role = 'user' AND COALESCE(u.account_status, 'active') != 'deleted' AND COALESCE(u.last_login_at, u.created_at) >= b.yesterday_start AND COALESCE(u.last_login_at, u.created_at) < b.today_start) AS day_dau,
                (SELECT COUNT(*)::int FROM users u CROSS JOIN bounds b WHERE u.role = 'user' AND COALESCE(u.account_status, 'active') != 'deleted' AND u.created_at >= b.yesterday_start AND u.created_at < b.today_start AND u.onboarding_completed = true) AS day_onboarded,
                (SELECT COUNT(*)::int FROM users u CROSS JOIN bounds b WHERE u.role = 'user' AND COALESCE(u.account_status, 'active') != 'deleted' AND u.created_at >= b.yesterday_start AND u.created_at < b.today_start AND LOWER(COALESCE(u.gender, '')) IN ('erkek', 'male')) AS day_male,
                (SELECT COUNT(*)::int FROM users u CROSS JOIN bounds b WHERE u.role = 'user' AND COALESCE(u.account_status, 'active') != 'deleted' AND u.created_at >= b.yesterday_start AND u.created_at < b.today_start AND LOWER(COALESCE(u.gender, '')) IN ('kadin', 'kadın', 'female')) AS day_female,
                (SELECT COUNT(DISTINCT m.sender_id)::int FROM messages m JOIN users u ON m.sender_id = u.id CROSS JOIN bounds b WHERE u.role = 'user' AND m.created_at >= b.yesterday_start AND m.created_at < b.today_start) AS day_messaged_users,
                (SELECT COUNT(*)::int FROM messages m JOIN users u ON m.sender_id = u.id CROSS JOIN bounds b WHERE u.role = 'user' AND m.created_at >= b.yesterday_start AND m.created_at < b.today_start) AS day_messages_count
        `),

        // 19c. Top packages sold yesterday
        db.query(`
            WITH bounds AS (
                SELECT
                    (date_trunc('day', NOW() AT TIME ZONE '${TR_TZ}') AT TIME ZONE '${TR_TZ}') AS today_start,
                    ((date_trunc('day', NOW() AT TIME ZONE '${TR_TZ}') - INTERVAL '1 day') AT TIME ZONE '${TR_TZ}') AS yesterday_start
            )
            SELECT
                COALESCE(NULLIF(TRIM(p.package_name_snapshot), ''), cp.name, 'Diğer Paket') AS name,
                COUNT(*)::int AS orders,
                COALESCE(SUM(p.amount), 0)::numeric(12,2) AS revenue
            FROM payments p
            LEFT JOIN coin_packages cp ON p.package_id = cp.id
            CROSS JOIN bounds b
            WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
              AND p.created_at >= b.yesterday_start AND p.created_at < b.today_start
            GROUP BY 1
            ORDER BY orders DESC, revenue DESC
            LIMIT 5
        `),

        // 20. Optional today & yesterday ad_spends, user_sessions DAU, and locked_photo_deliveries
        (async () => {
            const regRes = await db.query(`
                SELECT
                    to_regclass('public.ad_spends') IS NOT NULL AS has_ad_spends,
                    to_regclass('public.user_sessions') IS NOT NULL AS has_sessions,
                    to_regclass('public.locked_photo_deliveries') IS NOT NULL AS has_locked,
                    ((NOW() AT TIME ZONE '${TR_TZ}')::date) AS today_tr_date,
                    (((NOW() AT TIME ZONE '${TR_TZ}')::date) - 1) AS yesterday_tr_date
            `);
            const flags = regRes.rows[0] || {};
            const [adRes, sessRes, lockedRes] = await Promise.all([
                flags.has_ad_spends
                    ? db.query(
                        `SELECT
                            COALESCE(SUM(amount) FILTER (WHERE spend_date = $1), 0)::numeric(12,2) AS today_spend,
                            COALESCE(SUM(amount) FILTER (WHERE spend_date = $2), 0)::numeric(12,2) AS yesterday_spend
                         FROM ad_spends WHERE spend_date IN ($1, $2)`,
                        [flags.today_tr_date, flags.yesterday_tr_date]
                    )
                    : Promise.resolve({ rows: [{ today_spend: 0, yesterday_spend: 0 }] }),
                flags.has_sessions
                    ? db.query(
                        `SELECT
                            COUNT(DISTINCT user_id) FILTER (WHERE session_date = $1)::int AS today_dau,
                            COUNT(DISTINCT user_id) FILTER (WHERE session_date = $2)::int AS yesterday_dau
                         FROM user_sessions WHERE session_date IN ($1, $2)`,
                        [flags.today_tr_date, flags.yesterday_tr_date]
                    )
                    : Promise.resolve({ rows: [{ today_dau: 0, yesterday_dau: 0 }] }),
                flags.has_locked
                    ? db.query(`
                        SELECT
                            COUNT(*) FILTER (WHERE (created_at AT TIME ZONE '${TR_TZ}')::date = $1 AND trigger_type != 'manual_test')::int AS today_sent,
                            COUNT(*) FILTER (WHERE (created_at AT TIME ZONE '${TR_TZ}')::date = $1 AND is_unlocked = true AND trigger_type != 'manual_test')::int AS today_unlocked,
                            COUNT(*) FILTER (WHERE (created_at AT TIME ZONE '${TR_TZ}')::date = $1 AND converted_to_purchase = true AND trigger_type != 'manual_test')::int AS today_conversions,
                            COALESCE(SUM(converted_amount) FILTER (WHERE (created_at AT TIME ZONE '${TR_TZ}')::date = $1 AND converted_to_purchase = true AND trigger_type != 'manual_test'), 0)::numeric(12,2) AS today_revenue,
                            COUNT(*) FILTER (WHERE (created_at AT TIME ZONE '${TR_TZ}')::date = $2 AND trigger_type != 'manual_test')::int AS yesterday_sent,
                            COUNT(*) FILTER (WHERE (created_at AT TIME ZONE '${TR_TZ}')::date = $2 AND is_unlocked = true AND trigger_type != 'manual_test')::int AS yesterday_unlocked,
                            COUNT(*) FILTER (WHERE (created_at AT TIME ZONE '${TR_TZ}')::date = $2 AND converted_to_purchase = true AND trigger_type != 'manual_test')::int AS yesterday_conversions,
                            COALESCE(SUM(converted_amount) FILTER (WHERE (created_at AT TIME ZONE '${TR_TZ}')::date = $2 AND converted_to_purchase = true AND trigger_type != 'manual_test'), 0)::numeric(12,2) AS yesterday_revenue
                        FROM locked_photo_deliveries
                        WHERE (created_at AT TIME ZONE '${TR_TZ}')::date IN ($1, $2)
                    `, [flags.today_tr_date, flags.yesterday_tr_date])
                    : Promise.resolve({ rows: [{}] }),
            ]);
            const lr = lockedRes.rows[0] || {};
            return {
                todayAdSpend: Number(parseFloat(adRes.rows[0]?.today_spend || 0).toFixed(2)),
                yesterdayAdSpend: Number(parseFloat(adRes.rows[0]?.yesterday_spend || 0).toFixed(2)),
                sessionsDau: parseInt(sessRes.rows[0]?.today_dau || 0, 10),
                yesterdaySessionsDau: parseInt(sessRes.rows[0]?.yesterday_dau || 0, 10),
                lockedToday: {
                    sent: lr.today_sent || 0,
                    unlocked: lr.today_unlocked || 0,
                    conversions: lr.today_conversions || 0,
                    revenue: lr.today_revenue || 0,
                },
                lockedYesterday: {
                    sent: lr.yesterday_sent || 0,
                    unlocked: lr.yesterday_unlocked || 0,
                    conversions: lr.yesterday_conversions || 0,
                    revenue: lr.yesterday_revenue || 0,
                },
            };
        })()
    ]);

    const rev = revSummaryRes.rows[0];
    const usr = userSummaryRes.rows[0];
    const f = funnelRes.rows[0];
    const sp = speedRes.rows[0];
    const np = newUsersPeriodsRes.rows[0];
    const ta = todayActivityRes.rows[0] || {};
    const ya = yesterdayActivityRes.rows[0] || {};
    const optToday = optionalTodayRes || {};

    const buildDaySummary = ({ buyers, repeatOrders, dau, onboarded, male, female, messagedUsers, messagesCount, regCount, netRev, ordersCount, adSpend, packagesRows, lockedRow }) => ({
        buyers,
        repeatOrders,
        dau,
        onboarded,
        male,
        female,
        messagedUsers,
        messagesCount,
        arpuReg: regCount > 0 ? Number((netRev / regCount).toFixed(2)) : 0,
        arpuDau: dau > 0 ? Number((netRev / dau).toFixed(2)) : 0,
        arppu: buyers > 0 ? Number((netRev / buyers).toFixed(2)) : 0,
        aov: ordersCount > 0 ? Number((netRev / ordersCount).toFixed(2)) : 0,
        adSpend,
        roas: adSpend > 0 ? Number((netRev / adSpend).toFixed(2)) : null,
        byPackage: (packagesRows || []).map((r) => ({
            name: r.name,
            orders: r.orders,
            revenue: toNet(r.revenue),
            grossRevenue: toGross(r.revenue),
        })),
        lockedPhotos: {
            sent: parseInt(lockedRow?.sent || 0, 10),
            unlocked: parseInt(lockedRow?.unlocked || 0, 10),
            conversions: parseInt(lockedRow?.conversions || 0, 10),
            revenue: Number(parseFloat(lockedRow?.revenue || 0).toFixed(2)),
        },
    });

    const todaySummaryObj = buildDaySummary({
        buyers: parseInt(ta.today_buyers || 0, 10),
        repeatOrders: parseInt(ta.today_repeat_orders || 0, 10),
        dau: Math.max(parseInt(ta.today_dau || 0, 10), parseInt(optToday.sessionsDau || 0, 10), activeIds.length),
        onboarded: parseInt(ta.today_onboarded || 0, 10),
        male: parseInt(ta.today_male || 0, 10),
        female: parseInt(ta.today_female || 0, 10),
        messagedUsers: parseInt(ta.today_messaged_users || 0, 10),
        messagesCount: parseInt(ta.today_messages_count || 0, 10),
        regCount: parseInt(usr.today_users || 0, 10),
        netRev: toNet(rev.today_revenue),
        ordersCount: parseInt(rev.today_orders || 0, 10),
        adSpend: Number(optToday.todayAdSpend || 0),
        packagesRows: todayPackagesRes.rows,
        lockedRow: optToday.lockedToday,
    });

    const yesterdaySummaryObj = buildDaySummary({
        buyers: parseInt(ya.day_buyers || 0, 10),
        repeatOrders: parseInt(ya.day_repeat_orders || 0, 10),
        dau: Math.max(parseInt(ya.day_dau || 0, 10), parseInt(optToday.yesterdaySessionsDau || 0, 10)),
        onboarded: parseInt(ya.day_onboarded || 0, 10),
        male: parseInt(ya.day_male || 0, 10),
        female: parseInt(ya.day_female || 0, 10),
        messagedUsers: parseInt(ya.day_messaged_users || 0, 10),
        messagesCount: parseInt(ya.day_messages_count || 0, 10),
        regCount: parseInt(usr.yesterday_users || 0, 10),
        netRev: toNet(rev.yesterday_revenue),
        ordersCount: parseInt(rev.yesterday_orders || 0, 10),
        adSpend: Number(optToday.yesterdayAdSpend || 0),
        packagesRows: yesterdayPackagesRes.rows,
        lockedRow: optToday.lockedYesterday,
    });

    const totalRevNum = parseFloat(rev.total_revenue || 0);
    const netTotalRevNum = toNet(totalRevNum);
    const totalUsersNum = parseInt(usr.total_users || 0, 10);
    const payingUsersNum = parseInt(rev.paying_users || 0, 10);

    // Build 24-hour series (00..23)
    const regHourMap = new Map(peakHoursRegRes.rows.map((r) => [r.hour, r.count]));
    const payHourMap = new Map(peakHoursPayRes.rows.map((r) => [r.hour, { count: r.count, revenue: toNet(r.revenue || 0) }]));
    const peakHours = Array.from({ length: 24 }, (_, h) => ({
        hour: h,
        label: `${String(h).padStart(2, '0')}:00`,
        registrations: regHourMap.get(h) || 0,
        orders: payHourMap.get(h)?.count || 0,
        revenue: payHourMap.get(h)?.revenue || 0
    }));

    const sanitizeAvatars = (rows) => rows.map((row) => {
        const cleaned = sanitizeUser({ avatar_url: row.avatar_url || row.user_avatar }, req);
        const av = cleaned ? cleaned.avatar_url : (row.avatar_url || row.user_avatar);
        return row.user_avatar !== undefined
            ? { ...row, user_avatar: av }
            : { ...row, avatar_url: av };
    });

    const formatPeriodSummary = (count, prevCount, paying, revAmt) => ({
        count: parseInt(count || 0, 10),
        prevCount: parseInt(prevCount || 0, 10),
        deltaPct: calcDeltaPct(count, prevCount),
        payingCount: parseInt(paying || 0, 10),
        payingRatePct: count > 0 ? Number(((paying / count) * 100).toFixed(1)) : 0,
        revenue: toNet(revAmt || 0),
        grossRevenue: toGross(revAmt || 0)
    });

    return {
        revenue: netTotalRevNum.toFixed(2),
        grossRevenue: totalRevNum.toFixed(2),
        activeUsers: totalUsersNum,
        revenueBreakdown: {
            total: netTotalRevNum,
            grossTotal: toGross(totalRevNum),
            today: toNet(rev.today_revenue),
            grossToday: toGross(rev.today_revenue),
            yesterday: toNet(rev.yesterday_revenue),
            grossYesterday: toGross(rev.yesterday_revenue),
            todayDeltaPct: calcDeltaPct(rev.today_revenue, rev.yesterday_revenue),
            week: toNet(rev.week_revenue),
            grossWeek: toGross(rev.week_revenue),
            prevWeek: toNet(rev.prev_week_revenue),
            grossPrevWeek: toGross(rev.prev_week_revenue),
            weekDeltaPct: calcDeltaPct(rev.week_revenue, rev.prev_week_revenue),
            month: toNet(rev.month_revenue),
            grossMonth: toGross(rev.month_revenue),
            prevMonth: toNet(rev.prev_month_revenue),
            grossPrevMonth: toGross(rev.prev_month_revenue),
            monthDeltaPct: calcDeltaPct(rev.month_revenue, rev.prev_month_revenue),
            totalOrders: parseInt(rev.total_orders || 0, 10),
            todayOrders: parseInt(rev.today_orders || 0, 10),
            yesterdayOrders: parseInt(rev.yesterday_orders || 0, 10),
            byPackage: revByPkgRes.rows.map((r) => ({
                name: r.name,
                orders: r.orders,
                revenue: toNet(r.revenue),
                grossRevenue: toGross(r.revenue),
                coins: r.coins,
                sharePct: totalRevNum > 0 ? Number(((parseFloat(r.revenue || 0) / totalRevNum) * 100).toFixed(1)) : 0
            })),
            byMethod: revByMethodRes.rows.map((r) => ({
                method: r.method,
                orders: r.orders,
                revenue: toNet(r.revenue),
                grossRevenue: toGross(r.revenue)
            }))
        },
        userGrowth: {
            total: totalUsersNum,
            today: parseInt(usr.today_users || 0, 10),
            yesterday: parseInt(usr.yesterday_users || 0, 10),
            todayDeltaPct: calcDeltaPct(usr.today_users, usr.yesterday_users),
            week: parseInt(usr.week_users || 0, 10),
            prevWeek: parseInt(usr.prev_week_users || 0, 10),
            weekDeltaPct: calcDeltaPct(usr.week_users, usr.prev_week_users),
            month: parseInt(usr.month_users || 0, 10),
            prevMonth: parseInt(usr.prev_month_users || 0, 10),
            monthDeltaPct: calcDeltaPct(usr.month_users, usr.prev_month_users),
            zeroCoinUsers: parseInt(usr.zero_coin_users || 0, 10),
            activePremiumUsers: parseInt(usr.active_premium_users || 0, 10),
            topCities: topCitiesRes.rows,
            gender: genderRes.rows[0]
        },
        monetization: {
            payingUsers: payingUsersNum,
            repeatBuyers: parseInt(rev.repeat_buyers || 0, 10),
            conversionRatePct: totalUsersNum > 0 ? Number(((payingUsersNum / totalUsersNum) * 100).toFixed(1)) : 0,
            repeatRatePct: payingUsersNum > 0 ? Number(((parseInt(rev.repeat_buyers || 0, 10) / payingUsersNum) * 100).toFixed(1)) : 0,
            arpu: totalUsersNum > 0 ? Number((netTotalRevNum / totalUsersNum).toFixed(2)) : 0,
            arppu: payingUsersNum > 0 ? Number((netTotalRevNum / payingUsersNum).toFixed(2)) : 0,
            avgOrderValue: rev.total_orders > 0 ? Number((netTotalRevNum / rev.total_orders).toFixed(2)) : 0
        },
        livePulse: livePulseData,
        funnel: {
            all: f ? {
                registered: f.all_registered,
                onboarded: f.all_onboarded,
                messaged: f.all_messaged,
                exhausted: f.all_exhausted,
                paid: f.all_paid,
                repeat: f.all_repeat
            } : {},
            week7d: f ? {
                registered: f.w7_registered,
                onboarded: f.w7_onboarded,
                messaged: f.w7_messaged,
                exhausted: f.w7_exhausted,
                paid: f.w7_paid,
                repeat: f.w7_repeat
            } : {}
        },
        adQuality: {
            total7d: sp.total_7d || 0,
            paid7d: sp.paid_7d || 0,
            paidWithin30m7d: sp.paid_within_30m_7d || 0,
            within30mPct7d: sp.total_7d > 0 ? Number(((sp.paid_within_30m_7d / sp.total_7d) * 100).toFixed(1)) : 0,
            totalToday: sp.total_today || 0,
            paidWithin30mToday: sp.paid_within_30m_today || 0,
            within30mPctToday: sp.total_today > 0 ? Number(((sp.paid_within_30m_today / sp.total_today) * 100).toFixed(1)) : 0,
            avgMinutesToPay: sp.avg_minutes_to_pay || 0
        },
        loyalBuyers: sanitizeAvatars(loyalBuyersRes.rows).map((r) => ({
            ...r,
            total_tl: toNet(r.total_tl || 0),
            gross_total_tl: toGross(r.total_tl || 0),
            is_active_premium: isUserPremiumActive({ role: 'user', ...r })
        })),
        expiringPremiums: sanitizeAvatars(expiringPremiumRes.rows),
        peakHours,
        recentPayments: sanitizeAvatars(recentPaymentsRes.rows).map((p) => ({
            ...p,
            amount: toGross(p.amount || 0),
            netAmount: toNet(p.amount || 0)
        })),
        dailyReport: formatDailyReportRows(dailyReportRes.rows),
        newUsers: {
            counts: {
                today: parseInt(np.today_count || 0, 10),
                yesterday: parseInt(np.yesterday_count || 0, 10),
                week: parseInt(np.week_count || 0, 10),
                month: parseInt(np.month_count || 0, 10)
            },
            periods: {
                today: formatPeriodSummary(np.today_count, np.yesterday_count, np.today_paying, np.today_rev),
                yesterday: formatPeriodSummary(np.yesterday_count, np.day_before_count, np.yesterday_paying, np.yesterday_rev),
                week: formatPeriodSummary(np.week_count, np.prev_week_count, np.week_paying, np.week_rev),
                month: formatPeriodSummary(np.month_count, np.prev_month_count, np.month_paying, np.month_rev)
            },
            lists: {
                today: sanitizeAvatars(newUsersTodayListRes.rows),
                yesterday: sanitizeAvatars(newUsersYesterdayListRes.rows),
                week: sanitizeAvatars(newUsersWeekListRes.rows),
                month: sanitizeAvatars(newUsersMonthListRes.rows)
            }
        },
        todaySummary: todaySummaryObj,
        yesterdaySummary: yesterdaySummaryObj
    };
}

function fetchNewUsersPeriodList(whereTimeClause, activeIds) {
    return db.query(`
        WITH target_users AS (
            SELECT u.id, u.username, u.display_name, u.email, u.gender, u.city, u.age,
                   u.balance, u.vip_level, u.is_premium, u.premium_expire_date, u.vip_expire_date,
                   u.created_at, u.avatar_url
            FROM users u
            WHERE u.role = 'user'
              AND COALESCE(u.account_status, 'active') != 'deleted'
              AND (${whereTimeClause})
            ORDER BY u.created_at DESC
            LIMIT 20
        ),
        pay_agg AS (
            SELECT p.user_id::text AS uid,
                   COUNT(*)::int AS payment_count,
                   COALESCE(SUM(p.amount), 0)::numeric(12,2) AS paid_total
            FROM payments p
            JOIN target_users tu ON tu.id::text = p.user_id::text
            WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
            GROUP BY p.user_id::text
        )
        SELECT tu.*,
               (tu.id::text = ANY($1::text[])) AS is_online,
               COALESCE(pa.payment_count, 0)::int AS payment_count,
               COALESCE(pa.paid_total, 0)::numeric(12,2) AS paid_total
        FROM target_users tu
        LEFT JOIN pay_agg pa ON pa.uid = tu.id::text
        ORDER BY tu.created_at DESC
    `, [activeIds]);
}

/**
 * Date-range drill-down endpoint powering KPI drawers and New Users custom date picker.
 */
async function getDashboardRangeStats(req) {
    const { start, end } = parseDateRange(req.query.start, req.query.end);
    const activeIds = getActiveCustomerIds();

    const rangeSql = `
        WITH rng AS (
            SELECT
                (($1::date)::timestamp AT TIME ZONE '${TR_TZ}') AS s_at,
                ((($2::date + 1)::timestamp) AT TIME ZONE '${TR_TZ}') AS e_at
        ),
        prev_rng AS (
            SELECT
                (s_at - (e_at - s_at)) AS p_start,
                s_at AS p_end
            FROM rng
        )
    `;

    const [revRes, revDailyRes, revPkgRes, payListRes, usersSummaryRes, usersDailyRes, usersListRes] = await Promise.all([
        db.query(`
            ${rangeSql}
            SELECT
                COALESCE(SUM(p.amount) FILTER (WHERE p.created_at >= rng.s_at AND p.created_at < rng.e_at), 0)::numeric(12,2) AS total_revenue,
                COUNT(*) FILTER (WHERE p.created_at >= rng.s_at AND p.created_at < rng.e_at)::int AS total_orders,
                COUNT(DISTINCT p.user_id) FILTER (WHERE p.created_at >= rng.s_at AND p.created_at < rng.e_at)::int AS paying_users,
                COALESCE(SUM(p.amount) FILTER (WHERE p.created_at >= prev_rng.p_start AND p.created_at < prev_rng.p_end), 0)::numeric(12,2) AS prev_revenue,
                COUNT(*) FILTER (WHERE p.created_at >= prev_rng.p_start AND p.created_at < prev_rng.p_end)::int AS prev_orders
            FROM payments p CROSS JOIN rng CROSS JOIN prev_rng
            WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
              AND p.created_at >= prev_rng.p_start AND p.created_at < rng.e_at
        `, [start, end]),

        db.query(`
            SELECT TO_CHAR(((p.created_at AT TIME ZONE 'UTC') AT TIME ZONE '${TR_TZ}'), 'DD.MM') AS label,
                   ((p.created_at AT TIME ZONE 'UTC') AT TIME ZONE '${TR_TZ}')::date AS day,
                   COALESCE(SUM(p.amount), 0)::numeric(12,2) AS revenue,
                   COUNT(*)::int AS orders
            FROM payments p
            WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
              AND p.created_at >= (($1::date)::timestamp AT TIME ZONE '${TR_TZ}')
              AND p.created_at < ((($2::date + 1)::timestamp) AT TIME ZONE '${TR_TZ}')
            GROUP BY 1, 2
            ORDER BY 2 ASC
        `, [start, end]),

        db.query(`
            SELECT COALESCE(NULLIF(TRIM(p.package_name_snapshot), ''), cp.name, 'Diğer') AS name,
                   COUNT(*)::int AS orders,
                   COALESCE(SUM(p.amount), 0)::numeric(12,2) AS revenue
            FROM payments p
            LEFT JOIN coin_packages cp ON p.package_id = cp.id
            WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
              AND p.created_at >= (($1::date)::timestamp AT TIME ZONE '${TR_TZ}')
              AND p.created_at < ((($2::date + 1)::timestamp) AT TIME ZONE '${TR_TZ}')
            GROUP BY 1
            ORDER BY revenue DESC
        `, [start, end]),

        db.query(`
            SELECT p.id, p.user_id, p.amount, p.coin_amount, p.payment_method, p.created_at,
                   COALESCE(NULLIF(TRIM(p.package_name_snapshot), ''), cp.name, 'Paket') AS package_name,
                   COALESCE(u.display_name, u.username, 'Kullanıcı') AS user_name,
                   u.email AS user_email
            FROM payments p
            LEFT JOIN users u ON p.user_id::text = u.id::text
            LEFT JOIN coin_packages cp ON p.package_id = cp.id
            WHERE COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')
              AND p.created_at >= (($1::date)::timestamp AT TIME ZONE '${TR_TZ}')
              AND p.created_at < ((($2::date + 1)::timestamp) AT TIME ZONE '${TR_TZ}')
            ORDER BY p.created_at DESC
            LIMIT 40
        `, [start, end]),

        db.query(`
            ${rangeSql},
            u_pay AS (
                SELECT u.id, u.created_at,
                       COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.user_id::text = u.id::text AND COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')), 0)::numeric(12,2) AS paid_tl
                FROM users u
                WHERE u.role = 'user' AND COALESCE(u.account_status, 'active') != 'deleted'
            )
            SELECT
                COUNT(*) FILTER (WHERE u.created_at >= rng.s_at AND u.created_at < rng.e_at)::int AS total_users,
                COUNT(*) FILTER (WHERE u.created_at >= rng.s_at AND u.created_at < rng.e_at AND u.paid_tl > 0)::int AS paying_users,
                COALESCE(SUM(u.paid_tl) FILTER (WHERE u.created_at >= rng.s_at AND u.created_at < rng.e_at), 0)::numeric(12,2) AS user_cohort_revenue,
                COUNT(*) FILTER (WHERE u.created_at >= prev_rng.p_start AND u.created_at < prev_rng.p_end)::int AS prev_users
            FROM u_pay u CROSS JOIN rng CROSS JOIN prev_rng
            WHERE u.created_at >= prev_rng.p_start AND u.created_at < rng.e_at
        `, [start, end]),

        db.query(`
            SELECT TO_CHAR(((created_at AT TIME ZONE 'UTC') AT TIME ZONE '${TR_TZ}'), 'DD.MM') AS label,
                   ((created_at AT TIME ZONE 'UTC') AT TIME ZONE '${TR_TZ}')::date AS day,
                   COUNT(*)::int AS count
            FROM users
            WHERE role = 'user'
              AND COALESCE(account_status, 'active') != 'deleted'
              AND created_at >= (($1::date)::timestamp AT TIME ZONE '${TR_TZ}')
              AND created_at < ((($2::date + 1)::timestamp) AT TIME ZONE '${TR_TZ}')
            GROUP BY 1, 2
            ORDER BY 2 ASC
        `, [start, end]),

        fetchNewUsersPeriodList(
            `u.created_at >= (($2::date)::timestamp AT TIME ZONE '${TR_TZ}') AND u.created_at < ((($3::date + 1)::timestamp) AT TIME ZONE '${TR_TZ}')`,
            activeIds
        ).catch(() => ({ rows: [] }))
    ]);

    // fetchNewUsersPeriodList takes only $1=[activeIds]; let's run the custom range user list cleanly with explicit params
    const customUsersListRes = await db.query(`
        SELECT u.id, u.username, u.display_name, u.email, u.gender, u.city, u.age,
               u.balance, u.vip_level, u.is_premium, u.premium_expire_date, u.vip_expire_date,
               u.created_at, u.avatar_url,
               (u.id::text = ANY($1::text[])) AS is_online,
               COALESCE((SELECT COUNT(*) FROM payments p WHERE p.user_id::text = u.id::text AND COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')), 0)::int AS payment_count,
               COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.user_id::text = u.id::text AND COALESCE(p.status, 'completed') IN ('completed', 'completed_vip')), 0)::numeric(12,2) AS paid_total
        FROM users u
        WHERE u.role = 'user'
          AND COALESCE(u.account_status, 'active') != 'deleted'
          AND u.created_at >= (($2::date)::timestamp AT TIME ZONE '${TR_TZ}')
          AND u.created_at < ((($3::date + 1)::timestamp) AT TIME ZONE '${TR_TZ}')
        ORDER BY u.created_at DESC
        LIMIT 30
    `, [activeIds, start, end]);

    const r = revRes.rows[0];
    const u = usersSummaryRes.rows[0];
    const rangeTotalUsers = parseInt(u.total_users || 0, 10);
    const rangePayingUsers = parseInt(u.paying_users || 0, 10);

    return {
        range: { start, end },
        revenue: {
            total: toNet(r.total_revenue || 0),
            grossTotal: toGross(r.total_revenue || 0),
            prevTotal: toNet(r.prev_revenue || 0),
            grossPrevTotal: toGross(r.prev_revenue || 0),
            deltaPct: calcDeltaPct(r.total_revenue, r.prev_revenue),
            orders: r.total_orders || 0,
            prevOrders: r.prev_orders || 0,
            payingUsers: r.paying_users || 0,
            daily: revDailyRes.rows.map((d) => ({ ...d, revenue: toNet(d.revenue || 0), grossRevenue: toGross(d.revenue || 0) })),
            byPackage: revPkgRes.rows.map((d) => ({ ...d, revenue: toNet(d.revenue || 0), grossRevenue: toGross(d.revenue || 0) })),
            payments: payListRes.rows.map((p) => ({ ...p, amount: toGross(p.amount || 0), netAmount: toNet(p.amount || 0) }))
        },
        users: {
            total: rangeTotalUsers,
            prevTotal: parseInt(u.prev_users || 0, 10),
            deltaPct: calcDeltaPct(rangeTotalUsers, u.prev_users),
            payingCount: rangePayingUsers,
            payingRatePct: rangeTotalUsers > 0 ? Number(((rangePayingUsers / rangeTotalUsers) * 100).toFixed(1)) : 0,
            cohortRevenue: toNet(u.user_cohort_revenue || 0),
            daily: usersDailyRes.rows,
            list: customUsersListRes.rows.map((row) => {
                const cleaned = sanitizeUser({ avatar_url: row.avatar_url }, req);
                return { ...row, avatar_url: cleaned ? cleaned.avatar_url : row.avatar_url };
            })
        }
    };
}

module.exports = {
    getDashboardOverviewStats,
    getDashboardRangeStats,
    getDailyReportHistory,
    getLivePulseStats
};
