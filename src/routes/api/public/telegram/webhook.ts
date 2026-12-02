import { createFileRoute } from "@tanstack/react-router";
import { createHash, timingSafeEqual } from "crypto";
import {
  affiliateLinks,
  DOZEN_ENTRY_STREAK,
  ENTRY_STREAK,
  GALE_STAKES_PER_OPTION,
  telegramCall,
} from "@/lib/roulette";
import { RECENT_SIGNAL_COUNT, STATS_DAYS, statsDays } from "@/lib/stats-period";

function expectedSecret() {
  const explicitSecret = process.env["TELEGRAM_WEBHOOK_SECRET"];
  if (explicitSecret) return explicitSecret;

  const tokenOrKey = process.env["TELEGRAM_BOT_TOKEN"] ?? process.env["TELEGRAM_API_KEY"];
  if (!tokenOrKey) return null;
  return createHash("sha256").update(`telegram-webhook:${tokenOrKey}`).digest("base64url");
}

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function publicOrigin(request: Request) {
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || request.headers.get("host")?.trim();
  if (host && /^[a-z0-9.-]+(?::\d+)?$/i.test(host)) {
    return `https://${host}`;
  }
  return new URL(request.url).origin;
}

type PerformanceRecord = {
  market?: string;
  green?: boolean;
  gale?: number;
  day?: string;
  fixedPlanStaked?: number;
  fixedPlanNet?: number;
  galePlanStaked?: number;
  galePlanNet?: number;
};

const DAILY_BANKROLL = 100;

function strategyStats(label: string, market: string, records: PerformanceRecord[]) {
  const rows = records.filter((record) => record.market === market);
  const greens = rows.filter((record) => record.green === true);
  const countAt = (gale: number) => greens.filter((record) => record.gale === gale).length;
  const reds = rows.filter((record) => record.green === false).length;
  const accuracy = rows.length === 0 ? "—" : `${((greens.length / rows.length) * 100).toFixed(1)}%`;

  return (
    `<b>${label}</b>\n` +
    `Sinais: ${rows.length} | Acerto: ${accuracy}\n` +
    `Direto: ${countAt(0)} | G1: ${countAt(1)} | G2: ${countAt(2)} | G3: ${countAt(3)} | RED: ${reds}`
  );
}

function euro(value: number, signed = false) {
  const normalized = Math.abs(value) < 0.005 ? 0 : value;
  const sign = signed && normalized > 0 ? "+" : "";
  return `${sign}${normalized.toFixed(2).replace(".", ",")} €`;
}

function galePlanTotals(records: PerformanceRecord[]) {
  return records.reduce(
    (acc, record) => {
      const { galePlanStaked, galePlanNet: net } = record;
      if (typeof galePlanStaked !== "number" || typeof net !== "number") return acc;
      acc.count += 1;
      acc.staked += galePlanStaked;
      acc.net += net;
      if (net > 0) acc.profits += net;
      if (net < 0) acc.losses += Math.abs(net);
      return acc;
    },
    { count: 0, staked: 0, profits: 0, losses: 0, net: 0 },
  );
}

function galePlanStats(records: PerformanceRecord[]) {
  const totals = galePlanTotals(records);

  return (
    `<b>PLANO COM GALE, SEM ZERO</b>\n` +
    `Entrada €${GALE_STAKES_PER_OPTION[0]}+€${GALE_STAKES_PER_OPTION[0]} | ` +
    `G1 €${GALE_STAKES_PER_OPTION[1]}+€${GALE_STAKES_PER_OPTION[1]} | ` +
    `G2 €${GALE_STAKES_PER_OPTION[2]}+€${GALE_STAKES_PER_OPTION[2]} | ` +
    `G3 €${GALE_STAKES_PER_OPTION[3]}+€${GALE_STAKES_PER_OPTION[3]}\n` +
    `Banca inicial: ${euro(DAILY_BANKROLL)}\n` +
    `Apostado: ${euro(totals.staked)}\n` +
    `Lucros: +${euro(totals.profits)} | Prejuízos: -${euro(totals.losses)}\n` +
    `Saldo das apostas: <b>${euro(totals.net, true)}</b>\n` +
    `Banca atual: <b>${euro(DAILY_BANKROLL + totals.net)}</b>\n` +
    `<i>Sinais contabilizados neste plano: ${totals.count}</i>`
  );
}

