// Actions for GitHub Agent 每日精选.
//
// Daily flow: `refreshDigest` picks about 5 quality repos from the GitHub
// Search API, Agent/智能体 projects first. Only repos created within the
// last 7 days are eligible, ranked by star velocity (stars per day of
// age), with no star floor — freshness and rise speed matter, 100+ stars
// is not required. If fewer than 5 agent repos turn up in the week, the
// remaining slots are filled with other AI repos created in the same 7
// days, also ranked by star velocity. Picks are stored through the SDK
// refresh helper, so a failed fetch never wipes a stored day. Every pick
// gets a Chinese one-line intro written by the model from the repo's
// real fields.
//
// Dedupe: a repo that already appeared in any of the previous 7 days'
// digests is never picked again, so the same project can't ride the
// 7-day creation window onto the list day after day. The day's top 1–2
// picks by rank are the 最看好 (top picks); the rest are backups.

import {
defineAction,
refreshData,
refreshStatus,
refreshStatusSchema,
z,
type ActionsModule,
type Ctx,
} from "@hatch/space-sdk";
import { and, asc, desc, eq, gte, lt } from "drizzle-orm";
import * as schema from "./schema";

const DIGEST_REFRESH = "github-digest";
// Agent/智能体 topics get first pick of the day's slots.
const AGENT_TOPICS = ["ai-agents", "mcp", "multi-agent", "agentic-ai", "autonomous-agents", "llm-agents"];
const AGENT_TOPIC_SET = new Set(AGENT_TOPICS);
// General AI topics, used only to fill slots the agent picks leave open.
const AI_TOPICS = ["llm", "machine-learning", "artificial-intelligence", "generative-ai", "ai"];
const KEEP = 5;
// How many of the day's picks count as 最看好 (top picks); the rest of
// the list is backup material.
const TOP_PICKS = 2;
// A repo picked on any of the previous DEDUPE_DAYS days is excluded.
const DEDUPE_DAYS = 7;
// One fixed 7-day creation window and no star floor; ranking is by
// star velocity.
const WINDOW_DAYS = 7;

type RepoRow = typeof schema.digestRepos.$inferSelect;

interface Candidate {
  fullName: string;
  url: string;
  description: string;
  stars: number;
  forks: number;
  language: string | null;
  topics: string[];
  repoCreatedAt: string;
  createdAtMs: number;
  isAgent: boolean;
}

const repoOut = z.object({
  id: z.number(),
  fullName: z.string(),
  url: z.string(),
  description: z.string(),
  stars: z.number(),
  forks: z.number(),
  language: z.string().nullable(),
  topics: z.array(z.string()),
  repoCreatedAt: z.string(),
  isAgent: z.boolean(),
  topPick: z.boolean(),
  blurb: z.string().nullable(),
});

const digestResponse = z.object({
  day: z.string(),
  isToday: z.boolean(),
  repos: z.array(repoOut),
  history: z.array(
    z.object({
      day: z.string(),
      repoCount: z.number(),
      topFullName: z.string().nullable(),
      topStars: z.number().nullable(),
    }),
  ),
  status: refreshStatusSchema,
});

function shanghaiDay(offsetDays = 0): string {
  const at = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

function parseTopics(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((t): t is string => typeof t === "string") : [];
  } catch {
    return [];
  }
}

function toRepoOut(row: RepoRow): z.infer<typeof repoOut> {
  return {
    id: row.id,
    fullName: row.fullName,
    url: row.url,
    description: row.description,
    stars: row.stars,
    forks: row.forks,
    language: row.language,
    topics: parseTopics(row.topics),
    repoCreatedAt: row.repoCreatedAt,
    isAgent: row.isAgent === 1,
    topPick: row.rank < TOP_PICKS,
    blurb: row.blurb,
  };
}

