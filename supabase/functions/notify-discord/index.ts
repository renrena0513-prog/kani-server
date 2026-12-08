import { serve } from "https://deno.land/std@0.177.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405, headers: corsHeaders });
  }

  const body = await req.json();
  const { target, ...payload } = body;

  // 麻雀はポーカーと別のDiscordチャンネル（Webhook）に通知する
  const envKey = target === "mahjong" ? "DISCORD_WEBHOOK_URL_MAHJONG" : "DISCORD_WEBHOOK_URL";
  const webhookUrl = Deno.env.get(envKey);
  if (!webhookUrl) {
    return new Response("Webhook URL not configured", { status: 500, headers: corsHeaders });
  }

  const res = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const text = await res.text();
    return new Response(text, { status: 500, headers: corsHeaders });
  }

  return new Response(null, { status: 200, headers: corsHeaders });
});