function weeklyStats(days: string[], records: PerformanceRecord[]) {
  const dayRows = days.map((day) => {
    const rows = records.filter((record) => record.day === day);
    const greens = rows.filter((record) => record.green === true).length;
    const reds = rows.filter((record) => record.green === false).length;
    const { count, net } = galePlanTotals(rows);
    const date = `${day.slice(8, 10)}/${day.slice(5, 7)}`;
    const detail = rows.length
      ? `GREEN ${greens} | RED ${reds} | Saldo ${count ? euro(net, true) : "—"}`
      : "Sem sinais registados";
    return { greens, reds, line: `<b>${date}</b> • ${detail}` };
  });
  const { count, net } = galePlanTotals(records);
  const greens = dayRows.reduce((total, row) => total + row.greens, 0);
  const reds = dayRows.reduce((total, row) => total + row.reds, 0);

  return (
    `<b>ÚLTIMOS ${STATS_DAYS} DIAS (INCLUI HOJE)</b>\n` +
    `${dayRows.map((row) => row.line).join("\n")}\n` +
    `<b>Total</b> • GREEN ${greens} | RED ${reds} | Saldo ${count ? euro(net, true) : "—"}\n` +
    `<i>Hora de Lisboa. Saldo simulado com base nos sinais registados no plano com gale.</i>`
  );
}

function statsMessage(records: PerformanceRecord[]) {
  const days = statsDays();
  const todayRecords = records.filter((record) => record.day === days[0]);
  const weekRecords = records.filter((record) => record.day && days.includes(record.day));
  const greens = todayRecords.filter((record) => record.green === true).length;
  const reds = todayRecords.filter((record) => record.green === false).length;
  const accuracy =
    todayRecords.length === 0 ? "—" : `${((greens / todayRecords.length) * 100).toFixed(1)}%`;

  return (
    `📊 <b>ESTATÍSTICAS DE HOJE</b>\n\n` +
    `${strategyStats("COLUNAS", "columns", todayRecords)}\n\n` +
    `${strategyStats("DÚZIAS", "dozens", todayRecords)}\n\n` +
    `<b>TOTAL</b>\n` +
    `Sinais: ${todayRecords.length} | 🟢 ${greens} | 🔴 ${reds} | Acerto: ${accuracy}\n\n` +
    `${galePlanStats(todayRecords)}\n\n` +
    weeklyStats(days, weekRecords)
  );
}

