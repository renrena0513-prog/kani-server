// Supabase 設定
const SUPABASE_URL = 'https://hbkacwpvnyqzsdzqphmy.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhia2Fjd3B2bnlxenNkenFwaG15Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njc1MTU4MzQsImV4cCI6MjA4MzA5MTgzNH0.lQs77d4F3H7oBTe9jl2BnqU0pqPLYClTIm-cKkozQkE';

// Discord通知はSupabase Edge Function「notify-discord」経由で送信する（Webhook URLはサーバー側の環境変数で管理）

// Supabase クライアント初期化
const supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ===== 古いページ対策 =====

// 対局の追加・削除に付ける版の番号。番号が古いと supabase/SQL/mahjong_client_guard.sql が送信を断る
const MATCH_CLIENT_VERSION = '2';
const withMatchClient = (query) => query.setHeader('x-kani-client', MATCH_CLIENT_VERSION);

// 開いたままのページを新しくする。/version.json の値を変えて公開すると、次の確認で再読み込みされる。
// 入力中の内容が消えないよう、フォームなどに触れたあとは自動では読み込まず、お知らせを出す
(function watchSiteVersion() {
    const CHECK_MS = 60 * 1000;
    let current = null;
    let touched = false;
    let checking = false;

    const markTouched = (e) => { if (e.isTrusted && (e.type !== 'click' || e.target.closest?.('form, .modal, .player-entry'))) touched = true; };
    ['input', 'change', 'click'].forEach(type => document.addEventListener(type, markTouched, true));

    function showUpdateBanner() {
        if (document.getElementById('site-update-banner')) return;
        const banner = document.createElement('div');
        banner.id = 'site-update-banner';
        banner.setAttribute('role', 'alert');
        banner.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:20000;display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;justify-content:center;padding:12px 16px;border-radius:12px;background:#252530;color:#fff;font-size:15px;box-shadow:0 6px 24px rgba(0,0,0,.45)';
        banner.innerHTML = '<span>サイトが新しくなりました。再読み込みしてください（入力中の内容は消えます）</span><button type="button" style="border:0;border-radius:8px;padding:8px 18px;background:#d4a853;color:#252530;font-weight:700">再読み込み</button>';
        banner.querySelector('button').addEventListener('click', () => location.reload());
        document.body.appendChild(banner);
    }

    async function check() {
        if (checking || document.hidden) return;
        checking = true;
        try {
            const res = await fetch('/version.json', { cache: 'no-store' });
            if (!res.ok) return;
            const { version } = await res.json();
            if (!version) return;
            if (current === null) current = version;
            else if (version !== current) {
                if (touched || document.querySelector('.modal.show')) showUpdateBanner();
                else location.reload();
            }
        } catch (e) {
            // 通信できないときは次の確認に任せる
        } finally {
            checking = false;
        }
    }

    check();
    setInterval(check, CHECK_MS);
    document.addEventListener('visibilitychange', check);
})();

// ===== 管理者判定 =====

// ログイン中の本人が管理者かどうか。管理者リストはDBの admins テーブルで管理する。
// 結果はページを開いている間だけ使い回す（ログイン・ログアウト時は必ず再読み込みされる）。
let _adminCheck = null;
function isCurrentUserAdmin() {
    if (!_adminCheck) {
        _adminCheck = (async () => {
            const { data, error } = await supabaseClient.rpc('is_admin');
            if (error) {
                console.error('管理者判定エラー:', error);
                _adminCheck = null;
                return false;
            }
            return data === true;
        })();
    }
    return _adminCheck;
}

// ===== なりすまし機能 =====

// なりすまし中かどうかを確認
function isImpersonating() {
    const data = localStorage.getItem('admin_impersonate_user');
    return data !== null;
}

// なりすまし中のユーザー情報を取得
function getImpersonatedUser() {
    const data = localStorage.getItem('admin_impersonate_user');
    if (data) {
        try {
            return JSON.parse(data);
        } catch (e) {
            return null;
        }
    }
    return null;
}