async function loadDigest(
  ctx: Ctx,
  day: string,
): Promise<Omit<z.infer<typeof digestResponse>, "status">> {
  const db = ctx.db<typeof schema>();
  const today = shanghaiDay();
  const [digest] = await db.select().from(schema.digests).where(eq(schema.digests.day, day));
  let repos: z.infer<typeof repoOut>[] = [];
  if (digest) {
    const rows = await db
      .select()
      .from(schema.digestRepos)
      .where(eq(schema.digestRepos.digestId, digest.id))
      .orderBy(asc(schema.digestRepos.rank), desc(schema.digestRepos.stars));
    repos = rows.map((row) => toRepoOut(row));
  }
  const allDigests = await db
    .select()
    .from(schema.digests)
    .orderBy(desc(schema.digests.day))
    .limit(30);
  const history: z.infer<typeof digestResponse>["history"] = [];
  for (const d of allDigests) {
    const rows = await db
      .select()
      .from(schema.digestRepos)
      .where(eq(schema.digestRepos.digestId, d.id))
      .orderBy(asc(schema.digestRepos.rank), desc(schema.digestRepos.stars));
    const top = rows[0];
    history.push({
      day: d.day,
      repoCount: rows.length,
      topFullName: top?.fullName ?? null,
      topStars: top?.stars ?? null,
    });
  }
  return { day, isToday: day === today, repos, history };
}

interface GithubItem {
  full_name?: unknown;
  html_url?: unknown;
  description?: unknown;
  stargazers_count?: unknown;
  forks_count?: unknown;
  language?: unknown;
  topics?: unknown;
  created_at?: unknown;
  fork?: unknown;
}

/** Stars gained per day of age; brand-new repos count as at least a day old. */
function starVelocity(c: Candidate, now: number): number {
  const ageDays = Math.max(1, (now - c.createdAtMs) / 86_400_000);
  return c.stars / ageDays;
}

function byVelocity(now: number) {
  return (a: Candidate, b: Candidate) =>
    starVelocity(b, now) - starVelocity(a, now) || b.stars - a.stars;
}

/** One search pass: the given topics, created within `windowDays`. No star floor. */
async function searchTopics(
  topics: string[],
  windowDays: number,
  agentPass: boolean,
  signal: AbortSignal,
): Promise<Candidate[]> {
  const since = new Date(Date.now() - windowDays * 86_400_000).toISOString().slice(0, 10);
  const byName = new Map<string, Candidate>();
  for (const topic of topics) {
    const q = encodeURIComponent(`topic:${topic} created:>${since}`);
    const res = await fetch(
      `https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=30`,
      {
        signal,
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "muse-github-agent-daily",
        },
      },
    );
    if (!res.ok) throw new Error(`GitHub API ${res.status}`);
    const body = (await res.json()) as { items?: GithubItem[] };
    for (const item of body.items ?? []) {
      if (item.fork === true) continue;
      const fullName = typeof item.full_name === "string" ? item.full_name : "";
      const url = typeof item.html_url === "string" ? item.html_url : "";
      const stars = typeof item.stargazers_count === "number" ? item.stargazers_count : 0;
      if (!fullName || !url) continue;
      const itemTopics = Array.isArray(item.topics)
        ? item.topics.filter((t): t is string => typeof t === "string")
        : [];
      const createdRaw = typeof item.created_at === "string" ? item.created_at : "";
      const parsed = Date.parse(createdRaw);
      const candidate: Candidate = {
        fullName,
        url,
        description: typeof item.description === "string" ? item.description : "",
        stars,
        forks: typeof item.forks_count === "number" ? item.forks_count : 0,
        language: typeof item.language === "string" ? item.language : null,
        topics: itemTopics,
        repoCreatedAt: createdRaw.slice(0, 10),
        createdAtMs: Number.isNaN(parsed) ? Date.now() : parsed,
        isAgent: agentPass || itemTopics.some((t) => AGENT_TOPIC_SET.has(t)),
      };
      const key = fullName.toLowerCase();
      const prev = byName.get(key);
      if (!prev || candidate.stars > prev.stars) byName.set(key, candidate);
    }
  }
  return [...byName.values()];
}

