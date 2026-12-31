// 招待リンクで参加した人のプロフィール画像（join/index.html と mypage/index.html で使用）

const GUEST_AVATAR_SIZE = 256;

// 中央を正方形に切り抜いて縮小する。描き直すので、撮影場所などの付帯情報も消える
async function resizeAvatar(file) {
    let bitmap;
    try {
        bitmap = await createImageBitmap(file);
    } catch (e) {
        throw new Error('この画像は読み込めません。JPEGかPNGの画像を選んでください。');
    }
    const side = Math.min(bitmap.width, bitmap.height);
    const size = Math.min(side, GUEST_AVATAR_SIZE);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, size, size);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
    bitmap.close();

    const encode = type => new Promise(resolve => canvas.toBlob(resolve, type, 0.85));
    let blob = await encode('image/webp');
    // WebPで書き出せないブラウザ（Safariなど）はJPEGにする
    if (blob?.type !== 'image/webp') blob = await encode('image/jpeg');
    if (!blob) throw new Error('画像の変換に失敗しました。別の画像を試してください。');
    return blob;
}

// ログイン中の本人の画像を差し替え、新しいURLを返す
async function saveGuestAvatar(blob) {
    const user = await getCurrentUser();
    if (!user) throw new Error('ログインし直してください。');

    const bucket = supabaseClient.storage.from('avatars');
    const fileName = `${Date.now()}.${blob.type === 'image/webp' ? 'webp' : 'jpg'}`;
    const path = `${user.id}/${fileName}`;
    const { error: uploadError } = await bucket.upload(path, blob, { contentType: blob.type, cacheControl: '31536000' });
    if (uploadError) throw uploadError;
    const avatarUrl = bucket.getPublicUrl(path).data.publicUrl;

    // 各ページの同期処理が user_metadata の値を profiles に書き戻すので、両方を更新する
    const { error: userError } = await supabaseClient.auth.updateUser({ data: { avatar_url: avatarUrl } });
    if (userError) throw userError;
    const { error: profileError } = await supabaseClient.from('profiles')
        .update({ avatar_url: avatarUrl, updated_at: new Date().toISOString() })
        .eq('discord_user_id', user.user_metadata.provider_id);
    if (profileError) throw profileError;

    // 古い画像の片付け。失敗しても新しい画像は使えるので止めない
    const { data: files } = await bucket.list(user.id);
    const old = (files || []).filter(f => f.name !== fileName).map(f => `${user.id}/${f.name}`);
    if (old.length > 0) await bucket.remove(old);

    return avatarUrl;
}