// 有効なユーザーIDを取得（なりすまし中ならなりすましユーザー、そうでなければ自分）
async function getEffectiveUserId() {
    const impersonated = getImpersonatedUser();
    if (impersonated) {
        return impersonated.discord_user_id;
    }
    const user = await getCurrentUser();
    return user?.user_metadata?.provider_id || null;
}

// なりすましを終了
function stopImpersonation() {
    localStorage.removeItem('admin_impersonate_user');
    // 管理画面に戻る
    const inSub = ['/admin/', '/mypage/', '/poker/', '/mahjong/', '/badge/', '/omikuji/', '/ranking/'].some(d => window.location.pathname.includes(d));
    window.location.href = inSub ? '../admin/index.html' : 'admin/index.html';
}

// なりすましバナーをページ上部に挿入
function _injectImpersonationBanner(impersonated) {
    if (document.getElementById('impersonation-banner')) return;
    const banner = document.createElement('div');
    banner.id = 'impersonation-banner';
    banner.className = 'impersonation-banner';
    banner.style.cssText = 'background:#856404;color:#fff;padding:6px 16px;display:flex;align-items:center;gap:12px;font-size:.9rem;';
    banner.innerHTML = `<span>🎭 なりすまし中: <strong>${impersonated.name || impersonated.discord_user_id}</strong></span>` +
        `<button onclick="stopImpersonation()" style="background:#dc3545;color:#fff;border:none;padding:3px 10px;border-radius:4px;cursor:pointer;font-size:.8rem;margin-left:auto;">終了</button>`;
    document.body.prepend(banner);
    document.body.classList.add('user-impersonating');
}

// ===== 認証機能 =====

// Discord でログイン
async function loginWithDiscord() {
    const { data, error } = await supabaseClient.auth.signInWithOAuth({
        provider: 'discord',
        options: {
            redirectTo: window.location.origin + window.location.pathname
        }
    });
    if (error) {
        console.error('ログインエラー:', error.message);
    }
}

// ===== Discordを使わない人（ゲスト）のログイン =====
// アカウント作成は join/index.html と Edge Function「guest-auth」で行う。
// Supabaseのパスワード認証はメール形式が必要なので、ログインIDを実在しないドメインのメールに変換する。
const GUEST_EMAIL_DOMAIN = 'guest.kani.invalid';
// 自動で決まったログインIDを端末に覚えておき、ログイン画面に入れておくためのキー
const GUEST_LOGIN_ID_KEY = 'guest_login_id';

async function loginWithPassword(loginId, password) {
    const email = `${loginId.trim().toLowerCase()}@${GUEST_EMAIL_DOMAIN}`;
    const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
    if (!error) {
        localStorage.setItem(GUEST_LOGIN_ID_KEY, loginId.trim().toLowerCase());
        return;
    }
    if (error.code === 'invalid_credentials') throw new Error('ログインIDかパスワードが違います。');
    if (error.status === 429) throw new Error('試行回数が多すぎます。時間をおいて試してください。');
    throw new Error('ログインに失敗しました。時間をおいて試してください。');
}

// ===== Discord通知のメンション =====

// Discordの会員ならメンション文字列、ゲストなら空文字
function discordMention(userId) {
    return /^\d+$/.test(userId || '') ? `<@${userId}>` : '';
}

// 記録者の表示。ゲストはメンションできないので名前を引く
async function getReporterLabel(userId) {
    if (!userId) return '不明';
    const mention = discordMention(userId);
    if (mention) return mention;
    const { data } = await supabaseClient
        .from('profiles').select('account_name').eq('discord_user_id', userId).maybeSingle();
    return data?.account_name || '不明';
}

