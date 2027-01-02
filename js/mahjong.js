let allRecords = [];
let allProfiles = []; // プロフィール情報（アイコン付き）
let currentTournament = '第三回麻雀大会'; // 初期表示は第三回
let currentMainFilter = 'team'; // チーム戦をデフォルト
let currentSubFilter = 'total_points';  // 合計得点, 平均スコア, 最大スコア, etc.

document.addEventListener('DOMContentLoaded', () => {
    fetchData();
});


async function fetchData() {
    try {
        // 第二回麻雀大会のデータを取得（match_resultsテーブル）
        // Supabaseのデフォルト1000件制限を回避するため、すべてのデータを明示的に取得
        let allCurrentData = [];
        let page = 0;
        const pageSize = 1000;

        while (true) {
            const { data, error } = await supabaseClient
                .from('match_results')
                .select('*')
                .range(page * pageSize, (page + 1) * pageSize - 1);

            if (error) throw error;
            if (!data || data.length === 0) break;

            allCurrentData = allCurrentData.concat(data);

            // データが pageSize より少なければ、これが最後のページ
            if (data.length < pageSize) break;
            page++;
        }

        console.log('✅ match_results取得完了:', allCurrentData.length, '件');

        // 第一回麻雀大会のデータを取得（tournament_player_stats_snapshotテーブル）
        const { data: legacyData, error: legacyError } = await supabaseClient
            .from('tournament_player_stats_snapshot')
            .select('*');

        if (legacyError) {
            console.warn('過去データの取得に失敗:', legacyError);
        }

        // 新データにも tournament_type を保障（初期データ等で抜けている場合のため）
        const taggedCurrentData = (allCurrentData || []).map(r => ({
            ...r,
            tournament_type: r.tournament_type || '第三回麻雀大会'
        }));

        // 過去データに tournament_type を付与（タグ付けされていない場合）
        // また、discord_user_idに含まれる改行コードを除去
        const taggedLegacyData = (legacyData || []).map(r => ({
            ...r,
            tournament_type: r.tournament_type || '第一回麻雀大会',
            discord_user_id: r.discord_user_id ? r.discord_user_id.trim() : null
        }));

        // 両方のデータを結合
        allRecords = [...taggedCurrentData, ...taggedLegacyData];

        console.log('📊 取得したレコード数:', allRecords.length);
        console.log('第二回・第三回（match_results）:', taggedCurrentData.length);
        console.log('第一回（tournament_player_stats_snapshot）:', taggedLegacyData.length);

        renderTournamentButtons();

        // 全プロフィール取得（アイコン・バッジ用）
        const { data: profiles, error: pError } = await supabaseClient
            .from('profiles')
            .select('*, is_hidden, badges!equipped_badge_id(image_url, name), badges_right:badges!equipped_badge_id_right(image_url, name)');
        const visibleProfiles = (profiles || []).filter(p => !p.is_hidden);
        if (!pError && visibleProfiles.length > 0) {
            allProfiles = visibleProfiles;
        } else {
            // 背景：profilesが空（まだ誰もログインして同期してない）場合
            // match_results から過去の名前を拾って仮のリストを作る
            const names = Array.from(new Set(allRecords.map(r => r.account_name)));
            allProfiles = names.map(n => ({ account_name: n, avatar_url: '' }));
        }

        // ミュータント情報を取得
        const { data: userBadges } = await supabaseClient
            .from('user_badges_new')
            .select('user_id, badge_id')
            .eq('is_mutant', true);

        window.userMutantMap = {}; // global cache
        (userBadges || []).forEach(ub => {
            window.userMutantMap[`${ub.user_id}_${ub.badge_id}`] = true;
        });

        // チーム情報取得（ロゴ用）
        const { data: teamsData } = await supabaseClient
            .from('teams')
            .select('id, team_name, logo_badge:badges!logo_badge_id(image_url)');

        // チームはIDで区別する（同名チームがありうるため）
        window.teamLogoMap = {};
        window.teamNameMap = {};
        if (teamsData) {
            teamsData.forEach(t => {
                window.teamNameMap[t.id] = t.team_name;
                if (t.logo_badge && t.logo_badge.image_url) {
                    window.teamLogoMap[t.id] = t.logo_badge.image_url;
                }
            });
        }


        renderMainFilters();

        // URLパラメータの処理
        const params = new URLSearchParams(window.location.search);
        const t = params.get('tournament');
        const m = params.get('main');
        const s_filter = params.get('sub');

        if (t) currentTournament = t;
        if (m) currentMainFilter = m;
        if (s_filter) currentSubFilter = s_filter;

        if (t || m || s_filter) {
            renderTournamentButtons();
            renderMainFilters();
        }

        showRanking(); // 初期表示

        const loadingScreen = document.getElementById('loading-screen');
        if (loadingScreen) loadingScreen.style.display = 'none';

        // アンカーへのスクロール処理
        const hash = window.location.hash;
        if (hash.startsWith('#rank-player-')) {
            setTimeout(() => {
                const target = document.querySelector(hash);
                if (target) {
                    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    target.classList.add('highlight-row');
                    setTimeout(() => target.classList.remove('highlight-row'), 3000);
                }
            }, 500);
        }
    } catch (err) {
        console.error('データ取得エラー:', err);
        const loadingScreen = document.getElementById('loading-screen');
        if (loadingScreen) loadingScreen.style.display = 'none';
    }
}

// 大会フィルターボタンを動的に生成
function renderTournamentButtons() {
    const container = document.getElementById('tournament-filter-container');
    if (!container) return;

    // ユニークな大会名を取得。順序を制御したい場合は手動で定義するか、日付等でソートする
    const tournaments = ['第三回麻雀大会', '第二回麻雀大会', '第一回麻雀大会']; // 明示的に並びを固定
    // もしデータから自動取得する場合は:
    // const types = [...new Set(allRecords.map(r => r.tournament_type))].filter(t => t);

    let html = '<div class="btn-group" role="group">';

    // 大会ごとのボタン
    tournaments.forEach(t => {
        const isActive = currentTournament === t;
        const label = t.replace('麻雀大会', ''); // 短く表示
        html += `<button type="button" class="btn ${isActive ? 'btn-primary' : 'btn-outline-primary'}" onclick="setTournament('${t}')">${label}</button>`;
    });

    // 全シーズンボタン
    const isAllActive = currentTournament === 'all';
    html += `<button type="button" class="btn ${isAllActive ? 'btn-primary' : 'btn-outline-primary'}" onclick="setTournament('all')">全シーズン</button>`;

    html += '</div>';
    container.innerHTML = html;
}