function mergeCandidates(into: Map<string, Candidate>, found: Candidate[]): void {
  for (const c of found) {
    const key = c.fullName.toLowerCase();
    const prev = into.get(key);
    if (!prev || c.stars > prev.stars) into.set(key, c);
  }
}

/**
 * Lowercased full names of every repo picked in the previous DEDUPE_DAYS
 * days' digests (today excluded — today's own list is being rebuilt).
 * Those repos are not picked again, so a hot repo can't repeat on the
 * list day after day inside its 7-day creation window.
 */
async function recentlyPickedNames(ctx: Ctx): Promise<Set<string>> {
  const db = ctx.db<typeof schema>();
  const today = shanghaiDay();
  const since = shanghaiDay(-DEDUPE_DAYS);
  const recent = await db
    .select()
    .from(schema.digests)
    .where(and(gte(schema.digests.day, since), lt(schema.digests.day, today)));
  const names = new Set<string>();
  for (const d of recent) {
    const rows = await db
      .select()
      .from(schema.digestRepos)
      .where(eq(schema.digestRepos.digestId, d.id));
    for (const r of rows) names.add(r.fullName.toLowerCase());
  }
  return names;
}

async function fetchCandidates(ctx: Ctx, signal: AbortSignal): Promise<Candidate[]> {
  const now = Date.now();
  const excluded = await recentlyPickedNames(ctx);
  const fresh = (c: Candidate) => !excluded.has(c.fullName.toLowerCase());
  // Agent picks first: agent topics created within the last 7 days, no
  // star floor, ranked by star velocity, minus anything picked recently.
  const agentByName = new Map<string, Candidate>();
  mergeCandidates(
    agentByName,
    await searchTopics(AGENT_TOPICS, WINDOW_DAYS, true, signal),
  );
  const agents = [...agentByName.values()].filter(fresh);
  agents.sort(byVelocity(now));
  const picks = agents.slice(0, KEEP);
  // Fill any open slots with other AI repos created in the same 7 days,
  // also ranked by star velocity and deduped the same way.
  if (picks.length < KEEP) {
    const seen = new Set(picks.map((c) => c.fullName.toLowerCase()));
    const fillerByName = new Map<string, Candidate>();
    mergeCandidates(
      fillerByName,
      await searchTopics(AI_TOPICS, WINDOW_DAYS, false, signal),
    );
    const fillers = [...fillerByName.values()].filter(fresh);
    fillers.sort(byVelocity(now));
    for (const filler of fillers) {
      if (picks.length >= KEEP) break;
      if (seen.has(filler.fullName.toLowerCase())) continue;
      picks.push(filler);
    }
  }
  return picks;
}

async function saveDigest(ctx: Ctx, candidates: Candidate[]): Promise<void> {
  const db = ctx.db<typeof schema>();
  const day = shanghaiDay();
  const [existing] = await db.select().from(schema.digests).where(eq(schema.digests.day, day));
  let digestId: number;
  if (existing) {
    digestId = existing.id;
    const oldRepos = await db
      .select()
      .from(schema.digestRepos)
      .where(eq(schema.digestRepos.digestId, digestId));
    if (oldRepos.length) {
      await db.delete(schema.digestRepos).where(eq(schema.digestRepos.digestId, digestId));
    }
    await db
      .update(schema.digests)
      .set({ fetchedAt: new Date() })
      .where(eq(schema.digests.id, digestId));
  } else {
    const [inserted] = await db
      .insert(schema.digests)
      .values({ day, fetchedAt: new Date() })
      .returning();
    if (!inserted) throw new Error("saveDigest: insert returned no rows");
    digestId = inserted.id;
  }
  if (candidates.length) {
    await db.insert(schema.digestRepos).values(
      candidates.map((c, i) => ({
        digestId,
        fullName: c.fullName,
        url: c.url,
        description: c.description,
        stars: c.stars,
        forks: c.forks,
        language: c.language,
        topics: JSON.stringify(c.topics),
        repoCreatedAt: c.repoCreatedAt,
        rank: i,
        isAgent: c.isAgent ? 1 : 0,
      })),
    );
  }
}