export const Route = createFileRoute("/api/public/telegram/webhook")({
  server: {
    handlers: {
      GET: async () => {
        const configuration = {
          supabaseUrl: Boolean(process.env["SUPABASE_URL"]),
          supabaseServiceRole: Boolean(process.env["SUPABASE_SERVICE_ROLE_KEY"]),
          telegramBotToken: Boolean(process.env["TELEGRAM_BOT_TOKEN"]),
          telegramWebhookSecret: Boolean(process.env["TELEGRAM_WEBHOOK_SECRET"]),
        };

        let database: "ready" | "not_configured" | "schema_missing" | "unavailable" =
          "not_configured";
        let databaseReason:
          | "none"
          | "invalid_credentials"
          | "permission_denied"
          | "schema_missing"
          | "request_failed" = "none";
        let monitor: {
          updatedAt: string | null;
          day: string | null;
          greens: number;
          reds: number;
          betActive: boolean;
          gale: number;
          cooldownSpins: number;
        } | null = null;
        if (configuration.supabaseUrl && configuration.supabaseServiceRole) {
          try {
            const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
            const { error } = await supabaseAdmin
              .from("telegram_subscribers")
              .select("chat_id")
              .limit(1);
            if (!error) {
              database = "ready";
              const { data: monitorState } = await supabaseAdmin
                .from("alert_state")
                .select("updated_at,value")
                .eq("id", "ia_roulette_state")
                .maybeSingle();
              if (monitorState) {
                const value = JSON.parse(monitorState.value ?? "{}") as {
                  day?: string;
                  wins?: number;
                  losses?: number;
                  betActive?: boolean;
                  gale?: number;
                  cooldownSpins?: number;
                };
                const reds = value.losses ?? 0;
                monitor = {
                  updatedAt: monitorState.updated_at,
                  day: value.day ?? null,
                  greens: value.wins ?? 0,
                  reds,
                  betActive: value.betActive ?? false,
                  gale: value.gale ?? 0,
                  cooldownSpins: value.cooldownSpins ?? 0,
                };
              }
            } else {
              const signature =
                `${error.code ?? ""} ${error.message ?? ""} ${error.details ?? ""}`.toLowerCase();
              if (
                error.code === "42P01" ||
                error.code === "PGRST205" ||
                signature.includes("does not exist")
              ) {
                database = "schema_missing";
                databaseReason = "schema_missing";
              } else if (
                signature.includes("invalid api key") ||
                signature.includes("jwt") ||
                signature.includes("unauthorized")
              ) {
                database = "unavailable";
                databaseReason = "invalid_credentials";
              } else if (signature.includes("permission denied")) {
                database = "unavailable";
                databaseReason = "permission_denied";
              } else {
                database = "unavailable";
                databaseReason = "request_failed";
              }
            }
          } catch {
            database = "unavailable";
            databaseReason = "request_failed";
          }
        }

        let telegram: "ready" | "not_configured" | "unavailable" = "not_configured";
        if (configuration.telegramBotToken) {
          try {
            await telegramCall("getMe", {});
            telegram = "ready";
          } catch {
            telegram = "unavailable";
          }
        }

        return Response.json({
          ok: database === "ready" && telegram === "ready",
          features: {
            statsCommand: "/stats",
            detailedSignalRetention: RECENT_SIGNAL_COUNT,
            statsPeriodDays: STATS_DAYS,
            entrySignalLink: "button",
            galePlanDailyBalance: true,
            dailyBankrollEuros: DAILY_BANKROLL,
            galeStakesPerOption: GALE_STAKES_PER_OPTION,
          },
          configuration,
          database,
          databaseReason,
          monitor,
          telegram,
        });
      },
      PUT: async ({ request }) => {
        const secret = expectedSecret();
        if (!process.env["TELEGRAM_BOT_TOKEN"] || !secret) {
          return Response.json(
            { ok: false, error: "Telegram environment variables are not configured" },
            { status: 500 },
          );
        }

        const webhookUrl = `${publicOrigin(request)}/api/public/telegram/webhook`;
        try {
          await telegramCall("setWebhook", {
            url: webhookUrl,
            secret_token: secret,
            allowed_updates: ["message", "channel_post", "my_chat_member"],
            drop_pending_updates: false,
          });
          const info = await telegramCall("getWebhookInfo", {});

          return Response.json({
            ok: true,
            webhookUrl,
            telegram: info.result,
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : "Unknown Telegram error";
          console.error("Telegram webhook setup failed", error);
          return Response.json({ ok: false, error: message }, { status: 502 });
        }
      },
      POST: async ({ request }) => {
        const secret = expectedSecret();
        if (!secret) return new Response("Not configured", { status: 500 });
        const got = request.headers.get("X-Telegram-Bot-Api-Secret-Token") ?? "";
        if (!safeEqual(got, secret)) {
          return new Response("Unauthorized", { status: 401 });
        }

        type Chat = { id?: number; title?: string; username?: string; first_name?: string };
        const update = (await request.json()) as {
          update_id?: number;
          message?: { chat?: Chat; text?: string };
          channel_post?: { chat?: Chat; text?: string };
          my_chat_member?: { chat?: Chat; new_chat_member?: { status?: string } };
        };
        const post = update.message ?? update.channel_post;
        const membership = update.my_chat_member;
        const chat = post?.chat ?? membership?.chat;
        const chatId = chat?.id;
        if (typeof update.update_id !== "number" || typeof chatId !== "number") {
          return Response.json({ ok: true, ignored: true });
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        const { error: dupError } = await supabaseAdmin
          .from("telegram_updates")
          .insert({ update_id: update.update_id });
        if (dupError) return Response.json({ ok: true, duplicate: true });

        const text = (post?.text ?? "").trim().toLowerCase();
        const title = chat?.title ?? chat?.username ?? chat?.first_name ?? null;

        // Bot added to / removed from a channel or group
        if (membership) {
          const status = membership.new_chat_member?.status ?? "";
          const joined = status === "administrator" || status === "member" || status === "creator";
          await supabaseAdmin
            .from("telegram_subscribers")
            .upsert({ chat_id: chatId, title, active: joined });
          if (joined) {
            try {
              await telegramCall("sendMessage", {
                chat_id: chatId,
                text:
                  `IARoullete ligada. O bot procura ${ENTRY_STREAK} resultados seguidos na mesma coluna ou ${DOZEN_ENTRY_STREAK} na mesma dúzia e indica a entrada nas outras duas opções, sem cobertura do zero e até 3 gales.\n\n` +
                  "A análise acompanha resultados ao vivo; a taxa de acerto não é garantida.\n\n" +
                  "Envie /stats para consultar as estatísticas de hoje e dos últimos sete dias." +
                  affiliateLinks(),
                parse_mode: "HTML",
              });
            } catch (err) {
              console.error("welcome failed", err);
            }
          }
          return Response.json({ ok: true });
        }

        if (text.startsWith("/stats")) {
          const { data, error } = await supabaseAdmin
            .from("alert_state")
            .select("value")
            .eq("id", "ia_roulette_state")
            .maybeSingle();
          if (error) {
            console.error("stats failed", error);
            await telegramCall("sendMessage", {
              chat_id: chatId,
              text: "Não foi possível consultar as estatísticas agora. Tente novamente dentro de alguns minutos.",
            });
            return Response.json({ ok: true, stats: false });
          }

          let records: PerformanceRecord[] = [];
          try {
            const state = JSON.parse(data?.value ?? "{}") as {
              performanceRecords?: PerformanceRecord[];
            };
            records = Array.isArray(state.performanceRecords) ? state.performanceRecords : [];
          } catch {
            records = [];
          }

          await telegramCall("sendMessage", {
            chat_id: chatId,
            text: statsMessage(records) + affiliateLinks(),
            parse_mode: "HTML",
          });
          return Response.json({ ok: true, stats: true });
        }

        if (text.startsWith("/stop")) {
          await supabaseAdmin
            .from("telegram_subscribers")
            .upsert({ chat_id: chatId, title, active: false });
          await telegramCall("sendMessage", {
            chat_id: chatId,
            text: "Avisos desligados. Envie /start para voltar a receber." + affiliateLinks(),
            parse_mode: "HTML",
          });
          return Response.json({ ok: true });
        }

        if (text && !text.startsWith("/start")) {
          return Response.json({ ok: true, ignored: true });
        }

        await supabaseAdmin
          .from("telegram_subscribers")
          .upsert({ chat_id: chatId, title, active: true });
        await telegramCall("sendMessage", {
          chat_id: chatId,
          text:
            `IARoullete ligada! O bot procura ${ENTRY_STREAK} resultados seguidos na mesma coluna ou ${DOZEN_ENTRY_STREAK} na mesma dúzia e indica a entrada nas outras duas opções, sem cobertura do zero e até 3 gales.\n\n` +
            "A análise acompanha resultados ao vivo; a taxa de acerto não é garantida.\n\n" +
            "Envie /stats para consultar as estatísticas de hoje e dos últimos sete dias.\n" +
            "Envie /stop para desligar." +
            affiliateLinks(),
          parse_mode: "HTML",
        });
        return Response.json({ ok: true });
      },
    },
  },
});
