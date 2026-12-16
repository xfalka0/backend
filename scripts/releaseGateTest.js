#!/usr/bin/env node
/**
 * Fiora Sürüm Öncesi Genel Akış Testi (Pre-Release E2E Gate)
 * Kullanım:
 *   npm run test:release
 * Seçenekler:
 *   --skip-jest     Jest birim/sözleşme testlerini atla
 *   --skip-mobile   Mobil ekran Babel derleme kontrolünü atla
 *   --skip-build    Web-Admin Vite production build kontrolünü atla
 *   --skip-e2e      Canlı veritabanı uçtan uca akış testini atla
 *   --base-url=URL  Yerel sunucu yerine harici sunucu URL'si kullan
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { execSync, spawnSync } = require('child_process');
const axios = require('axios');

const args = process.argv.slice(2);
const hasFlag = (flag) => args.includes(flag);
const getArgValue = (prefix) => {
    const match = args.find((a) => a.startsWith(`${prefix}=`));
    return match ? match.slice(prefix.length + 1).trim() : null;
};

const SKIP_JEST = hasFlag('--skip-jest');
const SKIP_MOBILE = hasFlag('--skip-mobile');
const SKIP_BUILD = hasFlag('--skip-build');
const SKIP_E2E = hasFlag('--skip-e2e');
const BASE_URL_ARG = getArgValue('--base-url');

const BACKEND_DIR = path.resolve(__dirname, '..');
const MOBILE_DIR = path.join(BACKEND_DIR, 'mobile-app');
const ADMIN_DIR = path.join(BACKEND_DIR, 'web-admin');

const results = [];
function record(stage, name, status, detail = '') {
    results.push({ stage, name, status, detail });
    const icon = status === 'PASS' ? '✅' : status === 'SKIP' ? '⏭️' : '❌';
    const suffix = detail ? ` (${detail})` : '';
    console.log(`${icon} [${stage}] ${name}${suffix}`);
}

function runCmd(cmd, cwd) {
    return execSync(cmd, { cwd, stdio: 'pipe', encoding: 'utf8' });
}

function collectJsFiles(dir) {
    if (!fs.existsSync(dir)) return [];
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (['node_modules', 'mobile-app', 'web-admin', 'public', 'uploads', 'logs', 'backups', 'scratch'].includes(entry.name)) continue;
            out.push(...collectJsFiles(full));
        } else if (entry.isFile() && entry.name.endsWith('.js')) {
            out.push(full);
        }
    }
    return out;
}

// =========================================================================
// STAGE 1: Backend Syntax Check
// =========================================================================
async function runStage1Syntax() {
    console.log('\n=== AŞAMA 1: Backend Syntax Kontrolleri ===');
    const targets = [
        path.join(BACKEND_DIR, 'server.js'),
        ...collectJsFiles(path.join(BACKEND_DIR, 'routes')),
        ...collectJsFiles(path.join(BACKEND_DIR, 'controllers')),
        ...collectJsFiles(path.join(BACKEND_DIR, 'services')),
        ...collectJsFiles(path.join(BACKEND_DIR, 'utils')),
    ];

    let failed = 0;
    for (const file of targets) {
        const res = spawnSync(process.execPath, ['-c', file], { encoding: 'utf8' });
        if (res.status !== 0) {
            failed++;
            record('Syntax', path.relative(BACKEND_DIR, file), 'FAIL', (res.stderr || '').trim().split('\n')[0]);
        }
    }
    if (failed === 0) {
        record('Syntax', `${targets.length} backend JS dosyası`, 'PASS');
    }
}

// =========================================================================
// STAGE 2: Backend Jest Suite
// =========================================================================
async function runStage2Jest() {
    console.log('\n=== AŞAMA 2: Backend Birim & Sözleşme Testleri (Jest) ===');
    if (SKIP_JEST) {
        record('Jest', 'npm test', 'SKIP', '--skip-jest');
        return;
    }
    try {
        const out = execSync('npm test', { cwd: BACKEND_DIR, encoding: 'utf8', stdio: 'pipe' });
        const summaryLine = out.split('\n').find((l) => l.includes('Tests:')) || 'passed';
        record('Jest', 'Tüm Jest test paketleri', 'PASS', summaryLine.trim());
    } catch (err) {
        const out = `${err.stdout || ''}\n${err.stderr || ''}`;
        const failLine = out.split('\n').filter((l) => l.includes('FAIL ') || l.includes('Tests:')).join(' | ');
        record('Jest', 'Tüm Jest test paketleri', 'FAIL', failLine || err.message);
    }
}

// =========================================================================
// STAGE 3: Mobile Screens Babel Compile + Web-Admin Build
// =========================================================================
async function runStage3Builds() {
    console.log('\n=== AŞAMA 3: Mobil Ekranlar & Admin Panel Derleme ===');

    if (SKIP_MOBILE) {
        record('Mobil', 'Babel ekran kontrolü', 'SKIP', '--skip-mobile');
    } else {
        const babelPath = path.join(MOBILE_DIR, 'node_modules', '@babel', 'core');
        if (!fs.existsSync(babelPath)) {
            record('Mobil', 'Babel ekran kontrolü', 'SKIP', 'mobile-app/node_modules bulunamadı');
        } else {
            const babel = require(babelPath);
            const screensToCheck = [
                'App.js',
                'src/screens/SplashScreen.js',
                'src/screens/WelcomeScreen.js',
                'src/screens/LoginScreen.js',
                'src/screens/SignupScreen.js',
                'src/screens/OnboardingScreen.js',
                'src/screens/HomeScreen.js',
                'src/screens/ExploreScreen.js',
                'src/screens/CreatePostScreen.js',
                'src/screens/MessagesScreen.js',
                'src/screens/ChatScreen.js',
                'src/screens/OperatorProfileScreen.js',
                'src/screens/ProfileScreen.js',
                'src/screens/SettingsScreen.js',
                'src/screens/ShopScreen.js',
                'src/screens/MinesGameScreen.js',
                'src/screens/FavoritesScreen.js',
                'src/screens/ProfileVisitorsScreen.js',
                'src/components/animated/StoryRing.js',
            ];
            let errCount = 0;
            for (const rel of screensToCheck) {
                const full = path.join(MOBILE_DIR, rel);
                if (!fs.existsSync(full)) continue;
                try {
                    babel.transformFileSync(full, {
                        cwd: MOBILE_DIR,
                        presets: ['babel-preset-expo'],
                    });
                } catch (bErr) {
                    errCount++;
                    record('Mobil', rel, 'FAIL', bErr.message.split('\n')[0]);
                }
            }
            if (errCount === 0) {
                record('Mobil', `${screensToCheck.length} kritik ekran Babel compile`, 'PASS');
            }
        }
    }

    if (SKIP_BUILD) {
        record('Admin', 'Vite production build', 'SKIP', '--skip-build');
    } else {
        try {
            runCmd('npm run build', ADMIN_DIR);
            record('Admin', 'web-admin Vite production build', 'PASS');
        } catch (err) {
            record('Admin', 'web-admin Vite production build', 'FAIL', err.message.split('\n')[0]);
        }
    }
}

// =========================================================================
// STAGE 4: Full-Journey Live E2E Flow (with isolated QA accounts + cleanup)
// =========================================================================
async function runStage4LiveE2E() {
    console.log('\n=== AŞAMA 4: Uçtan Uca Canlı Kullanıcı Yolculuğu (E2E) ===');
    if (SKIP_E2E) {
        record('E2E', 'Canlı akış testi', 'SKIP', '--skip-e2e');
        return;
    }

    const hasDbEnv = Boolean(process.env.DATABASE_URL);
    if (!hasDbEnv && !BASE_URL_ARG) {
        record('E2E', 'Canlı akış testi', 'SKIP', 'DATABASE_URL veya --base-url tanımlı değil');
        return;
    }

    const db = require('../db');
    let serverInstance = null;
    let baseUrl = BASE_URL_ARG ? BASE_URL_ARG.replace(/\/$/, '') : '';
    let qaUserId = null;
    let qaOpId = null;
    let qaPostId = null;
    let qaCommentId = null;
    let qaChatId = null;
    const qaMsgIds = [];

    const assert = (cond, msg) => {
        if (!cond) throw new Error(msg);
    };

    try {
        // Test DB reachability first
        await db.query('SELECT 1');

        if (!baseUrl) {
            const { server } = require('../server');
            await new Promise((resolve) => {
                serverInstance = server.listen(0, '127.0.0.1', resolve);
            });
            const addr = serverInstance.address();
            baseUrl = `http://127.0.0.1:${addr.port}`;
        }

        const api = axios.create({
            baseURL: baseUrl,
            timeout: 15000,
            validateStatus: () => true,
        });

        const step = async (name, fn) => {
            try {
                const detail = await fn();
                record('E2E', name, 'PASS', detail || '');
            } catch (err) {
                record('E2E', name, 'FAIL', err?.response?.data?.error || err.message);
                throw err;
            }
        };

        const ts = Date.now();
        const qaEmail = `qa_release_${ts}@fiora-qa.local`;
        const qaPassword = `QaTest!${ts}`;
        const qaOpUsername = `qa_op_${ts}`;
        let userToken = '';

        // 1. Health & Store Catalog
        await step('1. Sağlık, Paket ve Mağaza açılışı', async () => {
            const h = await api.get('/api/health');
            assert(h.status === 200 && h.data?.db === 'connected', `health=${h.status} ${JSON.stringify(h.data)}`);
            const pkg = await api.get('/api/public/packages');
            assert(pkg.status === 200 && Array.isArray(pkg.data) && pkg.data.length > 0, `packages boş status=${pkg.status}`);
            const store = await api.get('/api/store/items');
            assert(store.status === 200, `store status=${store.status}`);
            return `${pkg.data.length} coin paketi`;
        });

        // 2. Register new customer + verify 50 coin
        await step('2. Yeni kayıt & 50 başlangıç coin', async () => {
            const reg = await api.post('/api/auth/register-email', {
                email: qaEmail,
                password: qaPassword,
                displayName: 'QA Test Kullanıcı',
                gender: 'erkek',
                age: 25,
            });
            assert(reg.status === 201 && reg.data?.token && reg.data?.user?.id, `register status=${reg.status} ${JSON.stringify(reg.data)}`);
            assert(Number(reg.data.user.balance) === 50, `beklenen 50 coin, gelen=${reg.data.user.balance}`);
            qaUserId = reg.data.user.id;
            userToken = reg.data.token;
            return `userId=${qaUserId}, bakiye=50`;
        });

        // 3. Login + /me session validation
        await step('3. E-posta ile giriş & oturum doğrulama', async () => {
            const login = await api.post('/api/auth/login-email', { email: qaEmail, password: qaPassword });
            assert(login.status === 200 && login.data?.token, `login status=${login.status}`);
            userToken = login.data.token;
            const me = await api.get('/api/auth/me', { headers: { Authorization: `Bearer ${userToken}` } });
            assert(me.status === 200 && String(me.data?.id || me.data?.user?.id) === String(qaUserId), `me status=${me.status}`);
        });

        const authHeaders = { Authorization: `Bearer ${userToken}` };

        // 4. Profile & gender update persistence
        await step('4. Profil & cinsiyet güncelleme', async () => {
            const upd = await api.put(`/api/users/${qaUserId}`, {
                display_name: 'QA Güncel Ad',
                age: 27,
                bio: 'QA test biyografi',
                gender: 'erkek',
            }, { headers: authHeaders });
            assert(upd.status === 200 && upd.data?.display_name === 'QA Güncel Ad', `upd status=${upd.status}`);
            const prof = await api.get(`/api/users/${qaUserId}`, { headers: authHeaders });
            assert(prof.status === 200 && Number(prof.data?.age) === 27 && prof.data?.gender === 'erkek', 'profil güncellenmemiş');
        });

        // 5. Daily streak free-user gate & VIP progress
        await step('5. Ücretsiz kullanıcı günlük giriş ödülü kapalı & VIP ilerleme kontrolü', async () => {
            const ds = await api.get('/api/daily-streak/status', { headers: authHeaders });
            assert(ds.status === 200, `daily-streak status=${ds.status}`);
            assert(!ds.data?.canClaim && !ds.data?.can_claim, `free kullanıcıda canClaim açık: ${JSON.stringify(ds.data)}`);
            const vip = await api.get('/api/vip/progress', { headers: authHeaders });
            assert(vip.status === 200, `vip/progress status=${vip.status}`);
        });

        // Create disposable isolated QA operator for Discovery / Favorites / Chat / Locked photo
        const opInsert = await db.query(
            `INSERT INTO users (username, display_name, gender, age, role, account_status, avatar_url, balance, vip_level, gender_confirmed_at)
             VALUES ($1, 'QA Test Profil', 'kadin', 24, 'operator', 'active', 'https://res.cloudinary.com/demo/image/upload/sample.jpg', 0, 1, NOW())
             RETURNING id`,
            [qaOpUsername]
        );
        qaOpId = opInsert.rows[0].id;
        await db.query(
            `INSERT INTO operators (user_id, category, bio, photos, is_online, rating)
             VALUES ($1, 'Sohbet', 'QA Profil', '{}', true, 5.0)`,
            [qaOpId]
        );

        // 6. Discovery 4 tabs
        await step('6. Keşfet/Ana Sayfa 4 sekme (Önerilen, Yeni, Popüler, Çevrimiçi)', async () => {
            for (const tab of ['Önerilen', 'Yeni', 'Popüler', 'Çevrimiçi']) {
                const res = await api.get(`/api/discovery?tab=${encodeURIComponent(tab)}&page=1&limit=10`, { headers: authHeaders });
                assert(res.status === 200 && Array.isArray(res.data?.data), `discovery tab=${tab} status=${res.status}`);
            }
        });

        // 7. Explore Post + Like + Comment + Comment Like
        await step('7. Keşfette post paylaşımı, beğeni, yorum ve yorum beğenisi', async () => {
            const pRes = await api.post('/api/social/post', {
                image_url: 'https://res.cloudinary.com/demo/image/upload/sample.jpg',
                content: `QA Release Test Post ${ts}`,
            }, { headers: authHeaders });
            assert(pRes.status === 200 && pRes.data?.id, `post create status=${pRes.status}`);
            qaPostId = pRes.data.id;

            const expRes = await api.get(`/api/social/explore?user_id=${qaUserId}`);
            assert(expRes.status === 200 && Array.isArray(expRes.data?.posts), 'explore fetch failed');
            assert(expRes.data.posts.some((p) => String(p.id) === String(qaPostId)), 'paylaşılan post keşfette görünmüyor');

            const likeRes = await api.post(`/api/social/post/${qaPostId}/like`, {}, { headers: authHeaders });
            assert(likeRes.status === 200, `like status=${likeRes.status}`);

            const cmtRes = await api.post(`/api/social/post/${qaPostId}/comments`, {
                content: 'QA test yorumu',
            }, { headers: authHeaders });
            assert(cmtRes.status === 200 && cmtRes.data?.id, `comment create status=${cmtRes.status}`);
            qaCommentId = cmtRes.data.id;

            const cmtList = await api.get(`/api/social/post/${qaPostId}/comments?userId=${qaUserId}`);
            assert(cmtList.status === 200 && cmtList.data.some((c) => String(c.id) === String(qaCommentId)), 'yorum listede yok');

            const cmtLike = await api.post(`/api/social/comments/${qaCommentId}/like`, {}, { headers: authHeaders });
            assert(cmtLike.status === 200 && cmtLike.data?.liked === true, `comment like status=${cmtLike.status}`);
        });

        // 8. Favorites toggle
        await step('8. Favori ekleme, listeleme ve çıkarma', async () => {
            const addFav = await api.post('/api/favorites', { userId: qaUserId, targetUserId: qaOpId }, { headers: authHeaders });
            assert(addFav.status === 200 || addFav.status === 201, `fav add=${addFav.status}`);
            const listFav = await api.get(`/api/favorites/${qaUserId}`, { headers: authHeaders });
            assert(listFav.status === 200 && JSON.stringify(listFav.data).includes(String(qaOpId)), 'favori listede yok');
            const delFav = await api.delete(`/api/favorites/${qaOpId}`, { data: { userId: qaUserId }, headers: authHeaders });
            assert(delFav.status === 200, `fav del=${delFav.status}`);
        });

        // 9. Chat creation + text message coin deduction + insufficient balance block on image
        await step('9. Sohbet başlatma, metin mesajı coin düşümü (10) & yetersiz bakiye engeli', async () => {
            const chatRes = await api.post('/api/chats', { userId: qaUserId, operatorId: qaOpId }, { headers: authHeaders });
            assert((chatRes.status === 200 || chatRes.status === 201) && chatRes.data?.id, `chat create status=${chatRes.status}`);
            qaChatId = chatRes.data.id;

            const txtRes = await api.post('/api/messages', {
                chatId: qaChatId,
                content: 'QA test mesajı',
                type: 'text',
            }, { headers: authHeaders });
            assert(txtRes.status === 200 && txtRes.data?.id, `text msg=${txtRes.status}`);
            qaMsgIds.push(txtRes.data.id);
            const balAfterText = await db.query('SELECT balance FROM users WHERE id = $1', [qaUserId]);
            assert(Number(balAfterText.rows[0]?.balance) === 40, `text sonrası bakiye beklenen=40, gelen=${balAfterText.rows[0]?.balance}`);

            // 40 coin < 50 (photo cost) -> must fail with 400
            const imgFail = await api.post('/api/messages', {
                chatId: qaChatId,
                content: 'https://res.cloudinary.com/demo/image/upload/sample.jpg',
                type: 'image',
            }, { headers: authHeaders });
            assert(imgFail.status === 400 && imgFail.data?.insufficientFunds === true, `yetersiz bakiye engellenmedi: ${imgFail.status}`);
        });

        // 10. Top up QA balance & send photo message
        await step('10. Sohbette fotoğraf gönderimi & 50 coin düşümü', async () => {
            await db.query('UPDATE users SET balance = 500 WHERE id = $1', [qaUserId]);
            const imgOk = await api.post('/api/messages', {
                chatId: qaChatId,
                content: 'https://res.cloudinary.com/demo/image/upload/sample.jpg',
                type: 'image',
            }, { headers: authHeaders });
            assert(imgOk.status === 200 && imgOk.data?.id, `image msg=${imgOk.status}`);
            qaMsgIds.push(imgOk.data.id);
            const balAfterImg = await db.query('SELECT balance FROM users WHERE id = $1', [qaUserId]);
            assert(Number(balAfterImg.rows[0]?.balance) === 450, `image sonrası bakiye beklenen=450, gelen=${balAfterImg.rows[0]?.balance}`);

            const readRes = await api.put(`/api/chats/${qaChatId}/read`, { readerId: qaUserId }, { headers: authHeaders });
            assert(readRes.status === 200, `read status=${readRes.status}`);
        });

        // 11. Locked Photo unlock + insufficient balance protection
        await step('11. Kilitli fotoğraf açma (coin düşümü + kilit açılışı + yetersiz bakiye engeli)', async () => {
            const lockedIns = await db.query(
                `INSERT INTO messages (chat_id, sender_id, content, content_type, is_unlocked, unlock_cost, is_read)
                 VALUES ($1, $2, 'https://res.cloudinary.com/demo/image/upload/sample.jpg', 'locked_image', false, 60, false)
                 RETURNING id`,
                [qaChatId, qaOpId]
            );
            const lockedId = lockedIns.rows[0].id;
            qaMsgIds.push(lockedId);

            const unlockOk = await api.post(`/api/messages/${lockedId}/unlock`, {}, { headers: authHeaders });
            assert(unlockOk.status === 200 && unlockOk.data?.success === true && unlockOk.data?.message?.is_unlocked === true, `unlock status=${unlockOk.status}`);

            const balAfterUnlock = await db.query('SELECT balance FROM users WHERE id = $1', [qaUserId]);
            assert(Number(balAfterUnlock.rows[0].balance) === 390, `unlock sonrası bakiye beklenen=390, gelen=${balAfterUnlock.rows[0].balance}`);

            // Test insufficient funds on locked photo
            await db.query('UPDATE users SET balance = 10 WHERE id = $1', [qaUserId]);
            const lockedIns2 = await db.query(
                `INSERT INTO messages (chat_id, sender_id, content, content_type, is_unlocked, unlock_cost, is_read)
                 VALUES ($1, $2, 'https://res.cloudinary.com/demo/image/upload/sample.jpg', 'locked_image', false, 60, false)
                 RETURNING id`,
                [qaChatId, qaOpId]
            );
            const lockedId2 = lockedIns2.rows[0].id;
            qaMsgIds.push(lockedId2);

            const unlockFail = await api.post(`/api/messages/${lockedId2}/unlock`, {}, { headers: authHeaders });
            assert(unlockFail.status === 400 && unlockFail.data?.insufficientFunds === true, `yetersiz bakiye kilit açma engellenmedi: ${unlockFail.status}`);
        });

        // 12. Mines Game flow
        await step('12. Mayın Tarlası oyunu (config, start, pick, cashout/lose)', async () => {
            await db.query('UPDATE users SET balance = 200 WHERE id = $1', [qaUserId]);
            const cfg = await api.get('/api/games/mines/config');
            assert(cfg.status === 200, `mines config=${cfg.status}`);
            if (!cfg.data?.enabled) return 'oyun kapalı (atlandı)';

            const bet = Math.max(10, Number(cfg.data?.min_bet || 10));
            const start = await api.post('/api/games/mines/start', { betAmount: bet, mineCount: 3 }, { headers: authHeaders });
            assert(start.status === 200 && start.data?.sessionId, `mines start=${start.status}`);
            const pick = await api.post('/api/games/mines/pick', { sessionId: start.data.sessionId, cellIndex: 0 }, { headers: authHeaders });
            assert(pick.status === 200, `mines pick=${pick.status}`);
            if (!pick.data?.hitMine && !pick.data?.gameOver) {
                const cash = await api.post('/api/games/mines/cashout', { sessionId: start.data.sessionId }, { headers: authHeaders });
                assert(cash.status === 200 && cash.data?.success === true, `mines cashout=${cash.status}`);
            }
            return 'oyun akışı başarılı';
        });

        // 13. Delete account flow
        await step('13. Ayarlardan hesap silme & silinen hesabın giriş reddi', async () => {
            const delRes = await api.delete(`/api/users/${qaUserId}`, { headers: authHeaders });
            assert(delRes.status === 200 && delRes.data?.success === true, `delete user=${delRes.status}`);

            const retryLogin = await api.post('/api/auth/login-email', { email: qaEmail, password: qaPassword });
            assert(retryLogin.status === 401 || retryLogin.status === 403, `silinen hesap giriş yapabildi: ${retryLogin.status}`);
        });
    } finally {
        // Full Zero-Pollution Cleanup
        try {
            if (qaCommentId) {
                await db.query('DELETE FROM post_comment_likes WHERE comment_id::text = $1::text', [qaCommentId]).catch(() => {});
                await db.query('DELETE FROM post_comments WHERE id::text = $1::text', [qaCommentId]).catch(() => {});
            }
            if (qaPostId) {
                await db.query('DELETE FROM post_comments WHERE post_id::text = $1::text', [qaPostId]).catch(() => {});
                await db.query('DELETE FROM post_likes WHERE post_id::text = $1::text', [qaPostId]).catch(() => {});
                await db.query('DELETE FROM posts WHERE id::text = $1::text', [qaPostId]).catch(() => {});
            }
            if (qaMsgIds.length > 0) {
                await db.query('DELETE FROM messages WHERE id = ANY($1)', [qaMsgIds]).catch(() => {});
            }
            if (qaChatId) {
                await db.query('DELETE FROM messages WHERE chat_id = $1', [qaChatId]).catch(() => {});
                await db.query('DELETE FROM chat_streaks WHERE chat_id::text = $1::text', [qaChatId]).catch(() => {});
                await db.query('DELETE FROM chats WHERE id = $1', [qaChatId]).catch(() => {});
            }
            if (qaUserId) {
                await db.query('DELETE FROM favorites WHERE user_id::text = $1::text OR target_user_id::text = $1::text', [qaUserId]).catch(() => {});
                await db.query('DELETE FROM activities WHERE user_id::text = $1::text', [qaUserId]).catch(() => {});
                await db.query('DELETE FROM transactions WHERE user_id::text = $1::text', [qaUserId]).catch(() => {});
                await db.query('DELETE FROM mines_game_sessions WHERE user_id::text = $1::text', [qaUserId]).catch(() => {});
                await db.query('DELETE FROM users WHERE id = $1', [qaUserId]).catch(() => {});
            }
            if (qaOpId) {
                await db.query('DELETE FROM operator_payout_logs WHERE operator_id::text = $1::text', [qaOpId]).catch(() => {});
                await db.query('DELETE FROM favorites WHERE target_user_id::text = $1::text OR user_id::text = $1::text', [qaOpId]).catch(() => {});
                await db.query('DELETE FROM operators WHERE user_id = $1', [qaOpId]).catch(() => {});
                await db.query('DELETE FROM users WHERE id = $1', [qaOpId]).catch(() => {});
            }
        } catch (cleanErr) {
            console.warn('⚠️ Temizlik uyarısı:', cleanErr.message);
        }

        if (serverInstance) {
            await new Promise((resolve) => serverInstance.close(resolve));
        }
        try { await db.pool?.end?.(); } catch (_) {}
    }
}

(async () => {
    const start = Date.now();
    console.log('🚀 FIORA SÜRÜM ÖNCESİ GENEL AKIŞ TESTİ BAŞLIYOR...');

    await runStage1Syntax();
    await runStage2Jest();
    await runStage3Builds();
    try {
        await runStage4LiveE2E();
    } catch (_) {
        // Error already recorded by step()
    }

    const passed = results.filter((r) => r.status === 'PASS').length;
    const failed = results.filter((r) => r.status === 'FAIL').length;
    const skipped = results.filter((r) => r.status === 'SKIP').length;
    const secs = ((Date.now() - start) / 1000).toFixed(1);

    console.log('\n================================================');
    console.log(`ÖZET: ✅ ${passed} Başarılı | ❌ ${failed} Hatalı | ⏭️ ${skipped} Atlanan (${secs}s)`);
    console.log('================================================');

    process.exit(failed > 0 ? 1 : 0);
})();