// メインフィルターを動的に生成
function renderMainFilters() {
    const container = document.getElementById('main-filter-container');
    if (!container) return;

    let filters = [];
    if (currentTournament === 'all') {
        // 全シーズンは期間内／期間外で分けて表示
        filters = [
            { id: 'all_everything', label: 'すべて' },
            { id: 'all_in', label: 'すべて期間内' },
            { id: 'all_out', label: 'すべて期間外' },
            { id: 'yonma_all', label: '四麻すべて' },
            { id: 'yonma_in', label: '四麻期間内' },
            { id: 'yonma_out', label: '四麻期間外' },
            { id: 'sanma_all', label: '三麻すべて' },
            { id: 'sanma_in', label: '三麻期間内' },
            { id: 'sanma_out', label: '三麻期間外' }
        ];
        if (!filters.some(f => f.id === currentMainFilter)) {
            currentMainFilter = 'all_everything';
        }
    } else if (currentTournament === '第一回麻雀大会' || currentTournament === '第三回麻雀大会') {
        // 三麻なし
        filters = [
            { id: 'team', label: 'チーム戦' },
            { id: 'individual_yonma', label: '個人戦（四麻）' }
        ];
        if (currentMainFilter !== 'team' && currentMainFilter !== 'individual_yonma') {
            currentMainFilter = 'individual_yonma';
        }
    } else {
        filters = [
            { id: 'team', label: 'チーム戦' },
            { id: 'individual_yonma', label: '個人戦（四麻）' },
            { id: 'individual_sanma', label: '個人戦（三麻）' }
        ];
    }

    let html = '';
    filters.forEach(f => {
        const isActive = currentMainFilter === f.id;
        html += `<button class="btn ${isActive ? 'btn-success' : 'btn-outline-success'}" onclick="updateMainFilter('${f.id}')">${f.label}</button>`;
    });
    container.innerHTML = html;
}

// 大会切り替え
function setTournament(type) {
    currentTournament = type;

    // タイトルの更新
    const seasonTitle = document.getElementById('season-title');
    const pageMainTitle = document.getElementById('page-main-title');

    if (type === 'all') {
        seasonTitle.textContent = '🀄 全シーズン記録';
        pageMainTitle.textContent = '🀄 歴代ランキング';
    } else {
        seasonTitle.textContent = `🀄 ${type}`;
        pageMainTitle.textContent = '🀄 麻雀ランキング';
    }

    renderTournamentButtons();
    renderMainFilters(); // メインフィルターを再生成
    showRanking();
}

function updateMainFilter(type) {
    currentMainFilter = type;
    renderMainFilters(); // ボタンの状態更新
    showRanking();
}

function updateSubFilter(type) {
    currentSubFilter = type;
    showRanking();
}

// チームカードクリックでメンバー内訳を開閉
function toggleTeamMembers(cardEl) {
    cardEl.classList.toggle('open');
}

// スクロールで現れるフェードインアニメーション
function applyScrollAnim(els, stagger = 20) {
    const obs = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (!entry.isIntersecting) return;
            const t = entry.target;
            setTimeout(() => {
                t.classList.remove('scroll-hidden');
                t.classList.add('scroll-visible');
            }, Number(t.dataset.delay) || 0);
            obs.unobserve(t);
        });
    }, { threshold: 0.05 });
    Array.from(els).forEach((el, i) => {
        el.classList.add('scroll-hidden');
        el.dataset.delay = i * stagger;
        obs.observe(el);
    });
}

