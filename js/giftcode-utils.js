// ギフトコード正規化ユーティリティ
function normalizeGiftCode(input) {
    if (!input) return '';
    let value = String(input).normalize('NFKC');
    value = value.replace(/\s+/g, '');
    value = value.toLowerCase();
    value = value.replace(/[\u30a1-\u30f6]/g, (ch) => {
        return String.fromCharCode(ch.charCodeAt(0) - 0x60);
    });
    return value;
}

// 祈願符・満願符は廃止済み。過去の受け取り履歴を表示するためだけに残している
function formatGiftRewards({ coin = 0, chip = 0, kiganfu = 0, manganfu = 0 }, badgeName, badgeImage) {
    const parts = [];
    if (coin > 0) parts.push(`💵${Number(coin).toLocaleString()}`);
    if (chip > 0) parts.push(`🪙チップ${Number(chip).toLocaleString()}`);
    if (kiganfu > 0) parts.push(`🎟️祈願符${Number(kiganfu).toLocaleString()}枚`);
    if (manganfu > 0) parts.push(`🧧満願符${Number(manganfu).toLocaleString()}枚`);
    if (badgeName) {
        const imgHtml = badgeImage ? `<img src="${badgeImage}" style="width:20px;height:20px;border-radius:4px;vertical-align:middle;margin-right:2px;">` : '';
        parts.push(`🏅${imgHtml}${badgeName}`);
    }
    return parts.join('、');
}
