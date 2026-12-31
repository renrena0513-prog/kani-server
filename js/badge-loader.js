/**
 * バッジを選んだときの全画面ローディング。
 * マイページで出した演出を、移動先のバッジ詳細ページの読み込みが終わるまで引き継ぐ。
 */
(function () {
    const KEY = 'badgeLoader';
    const MAX_MS = 10000; // 通信が止まっても画面をふさいだままにしない
    let root = null;
    let timer = 0;

    const CSS = `
    .bl { position: fixed; inset: 0; z-index: 10000; display: grid; place-content: center; justify-items: center; gap: 26px; padding: 24px;
        background: radial-gradient(circle at 50% 42%, #4b3a86 0%, #1c1638 48%, #0b0918 100%);
        color: #fff6dc; opacity: 0; visibility: hidden; transition: opacity .22s, visibility .22s; font-family: 'M PLUS Rounded 1c', sans-serif; }
    .bl.is-on { opacity: 1; visibility: visible; }
    .bl-stage { position: relative; width: 210px; height: 210px; display: grid; place-items: center; perspective: 700px; }
    .bl-stage::before { content: ''; position: absolute; inset: -70px; border-radius: 50%;
        background: repeating-conic-gradient(rgba(255, 217, 120, .2) 0 9deg, transparent 9deg 30deg);
        -webkit-mask: radial-gradient(closest-side, #000 25%, transparent); mask: radial-gradient(closest-side, #000 25%, transparent);
        animation: bl-spin 14s linear infinite; }
    .bl-ring { position: absolute; inset: 0; border-radius: 50%; background: conic-gradient(from 0deg, transparent 15%, #ffd978 70%, #fffbe9);
        -webkit-mask: radial-gradient(closest-side, transparent calc(100% - 6px), #000 calc(100% - 5px)); mask: radial-gradient(closest-side, transparent calc(100% - 6px), #000 calc(100% - 5px));
        animation: bl-spin 1.1s linear infinite; }
    .bl-badge { position: relative; width: 128px; height: 128px; object-fit: contain; filter: drop-shadow(0 10px 22px rgba(0, 0, 0, .6)); animation: bl-flip 2s cubic-bezier(.5, .1, .5, .9) infinite; }
    .bl-star { position: absolute; width: 12px; height: 12px; background: #ffe9a8; clip-path: polygon(50% 0, 60% 40%, 100% 50%, 60% 60%, 50% 100%, 40% 60%, 0 50%, 40% 40%); animation: bl-star 1.6s ease-in-out infinite; }
    .bl-star:nth-of-type(1) { top: 6%; left: 10%; } .bl-star:nth-of-type(2) { top: 14%; right: 2%; width: 18px; height: 18px; animation-delay: .4s; }
    .bl-star:nth-of-type(3) { bottom: 8%; left: 2%; width: 16px; height: 16px; animation-delay: .8s; } .bl-star:nth-of-type(4) { bottom: 4%; right: 14%; animation-delay: 1.2s; }
    .bl-text { text-align: center; }
    .bl-name { font-size: 1.3rem; font-weight: 700; max-width: 80vw; overflow-wrap: anywhere; }
    .bl-status { margin-top: 6px; font-size: .92rem; color: #d9d2f0; }
    .bl.is-done .bl-ring { animation: none; background: #ffd978; }
    .bl.is-done .bl-badge { animation: bl-pop .5s ease-out; }
    @keyframes bl-spin { to { transform: rotate(1turn); } }
    @keyframes bl-flip { 0%, 15% { transform: rotateY(0); } 85%, 100% { transform: rotateY(1turn); } }
    @keyframes bl-star { 0%, 100% { transform: scale(0); opacity: 0; } 50% { transform: scale(1) rotate(90deg); opacity: 1; } }
    @keyframes bl-pop { 0% { transform: scale(.8); } 55% { transform: scale(1.18); } 100% { transform: scale(1); } }
    @media (prefers-reduced-motion: reduce) { .bl *, .bl-stage::before { animation: none !important; } .bl-star { opacity: 1; } }`;

    function build() {
        if (root) return;
        const style = document.createElement('style');
        style.textContent = CSS;
        document.head.append(style);
        root = document.createElement('div');
        root.className = 'bl';
        root.setAttribute('role', 'status');
        root.innerHTML = `<div class="bl-stage"><span class="bl-ring"></span><img class="bl-badge" alt=""><i class="bl-star"></i><i class="bl-star"></i><i class="bl-star"></i><i class="bl-star"></i></div>
            <div class="bl-text"><div class="bl-name"></div><div class="bl-status"></div></div>`;
        document.body.append(root);
    }

    function show({ name = '', image = '', status = '読み込んでいます…' }) {
        build();
        root.classList.remove('is-done');
        const img = root.querySelector('.bl-badge');
        img.hidden = !image;
        if (image) img.src = image;
        root.querySelector('.bl-name').textContent = name;
        root.querySelector('.bl-status').textContent = status;
        void root.offsetWidth; // 作った直後でもフェードインさせる
        root.classList.add('is-on');
        clearTimeout(timer);
        timer = setTimeout(hide, MAX_MS);
    }

    function hide() {
        clearTimeout(timer);
        root?.classList.remove('is-on');
    }

    /** 完了の合図を短く見せてから閉じる */
    async function done(status) {
        if (!root?.classList.contains('is-on')) return;
        root.classList.add('is-done');
        root.querySelector('.bl-status').textContent = status;
        await new Promise(resolve => setTimeout(resolve, 800));
        hide();
    }

    /** バッジ詳細ページへの移動を始めたときに呼ぶ */
    function leave(badge) {
        show(badge);
        try { sessionStorage.setItem(KEY, JSON.stringify({ ...badge, at: Date.now() })); } catch (_) { /* 使えなくても移動はできる */ }
    }

    /** 移動先のページで、続きの演出を出す */
    function resume() {
        try {
            const badge = JSON.parse(sessionStorage.getItem(KEY) || 'null');
            sessionStorage.removeItem(KEY);
            if (badge && Date.now() - badge.at < MAX_MS && String(badge.id) === new URLSearchParams(location.search).get('id')) show(badge);
        } catch (_) { /* 演出だけなので無視してよい */ }
    }

    // ブラウザの「戻る」で戻ったときに、演出が出たまま残らないようにする
    window.addEventListener('pageshow', e => { if (e.persisted) hide(); });

    window.BadgeLoader = { show, hide, done, leave, resume };
})();