// ランキング切り替え
function showRanking() {
    const category = currentMainFilter;
    const isTeamCategory = category === 'team';
    const isFirstTournament = currentTournament === '第一回麻雀大会';

    const setOptionHidden = (value, hidden) => {
        const opt = document.querySelector(`#sub-filter-select option[value="${value}"]`);
        if (opt) opt.hidden = hidden;
    };

    // 第一回は raw_points を保持していないため得点系の指標が算出不可（収支データもない）
    ['total_points', 'avg_points', 'max_points', 'betting_money', 'betting_chip'].forEach(key => setOptionHidden(key, isFirstTournament));
    if (isFirstTournament && ['total_points', 'avg_points', 'max_points', 'betting_money', 'betting_chip'].includes(currentSubFilter)) {
        currentSubFilter = 'all';
    }

    const type = currentSubFilter;
    const title = document.getElementById('ranking-title');

    // セレクトの表示値を同期
    const subSelect = document.getElementById('sub-filter-select');
    if (subSelect) subSelect.value = type;

    // 個人戦／チーム戦でビューを切り替え
    const viewIndividual = document.getElementById('view-individual');
    const viewTeam = document.getElementById('view-team');
    if (viewIndividual) viewIndividual.style.display = isTeamCategory ? 'none' : '';
    if (viewTeam) viewTeam.style.display = isTeamCategory ? '' : 'none';

    // 大会フィルタリング
    let seasonFiltered = allRecords;
    if (currentTournament !== 'all') {
        seasonFiltered = allRecords.filter(r => r.tournament_type === currentTournament);
    }

    // レコード抽出ロジック
    let filtered = seasonFiltered;
    let groupKey = 'account_name';

    if (category === 'team') {
        title.textContent = 'チーム戦ランキング';
        filtered = seasonFiltered.filter(r => {
            if (r.tournament_type === '第一回麻雀大会') return !!r.team_name;
            return r.match_mode === 'チーム戦' && r.team_name;
        });
        groupKey = 'team_name';
    } else if (category === 'individual_yonma') {
        title.textContent = '個人戦（四麻）ランキング';
        filtered = seasonFiltered.filter(r => {
            // チーム戦の成績も、各プレイヤー個人の成績として個人戦ランキングに反映する
            if (r.tournament_type === '第一回麻雀大会') return true; // 第一回は四麻扱い
            return r.mahjong_mode === '四麻';
        });
    } else if (category === 'individual_sanma') {
        title.textContent = '個人戦（三麻）ランキング';
        filtered = seasonFiltered.filter(r => {
            // チーム戦の成績も、各プレイヤー個人の成績として個人戦ランキングに反映する
            if (r.tournament_type === '第一回麻雀大会') return false; // 第一回に三麻はない
            return r.mahjong_mode === '三麻';
        });
    } else if (category === 'all_everything') {
        title.textContent = '個人戦（全期間・全モード）ランキング';
        filtered = seasonFiltered;
    } else if (category === 'all_in') {
        title.textContent = '個人戦（期間内）ランキング';
        filtered = seasonFiltered.filter(r => r.tournament_type !== '期間外');
    } else if (category === 'all_out') {
        title.textContent = '個人戦（期間外）ランキング';
        filtered = seasonFiltered.filter(r => r.tournament_type === '期間外');
    } else if (category === 'yonma_all') {
        title.textContent = '個人戦（四麻・全期間）ランキング';
        filtered = seasonFiltered.filter(r => {
            if (r.tournament_type === '第一回麻雀大会') return true; // 第一回は四麻扱い
            return r.mahjong_mode === '四麻';
        });
    } else if (category === 'yonma_in') {
        title.textContent = '個人戦（四麻・期間内）ランキング';
        filtered = seasonFiltered.filter(r => {
            if (r.tournament_type === '期間外') return false;
            if (r.tournament_type === '第一回麻雀大会') return true; // 第一回は四麻扱い
            return r.mahjong_mode === '四麻';
        });
    } else if (category === 'yonma_out') {
        title.textContent = '個人戦（四麻・期間外）ランキング';
        filtered = seasonFiltered.filter(r => r.tournament_type === '期間外' && r.mahjong_mode === '四麻');
    } else if (category === 'sanma_all') {
        title.textContent = '個人戦（三麻・全期間）ランキング';
        filtered = seasonFiltered.filter(r => {
            if (r.tournament_type === '第一回麻雀大会') return false; // 第一回に三麻はない
            return r.mahjong_mode === '三麻';
        });
    } else if (category === 'sanma_in') {
        title.textContent = '個人戦（三麻・期間内）ランキング';
        filtered = seasonFiltered.filter(r => {
            if (r.tournament_type === '期間外') return false;
            if (r.tournament_type === '第一回麻雀大会') return false; // 第一回に三麻はない
            return r.mahjong_mode === '三麻';
        });
    } else if (category === 'sanma_out') {
        title.textContent = '個人戦（三麻・期間外）ランキング';
        filtered = seasonFiltered.filter(r => r.tournament_type === '期間外' && r.mahjong_mode === '三麻');
    } else {
        // デフォルト: 個人戦（四麻）
        title.textContent = '個人戦（四麻）ランキング';
        filtered = seasonFiltered.filter(r => {
            if (r.tournament_type === '第一回麻雀大会') return true;
            return r.mahjong_mode === '四麻';
        });
    }

    const subTitleMap = {
        'all': '合計スコア', 'total_points': '合計得点',
        'avg_score': '平均スコア', 'max_score': '最大スコア',
        'avg_points': '平均得点', 'max_points': '最大得点',
        'match_count': '試合数', 'win': '和了率', 'deal': '放銃率',
        'skill': 'バランス雀力', 'avg_rank': '平均順位', 'top': 'トップ率', 'avoid': 'ラス回避',
        'betting_money': '収支（マネー）', 'betting_chip': '収支（チップ）'
    };
    const currentStatLabel = document.getElementById('current-stat-label');
    if (currentStatLabel) currentStatLabel.textContent = `📊 ${subTitleMap[type] || '合計スコア'}`;

    // 第三回（チーム戦・個人戦共通）の合計得点は本大会の正式な順位決定指標なので、その旨がわかるバッジを表示
    const mainRankingBadge = document.getElementById('main-ranking-badge');
    if (mainRankingBadge) {
        mainRankingBadge.style.display = (currentTournament === '第三回麻雀大会' && type === 'total_points') ? '' : 'none';
    }

    // 圏外セクションの表示制御
    const rankOutSection = document.getElementById('rank-out-section');
    const targetTypes = ['avg_score', 'max_score', 'avg_points', 'max_points', 'deal', 'win', 'skill', 'avg_rank', 'top', 'avoid'];
    if (rankOutSection) {
        rankOutSection.style.display = targetTypes.includes(type) ? 'block' : 'none';
    }

    console.log(`🎯 ランキングタイプ: ${type}, 大会: ${currentTournament}`);
    renderRanking(filtered, groupKey, type);
}

// チーム集計キー: team_id があればIDで区別し、ない記録（第一回など）は名前で区別する
function teamKey(r) {
    if (r.team_id) return r.team_id;
    return r.team_name ? `name:${r.team_name}` : null;
}

function teamDisplayName(r) {
    return (r.team_id && window.teamNameMap && window.teamNameMap[r.team_id]) || r.team_name || '';
}