const blurbSchema = z.object({
  blurb: z.string().min(1).max(120),
});

/** Write the repo's Chinese one-line intro from its real fields. */
async function blurbForRepo(ctx: Ctx, repo: RepoRow): Promise<string> {
  const result = await ctx.inference.complete(
    [
      "请根据下面这个 GitHub 仓库的真实信息，写一句中文介绍（15–40 字）：说清这个项目是干什么的，口语、具体，不要翻译腔，不要夸大，不要用「重磅」「炸裂」这类营销词。",
      "",
      `仓库：${repo.fullName}`,
      ...(repo.isAgent === 1
        ? ["方向：Agent/智能体——介绍里点出它作为智能体的玩法：能自己干什么活、能接什么工具、适合谁用。"]
        : []),
      `星标：${repo.stars}，Fork：${repo.forks}`,
      `主要语言：${repo.language ?? "未标注"}`,
      `话题标签：${parseTopics(repo.topics).join(", ") || "无"}`,
      `官方简介：${repo.description || "（无简介）"}`,
      `链接：${repo.url}`,
    ].join("\n"),
    { schema: blurbSchema, timeout_secs: 60 },
  );
  return result.blurb;
}

/** Fill in the repo's one-line intro if it doesn't have one yet. */
async function ensureBlurb(ctx: Ctx, repo: RepoRow): Promise<void> {
  if (repo.blurb) return;
  const db = ctx.db<typeof schema>();
  const blurb = await blurbForRepo(ctx, repo);
  await db
    .update(schema.digestRepos)
    .set({ blurb })
    .where(eq(schema.digestRepos.id, repo.id));
}

export const Actions = {
  getDigest: defineAction({
    description:
      "Returns one day's GitHub Agent digest (default today, Asia/Shanghai): candidate repos by pick rank with a Chinese one-line intro each (the top 1–2 carry topPick=true — the 最看好 picks), plus recent days' history and the refresh status.",
    request: z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null) }),
    response: digestResponse,
    async handler(ctx, args): Promise<z.infer<typeof digestResponse>> {
      const day = args.day ?? shanghaiDay();
      const data = await loadDigest(ctx, day);
      return { ...data, status: await refreshStatus(ctx, DIGEST_REFRESH) };
    },
  }),

  refreshDigest: defineAction({
    description:
      "Fetches today's ~5 picks from the GitHub Search API — repos created within the last 7 days only, no star floor, Agent/智能体 repos first, all ranked by star velocity (stars per day of age); other AI repos from the same 7 days fill any gaps; repos already picked in the previous 7 days' digests are excluded — stores them as today's digest, and writes a Chinese one-line intro for every pick that doesn't have one yet. A failed fetch keeps the stored day.",
    request: z.object({}),
    response: z.object({ status: refreshStatusSchema, day: z.string(), repoCount: z.number() }),
    async handler(ctx) {
      const status = await refreshData(ctx, DIGEST_REFRESH, {
        label: "GitHub 今日 AI 新仓库",
        fetch: (signal) => fetchCandidates(ctx, signal),
        save: (candidates) => saveDigest(ctx, candidates),
      });
      const day = shanghaiDay();
      const db = ctx.db<typeof schema>();
      const [digest] = await db.select().from(schema.digests).where(eq(schema.digests.day, day));
      let repoCount = 0;
      if (digest) {
        const rows = await db
          .select()
          .from(schema.digestRepos)
          .where(eq(schema.digestRepos.digestId, digest.id))
          .orderBy(asc(schema.digestRepos.rank), desc(schema.digestRepos.stars));
        repoCount = rows.length;
        // Write a one-line intro for every candidate that doesn't have one
        // yet. Best effort per repo: the digest is saved even if some fail.
        for (const row of rows) {
          await ensureBlurb(ctx, row).catch(() => undefined);
        }
      }
      ctx.invalidateQueries();
      return { status, day, repoCount };
    },
  }),

} satisfies ActionsModule;