// ログアウト
async function logout() {
    // なりすまし中もクリア
    localStorage.removeItem('admin_impersonate_user');
    const { error } = await supabaseClient.auth.signOut();
    if (error) {
        console.error('ログアウトエラー:', error.message);
    }
    window.location.reload();
}

// 現在のユーザー情報を取得
async function getCurrentUser() {
    const { data: { user } } = await supabaseClient.auth.getUser();
    return user;
}

// ユーザー情報を画面に表示
async function displayUserInfo() {
    const user = await getCurrentUser();
    const userInfoElement = document.getElementById('user-info');
    const loginButton = document.getElementById('login-button');
    const logoutButton = document.getElementById('logout-button');

    const adminButton = document.querySelector('.admin-button');

    // なりすまし中の処理
    const impersonated = getImpersonatedUser();

    // #user-info の有無に関わらず全ページでバナーを表示
    if (impersonated) {
        _injectImpersonationBanner(impersonated);
    }

    if (user) {
        // ログイン済み
        const discordUser = user.user_metadata;
        const discordId = discordUser.provider_id;

        // プロフィール情報の同期（非同期で実行）- なりすまし中は同期しない
        if (!impersonated) {
            const syncProfile = async () => {
                let avatarUrl = discordUser.avatar_url || discordUser.picture || '';
                const discordUserId = discordUser.provider_id || discordId;

                // Discordの表示名 (Global Name) を優先取得、なければ full_name
                const discordDisplayName = discordUser.custom_claims?.global_name || discordUser.full_name || discordUser.name;

                try {
                    const { data: sessionData } = await supabaseClient.auth.getSession();
                    const providerToken = sessionData?.session?.provider_token;
                    if (providerToken) {
                        const resp = await fetch('https://discord.com/api/users/@me', {
                            headers: { Authorization: `Bearer ${providerToken}` }
                        });
                        if (resp.ok) {
                            const discordProfile = await resp.json();
                            if (discordProfile?.avatar && discordProfile?.id) {
                                const ext = discordProfile.avatar.startsWith('a_') ? 'gif' : 'png';
                                avatarUrl = `https://cdn.discordapp.com/avatars/${discordProfile.id}/${discordProfile.avatar}.${ext}?size=128`;
                            }
                        }
                    }
                } catch (err) {
                    console.warn('Discord avatar refresh failed:', err);
                }

                // 既存のプロフィールを確認
                const { data: existing } = await supabaseClient
                    .from('profiles')
                    .select('account_name')
                    .eq('discord_user_id', discordUserId)
                    .maybeSingle();

                const profileData = {
                    discord_user_id: discordUserId,
                    avatar_url: avatarUrl,
                    updated_at: new Date().toISOString()
                };

                // 【初回のみ】DBにまだデータがない場合だけ、Discordの表示名をアカウント名として設定
                if (!existing) {
                    profileData.account_name = discordDisplayName;
                }

                const { error } = await supabaseClient.from('profiles').upsert(profileData);
                if (error) {
                    console.error('Profile sync error:', error);
                } else {
                    console.log('Profile synced successfully:', discordUserId);
                }
            };

            syncProfile();
        }

        // 管理者関連の表示制御（なりすまし中も管理者なら表示）
        const adminElements = document.querySelectorAll('.admin-only');
        if (await isCurrentUserAdmin()) {
            if (adminButton) adminButton.style.display = 'block';
            adminElements.forEach(el => el.style.setProperty('display', 'block', 'important'));
        } else {
            if (adminButton) adminButton.style.display = 'none';
            adminElements.forEach(el => el.style.display = 'none');
        }

        if (userInfoElement) {
            // パスの調整：ルート(index.html)から呼ぶ場合は mypage/...、サブフォルダ(admin/等)からの場合は ../mypage/...
            const isRoot = !window.location.pathname.includes('/admin/') &&
                !window.location.pathname.includes('/mahjong/') &&
                !window.location.pathname.includes('/poker/') &&
                !window.location.pathname.includes('/mypage/');
            const mypagePath = isRoot ? 'mypage/index.html' : '../mypage/index.html';

            // なりすまし中の表示
            if (impersonated) {
                _injectImpersonationBanner(impersonated);
                userInfoElement.innerHTML = `
                    <div style="display: flex; align-items: center; gap: 10px;">
                        <a href="${mypagePath}?user=${impersonated.discord_user_id}" style="display: flex; align-items: center; text-decoration: none; color: inherit;">
                            <img src="${impersonated.avatar_url || ''}" 
                                 alt="アバター" 
                                 style="width: 40px; height: 40px; border-radius: 50%; margin-right: 10px; cursor: pointer; border: 3px solid #ffc107;"
                                 onerror="this.style.display='none'">
                            <span style="color: #ffc107; font-weight: bold;">🎭 ${impersonated.name || 'ユーザー'}</span>
                        </a>
                        <button onclick="stopImpersonation()" 
                                style="background: #dc3545; color: white; border: none; padding: 5px 10px; border-radius: 5px; cursor: pointer; font-size: 0.8rem;">
                            終了
                        </button>
                    </div>
                `;
            } else {
                // 通常の表示
                const avatarUrl = discordUser.avatar_url || discordUser.picture || '';
                userInfoElement.innerHTML = `
                    <a href="${mypagePath}" style="display: flex; align-items: center; text-decoration: none; color: inherit;">
                        <img src="${avatarUrl}" 
                             alt="アバター" 
                             style="width: 40px; height: 40px; border-radius: 50%; margin-right: 10px; cursor: pointer;"
                             onerror="this.style.display='none'">
                        <span>${discordUser.full_name || discordUser.name || 'ユーザー'}</span>
                    </a>
                `;
            }
            userInfoElement.style.display = 'flex';
        }
        if (loginButton) loginButton.style.display = 'none';
        // ホームではログアウトボタンを非表示
        if (logoutButton) logoutButton.style.display = 'none';

        // マイページボタンは非表示（アイコンで代替）
        const mypageLink = document.getElementById('mypage-link');
        if (mypageLink) mypageLink.style.display = 'none';
    } else {
        // 未ログイン
        if (adminButton) adminButton.style.display = 'none';
        if (userInfoElement) userInfoElement.style.display = 'none';
        if (loginButton) loginButton.style.display = 'inline-block';
        if (logoutButton) logoutButton.style.display = 'none';

        // マイページリンク非表示
        const mypageLink = document.getElementById('mypage-link');
        if (mypageLink) mypageLink.style.display = 'none';
    }
}