function renderRanking(records, groupKey, type = 'all') {
    // ランキング集計
    const summary = {};
    const summaryOld = {};
    const nowTs = Date.now();

    const ensureSummary = (target, key, r) => {
        if (!target[key]) {
            target[key] = {
                key: key,
                discord_user_id: groupKey === 'team_name' ? null : (r.discord_user_id || null),
                nickname: groupKey === 'team_name' ? teamDisplayName(r) : (r.nickname || r.account_name || key),
                display: groupKey === 'team_name' ? teamDisplayName(r) : key,
                score: 0,
                raw_diff: 0,
                point_count: 0,
                count: 0,
                win: 0,
                deal: 0,
                betting_money: 0,
                betting_chip: 0,
                r1: 0, r2: 0, r3: 0, r4: 0,
                max_score: -Infinity,
                max_points: -Infinity,
                hand_total: 0,
                sanma_count: 0,
                yonma_count: 0,
                sanma_last: 0,
                yonma_last: 0,
                isTeam: (groupKey === 'team_name'),
                members: (groupKey === 'team_name') ? {} : null
            };
        }
        return target[key];
    };

    // final_scoreは常に「スコア」単位（例:74.3）で保存されている
    const normalizeFinalScore = (r) => Number(r.final_score || 0);

    const addRecord = (target, r) => {
        let key;
        if (groupKey === 'team_name') {
            key = teamKey(r);
        } else {
            key = r.discord_user_id;
            if (!key || key === 'null') {
                const playerName = r.nickname || r.account_name;
                const matchedProfile = allProfiles.find(p => p.account_name === playerName);
                if (matchedProfile && matchedProfile.discord_user_id) {
                    key = matchedProfile.discord_user_id;
                } else {
                    key = playerName || 'Unknown';
                }
            }
        }

        if (!key) return;
        const s = ensureSummary(target, key, r);

        if (r.tournament_type === '第一回麻雀大会') {
            // score_total/score_max/final_scoreはいずれも「スコア」単位（例:722, 74.3）で
            // 格納されているため、追加のスケール変換はしない
            s.score += Number(r.score_total || 0);
            s.count += Number(r.matches_played || 0);
            s.r1 += Number(r.rank1_count || 0);
            s.r2 += Number(r.rank2_count || 0);
            s.r3 += Number(r.rank3_count || 0);
            s.r4 += Number(r.rank4_count || 0);
            s.max_score = Math.max(s.max_score, Number(r.score_max || 0));
            s.hand_total += Number(r.hands_played || 0);
            s.win += Number(r.win_count || 0);
            s.deal += Number(r.deal_in_count || 0);
            s.yonma_count += Number(r.matches_played || 0);
            s.yonma_last += Number(r.rank4_count || 0);
        } else {
            const normalizedScore = normalizeFinalScore(r);
            s.score += normalizedScore;
            // 得点: raw_points - 持ち点（ウマ抜きの点数差分）
            if (r.raw_points != null) {
                const distPts = (r.mahjong_mode === '三麻') ? 35000 : 25000;
                const pointDiff = Number(r.raw_points) - distPts;
                s.raw_diff += pointDiff;
                s.point_count += 1;
                s.max_points = Math.max(s.max_points, pointDiff);
            }
            s.count += 1;
            const rk = Number(r.rank);
            if (rk === 1) s.r1++;
            else if (rk === 2) s.r2++;
            else if (rk === 3) s.r3++;
            else if (rk === 4) s.r4++;
            s.max_score = Math.max(s.max_score, normalizedScore);
            s.hand_total += Number(r.hand_count || 0);
            s.win += Number(r.win_count || 0);
            s.deal += Number(r.deal_in_count || 0);
            if (r.betting_amount !== null && r.betting_amount !== undefined) {
                if (r.betting_payment_method === 'チップ') {
                    s.betting_chip += Number(r.betting_amount);
                } else {
                    s.betting_money += Number(r.betting_amount);
                }
            }

            if (r.mahjong_mode === '三麻') {
                s.sanma_count++;
                if (rk === 3) s.sanma_last++;
            } else {
                s.yonma_count++;
                if (rk === 4) s.yonma_last++;
            }
        }

        // チーム戦の場合、所属メンバー個人の内訳も集計（チーム本体と同じ指標が出せるようフィールドを揃える）
        if (groupKey === 'team_name' && r.discord_user_id && r.discord_user_id !== 'null') {
            const memberId = r.discord_user_id;
            if (!s.members[memberId]) {
                s.members[memberId] = {
                    discord_user_id: memberId,
                    nickname: r.nickname || r.account_name || memberId,
                    score: 0,
                    raw_diff: 0,
                    point_count: 0,
                    count: 0,
                    win: 0,
                    deal: 0,
                    betting_money: 0,
                    betting_chip: 0,
                    r1: 0, r2: 0, r3: 0, r4: 0,
                    max_score: -Infinity,
                    max_points: -Infinity,
                    hand_total: 0,
                    sanma_last: 0,
                    yonma_last: 0
                };
            }
            const m = s.members[memberId];
            if (r.tournament_type === '第一回麻雀大会') {
                // score_total/score_max/final_scoreはいずれも「スコア」単位のため、追加のスケール変換はしない
                m.score += Number(r.score_total || 0);
                m.count += Number(r.matches_played || 0);
                m.r1 += Number(r.rank1_count || 0);
                m.r2 += Number(r.rank2_count || 0);
                m.r3 += Number(r.rank3_count || 0);
                m.r4 += Number(r.rank4_count || 0);
                m.max_score = Math.max(m.max_score, Number(r.score_max || 0));
                m.hand_total += Number(r.hands_played || 0);
                m.win += Number(r.win_count || 0);
                m.deal += Number(r.deal_in_count || 0);
                m.yonma_last += Number(r.rank4_count || 0);
            } else {
                const normalizedMemberScore = normalizeFinalScore(r);
                m.score += normalizedMemberScore;
                if (r.raw_points != null) {
                    const distPts = (r.mahjong_mode === '三麻') ? 35000 : 25000;
                    const pointDiff = Number(r.raw_points) - distPts;
                    m.raw_diff += pointDiff;
                    m.point_count += 1;
                    m.max_points = Math.max(m.max_points, pointDiff);
                }
                m.count += 1;
                const rk = Number(r.rank);
                if (rk === 1) m.r1++;
                else if (rk === 2) m.r2++;
                else if (rk === 3) m.r3++;
                else if (rk === 4) m.r4++;
                m.max_score = Math.max(m.max_score, normalizedMemberScore);
                m.hand_total += Number(r.hand_count || 0);
                m.win += Number(r.win_count || 0);
                m.deal += Number(r.deal_in_count || 0);
                if (r.betting_amount !== null && r.betting_amount !== undefined) {
                    if (r.betting_payment_method === 'チップ') {
                        m.betting_chip += Number(r.betting_amount);
                    } else {
                        m.betting_money += Number(r.betting_amount);
                    }
                }
                if (r.mahjong_mode === '三麻') {
                    if (rk === 3) m.sanma_last++;
                } else {
                    if (rk === 4) m.yonma_last++;
                }
            }
        }
    };

    const finalizeSummary = (target) => {
        Object.values(target).forEach(s => {
            s.avg_win = s.hand_total > 0 ? (s.win / s.hand_total * 100) : 0;
            s.avg_deal = s.hand_total > 0 ? (s.deal / s.hand_total * 100) : 0;
            s.top_rate = s.count > 0 ? (s.r1 / s.count) * 100 : 0;
            const lastCount = s.sanma_last + s.yonma_last;
            s.avoid_rate = s.count > 0 ? (1 - (lastCount / s.count)) * 100 : 0;
            s.avg_rank = s.count > 0 ? (1 * s.r1 + 2 * s.r2 + 3 * s.r3 + 4 * s.r4) / s.count : 0;
            s.avg_score = s.count > 0 ? s.score / s.count : 0;
            if (s.max_score === -Infinity) s.max_score = 0;
            s.avg_points = s.point_count > 0 ? s.raw_diff / s.point_count : 0;
            if (s.max_points === -Infinity) s.max_points = 0;
            s.skill = s.hand_total > 0 ? ((s.win - s.deal) / s.hand_total * 100) : 0;
        });
    };

    const isRecent = (r) => {
        if (!r.event_datetime) return false;
        const ts = new Date(r.event_datetime).getTime();
        if (Number.isNaN(ts)) return false;
        return (nowTs - ts) < (24 * 60 * 60 * 1000);
    };
    records.forEach(r => {
        addRecord(summary, r);
        if (!isRecent(r)) {
            addRecord(summaryOld, r);
        }
    });

    finalizeSummary(summary);
    finalizeSummary(summaryOld);
    Object.values(summary).forEach(s => { if (s.members) finalizeSummary(s.members); });
    Object.values(summaryOld).forEach(s => { if (s.members) finalizeSummary(s.members); });

    const getStatValueNum = (s, kind) => {
        if (!s) return 0;
        if (kind === 'win') return s.avg_win;
        if (kind === 'deal') return s.avg_deal;
        if (kind === 'top') return s.top_rate;
        if (kind === 'avoid') return s.avoid_rate;
        if (kind === 'avg_rank') return s.avg_rank;
        if (kind === 'max_score') return s.max_score;
        if (kind === 'avg_score') return s.avg_score;
        if (kind === 'max_points') return s.max_points;
        if (kind === 'avg_points') return s.avg_points;
        if (kind === 'match_count') return s.count;
        if (kind === 'skill') return s.skill;
        if (kind === 'total_points') return s.raw_diff;
        if (kind === 'betting_money') return s.betting_money;
        if (kind === 'betting_chip') return s.betting_chip;
        return s.score;
    };

    const formatDelta = (value, kind) => {
        const sign = value > 0 ? '+' : '';
        if (kind === 'win' || kind === 'deal' || kind === 'top' || kind === 'avoid' || kind === 'skill') {
            const rounded = Number(value.toFixed(1));
            if (rounded === 0) return { text: '―', cls: 'delta-zero', color: '#6c757d' };
            if (kind === 'deal') {
                return { text: `${sign}${rounded.toFixed(1)}%`, cls: value < 0 ? 'delta-pos' : 'delta-neg', color: value < 0 ? '#0d6efd' : '#dc3545' };
            }
            return { text: `${sign}${rounded.toFixed(1)}%`, cls: value > 0 ? 'delta-pos' : 'delta-neg', color: value > 0 ? '#0d6efd' : '#dc3545' };
        }
        if (kind === 'avg_rank') {
            const rounded = Number(value.toFixed(2));
            if (rounded === 0) return { text: '―', cls: 'delta-zero', color: '#6c757d' };
            return { text: `${sign}${rounded.toFixed(2)}`, cls: value > 0 ? 'delta-pos' : 'delta-neg', color: value > 0 ? '#0d6efd' : '#dc3545' };
        }
        if (kind === 'avg_score' || kind === 'max_score' || kind === 'all') {
            // final_score/score_totalはすでに「スコア」単位で格納されているため、そのまま小数点1桁で表示
            const rounded = Number(value.toFixed(1));
            if (rounded === 0) return { text: '―', cls: 'delta-zero', color: '#6c757d' };
            return { text: `${sign}${rounded.toFixed(1)}`, cls: value > 0 ? 'delta-pos' : 'delta-neg', color: value > 0 ? '#0d6efd' : '#dc3545' };
        }
        if (kind === 'avg_points' || kind === 'max_points' || kind === 'total_points' || kind === 'betting_money' || kind === 'betting_chip') {
            // 得点（点数）・収支は小数点なし
            const rounded = Math.round(value);
            if (rounded === 0) return { text: '―', cls: 'delta-zero', color: '#6c757d' };
            return { text: `${sign}${rounded.toLocaleString()}`, cls: value > 0 ? 'delta-pos' : 'delta-neg', color: value > 0 ? '#0d6efd' : '#dc3545' };
        }
        const rounded = Math.round(value);
        if (rounded === 0) return { text: '―', cls: 'delta-zero', color: '#6c757d' };
        return { text: `${sign}${rounded.toLocaleString()}`, cls: value > 0 ? 'delta-pos' : 'delta-neg', color: value > 0 ? '#0d6efd' : '#dc3545' };
    };

    // ソート
    const targetTypes = ['avg_score', 'max_score', 'avg_points', 'max_points', 'deal', 'win', 'skill', 'avg_rank', 'top', 'avoid'];
    const isTargetType = targetTypes.includes(type);

    const compareByType = (a, b, kind) => {
        if (kind === 'win') return b.avg_win - a.avg_win;
        if (kind === 'deal') return a.avg_deal - b.avg_deal;
        if (kind === 'top') return b.top_rate - a.top_rate;
        if (kind === 'avoid') return b.avoid_rate - a.avoid_rate;
        if (kind === 'avg_rank') return (a.avg_rank || 4) - (b.avg_rank || 4);
        if (kind === 'max_score') return b.max_score - a.max_score;
        if (kind === 'avg_score') return b.avg_score - a.avg_score;
        if (kind === 'max_points') return b.max_points - a.max_points;
        if (kind === 'avg_points') return b.avg_points - a.avg_points;
        if (kind === 'match_count') return b.count - a.count;
        if (kind === 'skill') return b.skill - a.skill;
        if (kind === 'total_points') return b.raw_diff - a.raw_diff;
        if (kind === 'betting_money') return b.betting_money - a.betting_money;
        if (kind === 'betting_chip') return b.betting_chip - a.betting_chip;
        return b.score - a.score;
    };

    let baseList = Object.values(summary);
    if (type === 'betting_money') baseList = baseList.filter(s => s.betting_money !== 0);
    if (type === 'betting_chip') baseList = baseList.filter(s => s.betting_chip !== 0);
    const fullSortedList = baseList.sort((a, b) => compareByType(a, b, type));

    // ランク内と圏外に分離
    let rankedPlayers = [];
    let rankOutPlayers = [];

    if (isTargetType) {
        const minGames = currentTournament === 'all' ? 100 : 10;
        rankedPlayers = fullSortedList.filter(s => s.count >= minGames);
        rankOutPlayers = fullSortedList.filter(s => s.count < minGames);

        // ランク外セクションのラベルを更新
        const rankOutLabel = document.querySelector('#rank-out-section .ms-2');
        if (rankOutLabel) rankOutLabel.textContent = `記録対象外 (${minGames}試合未満)`;
        const rankOutNote = document.querySelector('#rank-out-section .text-muted.small');
        if (rankOutNote) rankOutNote.textContent = `※規定試合数（${minGames}試合）に満たないため、ランキング集計から除外されています。`;
    } else {
        rankedPlayers = fullSortedList;
    }

    const podiumContainer = document.getElementById('ranking-podium');
    const rankingList = document.getElementById('ranking-list');
    const restLabel = document.getElementById('rest-label');
    const teamCardList = document.getElementById('team-card-list');
    const rankOutList = document.getElementById('rank-out-list');
    const rankOutTeamList = document.getElementById('rank-out-team-list');
    const isTeamGroup = (groupKey === 'team_name');

    // チームのメンバー内訳HTML（クリックで開閉する部分）
    const memberStatLabelMap = {
        'all': 'スコア', 'total_points': '得点',
        'avg_score': '平均スコア', 'max_score': '最大スコア',
        'avg_points': '平均得点', 'max_points': '最大得点',
        'match_count': '試合数', 'win': '和了率', 'deal': '放銃率',
        'skill': 'バランス雀力', 'avg_rank': '平均順位', 'top': 'トップ率', 'avoid': 'ラス回避',
        'betting_money': '収支（マネー）', 'betting_chip': '収支（チップ）'
    };
    const signedStatTypes = ['all', 'avg_score', 'max_score', 'total_points', 'avg_points', 'max_points', 'betting_money', 'betting_chip'];

    // チームの指標（スコア/得点/和了率など）を切り替えると、メンバー内訳の表示・並び順も連動する
    const renderTeamMemberRows = (s, type) => {
        if (!s.isTeam || !s.members) return '';
        const members = Object.values(s.members).sort((a, b) => compareByType(a, b, type));
        if (members.length === 0) {
            return '<div class="team-member-empty">記録なし</div>';
        }
        const label = memberStatLabelMap[type] || 'スコア';
        return members.map(m => {
            const profile = allProfiles.find(p => p.discord_user_id === m.discord_user_id);
            const displayName = profile?.account_name || m.nickname || 'Unknown';
            const avatarUrl = profile?.avatar_url || '';
            const linkUrl = `../mypage/index.html?user=${m.discord_user_id}`;
            const statValue = formatStatValue(m, type);
            const statCls = signedStatTypes.includes(type)
                ? (getStatValueNum(m, type) >= 0 ? 'delta-pos' : 'delta-neg')
                : '';
            const countLabel = type === 'match_count' ? `${m.hand_total}局` : `${m.count}試合`;
            const avatarHtml = avatarUrl
                ? `<img src="${avatarUrl}" class="team-member-avatar" alt="${displayName}">`
                : `<img src="https://cdn.discordapp.com/embed/avatars/0.png" class="team-member-avatar" alt="${displayName}">`;
            return `
                <div class="team-member-row">
                    <a href="${linkUrl}" class="team-member-link">
                        ${avatarHtml}
                        <span class="team-member-name">${displayName}</span>
                    </a>
                    <span class="team-member-stat">
                        <span class="tms-label">${label}</span>
                        <span class="tms-value ${statCls}">${statValue}</span>
                        <span class="tms-count">／ ${countLabel}</span>
                    </span>
                </div>`;
        }).join('');
    };

    // 指標値の文字列フォーマット（スコアは1000点=1.0換算、得点は整数＋カンマ）
    const formatStatValue = (s, type) => {
        if (type === 'win') return `${s.avg_win.toFixed(1)}%`;
        if (type === 'deal') return `${s.avg_deal.toFixed(1)}%`;
        if (type === 'avg_rank') return `${s.avg_rank.toFixed(2)}`;
        if (type === 'top') return `${s.top_rate.toFixed(1)}%`;
        if (type === 'avoid') return `${s.avoid_rate.toFixed(1)}%`;
        if (type === 'skill') return `${(s.skill > 0 ? '+' : '') + s.skill.toFixed(1)}%`;
        if (type === 'max_score') { const v = s.max_score; return `${(v > 0 ? '+' : '') + v.toFixed(1)}`; }
        if (type === 'avg_score') { const v = s.avg_score; return `${(v > 0 ? '+' : '') + v.toFixed(1)}`; }
        if (type === 'max_points') { const v = Math.round(s.max_points); return `${(v > 0 ? '+' : '') + v.toLocaleString()}`; }
        if (type === 'avg_points') { const v = Math.round(s.avg_points); return `${(v > 0 ? '+' : '') + v.toLocaleString()}`; }
        if (type === 'match_count') return `${s.count}`;
        if (type === 'total_points') return `${(s.raw_diff > 0 ? '+' : '') + s.raw_diff.toLocaleString()}`;
        if (type === 'betting_money') return `${(s.betting_money > 0 ? '+' : '') + s.betting_money.toLocaleString()}`;
        if (type === 'betting_chip') return `${(s.betting_chip > 0 ? '+' : '') + s.betting_chip.toLocaleString()}`;
        const v = s.score;
        return `${(v > 0 ? '+' : '') + v.toFixed(1)}`;
    };

    // プロフィール・バッジ取得（個人のみ）
    const resolveProfile = (s) => {
        let profile = null;
        if (s.discord_user_id) {
            profile = allProfiles.find(p => p.discord_user_id === s.discord_user_id);
        }
        if (!profile) {
            profile = allProfiles.find(p => p.account_name === (s.nickname || s.account_name));
        }
        let displayName = s.nickname || s.account_name || 'Unknown';
        let avatarUrl = '';
        let canLink = false;
        if (profile) {
            displayName = profile.account_name;
            avatarUrl = profile.avatar_url;
            if (profile.discord_user_id) {
                canLink = true;
                s.discord_user_id = profile.discord_user_id;
            }
        }
        let badgeHtmlLeft = '';
        let badgeHtmlRight = '';
        const badge = profile?.badges;
        const badgeRight = profile?.badges_right;
        if (badge) {
            const isMutant = window.userMutantMap?.[`${profile.discord_user_id}_${profile.equipped_badge_id}`];
            badgeHtmlLeft = `
                <div class="mutant-badge-container mini ${isMutant ? 'active' : ''}">
                    <img src="${badge.image_url}" title="${badge.name}" style="width:22px;height:22px;object-fit:contain;border-radius:4px;">
                    ${MutantBadge.renderShine(isMutant)}
                </div>`;
        }
        if (badgeRight) {
            const isMutant = window.userMutantMap?.[`${profile.discord_user_id}_${profile.equipped_badge_id_right}`];
            badgeHtmlRight = `
                <div class="mutant-badge-container mini ${isMutant ? 'active' : ''}">
                    <img src="${badgeRight.image_url}" title="${badgeRight.name}" style="width:22px;height:22px;object-fit:contain;border-radius:4px;">
                    ${MutantBadge.renderShine(isMutant)}
                </div>`;
        }
        return { displayName, avatarUrl, canLink, badgeHtmlLeft, badgeHtmlRight };
    };

    // 個人戦：表彰台カード（上位3）
    const renderPodiumCard = (s, rank, type) => {
        const rankClass = rank === 1 ? 'podium-first' : (rank === 2 ? 'podium-second' : 'podium-third');
        const crown = rank === 1 ? '<div class="podium-crown">👑</div>' : '';
        const { displayName, avatarUrl, canLink, badgeHtmlLeft, badgeHtmlRight } = resolveProfile(s);

        const statValue = formatStatValue(s, type);
        const statLabel = (document.getElementById('current-stat-label')?.textContent || '').replace('📊 ', '') || '合計スコア';
        const linkUrl = canLink ? `../mypage/index.html?user=${s.discord_user_id}` : '#';
        const linkClass = canLink ? '' : 'pe-none text-dark';
        const deltaValue = getStatValueNum(s, type) - getStatValueNum(summaryOld[s.key], type);
        const delta = formatDelta(deltaValue, type);
        const anchorId = `rank-player-${s.discord_user_id || 'unknown'}`;

        return `
            <div class="col-12" id="${anchorId}">
                <div class="podium-card ${rankClass}">
                    <div class="podium-card-left">
                        <div class="podium-rank-box">
                            ${crown}
                            <div class="podium-rank">${rank}</div>
                        </div>
                        <a href="${linkUrl}" class="text-decoration-none podium-player-info ${linkClass}">
                            <div class="podium-avatar-wrapper">
                                <div style="width: 64px; height: 64px;" class="flex-shrink-0 d-flex align-items-center justify-content-center">
                                    ${avatarUrl
                ? `<img src="${avatarUrl}" alt="${displayName}" class="podium-avatar">`
                : `<img src="https://cdn.discordapp.com/embed/avatars/0.png" class="podium-avatar">`}
                                </div>
                            </div>
                            <div class="podium-identity-row">
                                ${badgeHtmlLeft}
                                <div class="podium-name ${canLink ? 'hover-underline' : ''}">${displayName}</div>
                                ${badgeHtmlRight}
                            </div>
                        </a>
                    </div>
                    <div class="podium-card-right">
                        <div class="podium-stat-grid">
                            <div class="podium-stat-item">
                                <div class="podium-stat-label">${statLabel}</div>
                                <div class="podium-stat-value">${statValue}</div>
                            </div>
                            ${(type === 'max_score' || type === 'max_points') ? '' : `
                            <div class="podium-stat-item">
                                <div class="podium-stat-label">24時間比</div>
                                <div class="podium-stat-value ${delta.cls}" style="color: ${delta.color};">${delta.text}</div>
                            </div>
                            `}
                            <div class="podium-stat-item">
                                <div class="podium-stat-label">${type === 'match_count' ? '局数' : '試合数'}</div>
                                <div class="podium-stat-value podium-match-count">${type === 'match_count' ? s.hand_total : s.count}</div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
    };

    // 個人戦：フラット行（4位以下・圏外）
    const renderRankRow = (s, rank, type) => {
        const { displayName, avatarUrl, canLink, badgeHtmlLeft, badgeHtmlRight } = resolveProfile(s);
        const statValue = formatStatValue(s, type);
        const deltaValue = getStatValueNum(s, type) - getStatValueNum(summaryOld[s.key], type);
        const delta = formatDelta(deltaValue, type);
        const linkUrl = canLink ? `../mypage/index.html?user=${s.discord_user_id}` : '#';
        const linkClass = canLink ? '' : 'pe-none text-dark';
        const anchorId = `rank-player-${s.discord_user_id || 'unknown'}`;
        const avatarSrc = avatarUrl || 'https://cdn.discordapp.com/embed/avatars/0.png';

        return `
            <a href="${linkUrl}" id="${anchorId}" class="rank-row ${linkClass}">
                <span class="rank-no">${rank}</span>
                <img src="${avatarSrc}" class="rank-avatar" alt="${displayName}">
                <div class="rank-info">
                    ${badgeHtmlLeft}
                    <span class="rank-name ${canLink ? 'hover-underline' : ''}">${displayName}</span>
                    ${badgeHtmlRight}
                </div>
                <div class="rank-stat-wrap">
                    <div class="rank-score">${statValue}</div>
                    ${(type === 'max_score' || type === 'max_points') ? '' : `<div class="rank-delta" style="color:${delta.color};">${delta.text}</div>`}
                </div>
                <div class="rank-games">${type === 'match_count' ? s.hand_total : s.count}${type === 'match_count' ? '局' : '試合'}</div>
            </a>
        `;
    };

    // チーム戦：ゲーミーなチームカード（クリックでメンバー内訳展開）
    const renderTeamCard = (s, rank, type) => {
        const rankClass = rank === 1 ? 'r1' : rank === 2 ? 'r2' : rank === 3 ? 'r3' : 'rn';
        const medal = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `<span class="team-rank-no">${rank || '-'}</span>`;
        const teamLogoUrl = window.teamLogoMap && window.teamLogoMap[s.key];
        const statValue = formatStatValue(s, type);
        const deltaValue = getStatValueNum(s, type) - getStatValueNum(summaryOld[s.key], type);
        const delta = formatDelta(deltaValue, type);
        const anchorId = `rank-team-${encodeURIComponent(s.key)}`;

        return `
            <div class="team-card ${rankClass}" id="${anchorId}" onclick="toggleTeamMembers(this)">
                <div class="tc-header">
                    <div class="tc-rankicon">
                        <span class="tc-medal">${medal}</span>
                        ${teamLogoUrl ? `<img src="${teamLogoUrl}" class="tc-icon" alt="${s.display}">` : `<div class="tc-icon-placeholder">🏅</div>`}
                    </div>
                    <div class="tc-info">
                        <div class="tc-name">${s.display}</div>
                        <div class="tc-score-wrap">
                            <div class="tc-score">${statValue}</div>
                            ${(type === 'max_score' || type === 'max_points') ? '' : `<div class="tc-delta" style="color:${delta.color};">${delta.text}</div>`}
                            <div class="tc-games">${type === 'match_count' ? s.hand_total : s.count}${type === 'match_count' ? '局' : '試合'}</div>
                        </div>
                    </div>
                    <span class="team-toggle-arrow">▼</span>
                </div>
                <div class="team-members-panel">${renderTeamMemberRows(s, type)}</div>
            </div>
        `;
    };

    // 圏外の欄は個人戦とチーム戦で共用なので、切り替え前の一覧が残らないよう両方とも空にしてから描く
    if (rankOutList) rankOutList.innerHTML = '';
    if (rankOutTeamList) rankOutTeamList.innerHTML = '';

    if (isTeamGroup) {
        // チーム戦ビュー：全チームをゲーミーなカードで表示
        if (teamCardList) {
            if (rankedPlayers.length === 0) {
                teamCardList.innerHTML = '<div class="text-muted py-4 text-center">該当するデータがありません</div>';
            } else {
                // 決勝卓進出ラインは第三回チーム戦・合計得点のときだけ、4位と5位の間に表示
                const showFinalsLine = currentTournament === '第三回麻雀大会' && type === 'total_points';
                const finalsLineHtml = '<div class="finals-line"><span>🏆 決勝卓進出ライン</span></div>';
                teamCardList.innerHTML = rankedPlayers.map((s, idx) => {
                    const card = renderTeamCard(s, idx + 1, type);
                    return (showFinalsLine && idx === 4) ? finalsLineHtml + card : card;
                }).join('');
                applyScrollAnim(teamCardList.querySelectorAll('.team-card'));
            }
        }
        if (rankOutTeamList) {
            rankOutTeamList.innerHTML = rankOutPlayers.map(s => renderTeamCard(s, null, type)).join('');
            applyScrollAnim(rankOutTeamList.querySelectorAll('.team-card'));
        }
    } else {
        // 個人戦ビュー：上位3は表彰台、4位以下はフラットリスト
        const top3 = rankedPlayers.slice(0, 3);
        const others = rankedPlayers.slice(3);

        if (podiumContainer) {
            podiumContainer.innerHTML = top3.map((s, i) => renderPodiumCard(s, i + 1, type)).join('');
            applyScrollAnim(podiumContainer.querySelectorAll('.col-12'));
        }
        if (restLabel) restLabel.style.display = others.length > 0 ? '' : 'none';
        if (rankingList) {
            rankingList.innerHTML = others.map((s, idx) => renderRankRow(s, idx + 4, type)).join('');
            applyScrollAnim(rankingList.querySelectorAll('.rank-row'));
        }
        if (rankOutList) {
            rankOutList.innerHTML = rankOutPlayers.map(s => renderRankRow(s, '-', type)).join('');
            applyScrollAnim(rankOutList.querySelectorAll('.rank-row'));
        }

        if (rankedPlayers.length === 0) {
            if (podiumContainer) podiumContainer.innerHTML = '';
            if (rankingList) rankingList.innerHTML = '<div class="text-muted py-4 text-center">該当するデータがありません</div>';
            if (restLabel) restLabel.style.display = 'none';
        }
    }
}

