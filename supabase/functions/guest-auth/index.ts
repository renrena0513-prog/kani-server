// Discordを使わない人向けの参加処理
//   check          … 招待リンクが使えるか確認
//   register       … 招待リンクからアカウントを作成（ログインIDは自動で決めて返す）
//   reset_password … 管理者がゲストのパスワードを再発行
// ログイン自体は、ブラウザから supabase.auth.signInWithPassword を直接呼ぶ。
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// js/supabase-config.js の GUEST_EMAIL_DOMAIN と揃える（実在しないドメイン。メールは送らない）
const GUEST_EMAIL_DOMAIN = "guest.kani.invalid";

const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const INVALID_INVITE = "この招待リンクは使えません。期限切れか、無効になっている可能性があります。";

// supabase-js は 4xx の本文を読みにくいため、入力エラーも 200 + { error } で返す
function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// 例: kani48213
function newLoginId() {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 100000;
  return `kani${String(n).padStart(5, "0")}`;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

async function check(body: Record<string, unknown>) {
  const { data, error } = await admin
    .from("guest_invites")
    .select("label, max_uses, used_count, expires_at, is_active")
    .eq("code", str(body.code))
    .maybeSingle();
  if (error) throw error;

  const usable = data && data.is_active &&
    (!data.expires_at || new Date(data.expires_at) > new Date()) &&
    (data.max_uses === null || data.used_count < data.max_uses);
  return usable ? reply({ ok: true, label: data.label }) : reply({ error: INVALID_INVITE });
}

async function register(body: Record<string, unknown>) {
  const code = str(body.code);
  const displayName = str(body.displayName).trim();
  const password = str(body.password);

  // 名前は各ページのHTMLに表示されるため、タグに使える文字は受け付けない
  if (!displayName || [...displayName].length > 20 || /[<>&"'`\\\p{C}]/u.test(displayName)) {
    return reply({ error: "表示名は20文字以内で入力してください（< > & \" ' ` \\ は使えません）。" });
  }
  if (password.length < 8 || new TextEncoder().encode(password).length > 72) {
    return reply({ error: "パスワードは8文字以上、72文字以内（半角）で入力してください。" });
  }

  const { data: inviteId, error: claimError } = await admin.rpc("claim_guest_invite", { p_code: code });
  if (claimError) throw claimError;
  if (!inviteId) return reply({ error: INVALID_INVITE });

  let userId: string | null = null;
  try {
    // 既存会員と同じ名前だと成績や送金の相手を取り違えるため弾く
    const { data: sameName, error: nameError } = await admin
      .from("profiles").select("discord_user_id").eq("account_name", displayName).limit(1);
    if (nameError) throw nameError;
    if (sameName.length > 0) {
      await admin.rpc("release_guest_invite", { p_invite_id: inviteId });
      return reply({ error: "この表示名はすでに使われています。別の名前にしてください。" });
    }

    const guestId = `guest_${crypto.randomUUID().replaceAll("-", "")}`;
    const avatarUrl = `https://cdn.discordapp.com/embed/avatars/${Math.floor(Math.random() * 5)}.png`;

    const createAccount = (id: string) => admin.auth.admin.createUser({
      email: `${id}@${GUEST_EMAIL_DOMAIN}`,
      password,
      email_confirm: true,
      app_metadata: { guest_id: guestId },
      user_metadata: {
        provider_id: guestId,
        full_name: displayName,
        name: displayName,
        avatar_url: avatarUrl,
      },
    });
    let loginId = newLoginId();
    let { data: created, error: createError } = await createAccount(loginId);
    // IDがすでに使われていたら別のIDで作り直す
    for (let i = 0; i < 5 && createError?.code === "email_exists"; i++) {
      loginId = newLoginId();
      ({ data: created, error: createError } = await createAccount(loginId));
    }
    if (createError || !created.user) {
      await admin.rpc("release_guest_invite", { p_invite_id: inviteId });
      if (createError?.code === "weak_password") {
        return reply({ error: "パスワードが簡単すぎます。別のパスワードにしてください。" });
      }
      console.error("createUser failed:", createError);
      return reply({ error: "登録に失敗しました。時間をおいて試してください。" });
    }
    userId = created.user.id;

    const { error: accountError } = await admin.from("guest_accounts").insert({
      guest_id: guestId,
      auth_user_id: userId,
      login_id: loginId,
      invite_id: inviteId,
    });
    if (accountError) throw accountError;

    const { error: profileError } = await admin.from("profiles").insert({
      discord_user_id: guestId,
      account_name: displayName,
      avatar_url: avatarUrl,
    });
    if (profileError) throw profileError;

    return reply({ ok: true, loginId });
  } catch (err) {
    // 途中で失敗したら作りかけのアカウントを消す（guest_accounts は連動して消える）
    if (userId) await admin.auth.admin.deleteUser(userId);
    await admin.rpc("release_guest_invite", { p_invite_id: inviteId });
    throw err;
  }
}

async function resetPassword(req: Request, body: Record<string, unknown>) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: { user } } = await admin.auth.getUser(token);
  // user_metadata は本人が書き換えられるので、Discord連携情報（identities）で判定する
  const discord = user?.identities?.find((i) => i.provider === "discord");
  const discordId = discord?.identity_data?.provider_id;
  const { data: adminRow, error: adminError } = discordId
    ? await admin.from("admins").select("discord_user_id").eq("discord_user_id", discordId).maybeSingle()
    : { data: null, error: null };
  if (adminError) throw adminError;
  if (!adminRow) return reply({ error: "管理者のみ実行できます。" }, 403);

  const { data: account, error } = await admin
    .from("guest_accounts").select("auth_user_id, login_id").eq("guest_id", str(body.guestId)).maybeSingle();
  if (error) throw error;
  if (!account) return reply({ error: "アカウントが見つかりません。" });

  // 読み間違えやすい文字を除いた32種から12文字
  const chars = "abcdefghjkmnpqrstuvwxyz23456789A";
  const password = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => chars[b % 32]).join("");
  const { error: updateError } = await admin.auth.admin.updateUserById(account.auth_user_id, { password });
  if (updateError) throw updateError;
  return reply({ ok: true, loginId: account.login_id, password });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return reply({ error: "Method Not Allowed" }, 405);

  try {
    const body = await req.json();
    switch (body?.action) {
      case "check": return await check(body);
      case "register": return await register(body);
      case "reset_password": return await resetPassword(req, body);
      default: return reply({ error: "不正なリクエストです。" }, 400);
    }
  } catch (err) {
    console.error("guest-auth error:", err);
    return reply({ error: "サーバーエラーが発生しました。" }, 500);
  }
});