// ページ読み込み時にユーザー情報を確認
document.addEventListener('DOMContentLoaded', () => {
    displayUserInfo();
});

// ===== 活動ログシステム =====

/**
 * 活動ログを記録する
 * @param {string} userId - ユーザーID
 * @param {string} actionType - アクションタイプ ('mahjong', 'transfer_send', 'transfer_receive', 'badge_transfer', 'badge_receive', 'badge_sell', 'badge_purchase', 'omikuji', 'royalty_receive')
 * @param {Object} options - オプション
 * @param {number} options.amount - 金額または数量
 * @param {string} options.badgeId - バッジID（バッジ関連の場合）
 * @param {string} options.targetUserId - 相手ユーザーID（送金・譲渡の場合）
 * @param {string} options.matchId - マッチID（麻雀記録の場合）
 * @param {Object} options.details - その他詳細情報
 */
async function logActivity(userId, actionType, options = {}) {
    try {
        const details = options.details || {};
        if (options.isInternal) {
            details.is_internal = true;
        }

        const logData = {
            user_id: userId,
            action_type: actionType,
            amount: options.amount || null,
            badge_id: options.badgeId || null,
            target_user_id: options.targetUserId || null,
            match_id: options.matchId || null,
            details: details
        };

        const { error } = await supabaseClient
            .from('activity_logs')
            .insert([logData]);

        if (error) {
            console.error('Activity log error [Supabase]:', error.message, 'Data:', logData);
        }

    } catch (err) {
        console.error('Failed to log activity:', err);
    }
}

/**
 * 総資産（total_assets）を加算する（収入時のみ呼び出す）
 * @param {string} userId - ユーザーID
 * @param {number} amount - 加算する金額
 */
async function addToTotalAssets(userId, amount) {
    if (amount <= 0) return;

    try {
        const { data: profile, error: fetchError } = await supabaseClient
            .from('profiles')
            .select('total_assets')
            .eq('discord_user_id', userId)
            .maybeSingle();

        if (fetchError) {
            console.error('Fetch total_assets error:', fetchError);
            return;
        }

        const currentTotal = profile?.total_assets || 0;
        const { error: updateError } = await supabaseClient
            .from('profiles')
            .update({ total_assets: currentTotal + amount })
            .eq('discord_user_id', userId);

        if (updateError) {
            console.error('Update total_assets error:', updateError);
        }
    } catch (err) {
        console.error('Failed to update total_assets:', err);
    }
}

/**
 * JSTで今日の0時を取得（日本時間の0時にリセットするための基準値）
 * @returns {Date} JSTの当日0時を指す Date オブジェクト
 */
function getJSTMidnight() {
    const now = new Date();
    // 日本時間での「YYYY-MM-DD」を取得（en-CAロケールは YYYY-MM-DD 形式を返すため利用）
    const jstDate = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Tokyo' });
    // その日付の 00:00:00 JST (+09:00) のインスタンスを作成
    return new Date(`${jstDate}T00:00:00+09:00`);
}

/**
 * 今日（JST）既におみくじを実行したかどうかをチェック
 * @param {string} lastOmikujiAt - 最後のおみくじ実行時刻（ISO文字列）
 * @returns {boolean} 今日既に実行済みならtrue
 */
function hasDrawnOmikujiToday(lastOmikujiAt) {
    if (!lastOmikujiAt) return false;

    const lastDraw = new Date(lastOmikujiAt);
    const todayMidnight = getJSTMidnight();

    return lastDraw >= todayMidnight;
}

/**
 * レアリティ名からCSSクラスを取得（共通）
 */
function getRarityClass(rarityName) {
    if (!rarityName) return '';

    // マッピング定義（順序重要）
    const mappings = [
        { key: '測定不能', class: 'rarity-ex' },
        { key: '超越', class: 'rarity-transcend' },
        { key: '神話', class: 'rarity-mythic' },
        { key: '幻想', class: 'rarity-fantasy' },
        { key: '伝説', class: 'rarity-legend' },
        { key: '英雄', class: 'rarity-hero' },
        { key: '神秘', class: 'rarity-mystic' },
        { key: '秘宝', class: 'rarity-treasure' },
        { key: '国宝', class: 'rarity-national' },
        { key: '至高', class: 'rarity-legendary' },
        { key: '絶品', class: 'rarity-epic' },
        { key: '逸品', class: 'rarity-rare' },
        { key: '名品', class: 'rarity-fine' },
        { key: '並品', class: 'rarity-normal' },

        // 英語名互換
        { key: 'Common', class: 'rarity-normal' },
        { key: 'Uncommon', class: 'rarity-fine' },
        { key: 'Rare', class: 'rarity-rare' },
        { key: 'Epic', class: 'rarity-epic' },
        { key: 'Legendary', class: 'rarity-legendary' },
        { key: 'Mythic', class: 'rarity-mythic' },
        { key: 'Divine', class: 'rarity-mythic' },
        { key: 'Celestial', class: 'rarity-transcend' },
        { key: 'Eternal', class: 'rarity-transcend' },
        { key: 'Cosmic', class: 'rarity-ex' }
    ];

    for (const m of mappings) {
        if (rarityName.includes(m.key)) {
            return m.class;
        }
    }

    return '';
}


