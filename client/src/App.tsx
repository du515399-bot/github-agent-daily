import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshStatusLine, SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { api, type ApiResponse } from "./api";


type Digest = ApiResponse<typeof api, "getDigest">;
type Repo = Digest["repos"][number];

const MONO = "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace";

function weekdayOf(day: string): string {
  const d = new Date(`${day}T12:00:00+08:00`);
  return new Intl.DateTimeFormat("zh-CN", { weekday: "short", timeZone: "Asia/Shanghai" }).format(d);
}

function fmt(n: number): string {
  return n.toLocaleString("en-US");
}

export function App() {
  const queryClient = useQueryClient();
  const [day, setDay] = useState<string | null>(null);
  const digest = useQuery({
    queryKey: ["digest", day],
    queryFn: () => api.getDigest({ day }),
  });
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["digest"] });
  const refresh = useMutation({
    mutationFn: () => api.refreshDigest({}),
    onError: () => {},
    onSettled: () => {
      setDay(null);
      invalidate();
    },
  });

  const data = digest.data;
  const repos = data?.repos ?? [];
  const hero = repos[0];
  const rest = repos.slice(1);
  const shownDay = data?.day ?? day ?? "";

  return (
    <div className="min-h-screen bg-[var(--bg)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto w-full max-w-3xl px-4 pb-10 text-[var(--text)]">
        {/* Day header */}
        <header className="flex flex-wrap items-end justify-between gap-3 pt-6 pb-4">
          <div>
            <div
              className="text-sm text-[var(--dim)]"
              style={{ fontFamily: MONO }}
            >
              {shownDay} {shownDay && weekdayOf(shownDay)}
              {data && !data.isToday && (
                <span className="ml-2 border border-[var(--border)] px-1.5 py-0.5 text-xs">
                  历史
                </span>
              )}
            </div>
            <h1 className="mt-1 text-2xl font-semibold">
              {data?.isToday ? "今日 GitHub Agent 精选" : "这天的 GitHub Agent 精选"}
            </h1>
          </div>
          <div className="flex items-center gap-2">
            {data && !data.isToday && (
              <button
                type="button"
                onClick={() => setDay(null)}
                className="border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm"
              >
                回到今天
              </button>
            )}
            <button
              type="button"
              onClick={() => refresh.mutate()}
              disabled={refresh.isPending}
              className="bg-[var(--accent)] px-3 py-1.5 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50"
            >
              {refresh.isPending ? "抓取中…" : "重新抓取"}
            </button>
          </div>
        </header>
        <RefreshStatusLine
          status={data?.status}
          mutation={refresh}
          locale="zh-CN"
          text={{
            refreshing: "正在抓取 GitHub…",
            updated: "更新于 {time}",
            lastUpdated: "上次更新 {time}",
            failed: "这次抓取失败了，下面是上次存好的榜单",
            slow: "抓取有点慢，还在继续…",
          }}
          className="text-sm text-[var(--dim)]"
        />

        {digest.isPending && <p className="py-10 text-[var(--dim)]">加载中…</p>}
        {digest.error && (
          <p className="py-10 text-[var(--dim)]">没加载出来，下拉或点「重新抓取」再试一次。</p>
        )}

        {data && repos.length === 0 && (
          <div className="mt-8 border border-dashed border-[var(--border)] px-5 py-10 text-center">
            <p className="text-base">这一天还没有榜单。</p>
            <p className="mt-2 text-sm text-[var(--dim)]">
              每天早上 9 点左右会自动抓取最近一星期内新建、升星最快的
              Agent 智能体仓库，精选 5 个左右，不设星数门槛；Agent
              不够时用同一星期内升星快的其他 AI 仓库补齐；前 7
              天已经上过榜的仓库不会重复出现。也可以现在手动抓一次。
            </p>
            <button
              type="button"
              onClick={() => refresh.mutate()}
              disabled={refresh.isPending}
              className="mt-4 bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50"
            >
              {refresh.isPending ? "抓取中…" : "抓取今日榜单"}
            </button>
          </div>
        )}

        {hero && <HeroRepo repo={hero} />}
        {rest.length > 0 && (
          <section aria-label="其他候选" className="mt-8">
            <h2 className="text-sm font-medium text-[var(--dim)]">
              其余候选 · 按升星速度排（标「最看好」的是今日前二，其余是备选）
            </h2>
            <div className="mt-3 divide-y divide-[var(--border)] border-y border-[var(--border)]">
              {rest.map((repo, i) => (
                <RepoRow key={repo.id} repo={repo} rank={i + 2} />
              ))}
            </div>
          </section>
        )}

        {data && data.history.length > 0 && (
          <section aria-label="往日榜单" className="mt-10">
            <h2 className="text-sm font-medium text-[var(--dim)]">往日榜单</h2>
            <ul className="mt-3 divide-y divide-[var(--border)] border-y border-[var(--border)]">
              {data.history.map((h) => (
                <li key={h.day}>
                  <button
                    type="button"
                    onClick={() => setDay(h.day)}
                    className="flex w-full items-center gap-3 px-1 py-3 text-left"
                    aria-label={`查看 ${h.day} 的榜单`}
                  >
                    <span
                      className="shrink-0 text-sm text-[var(--dim)]"
                      style={{ fontFamily: MONO }}
                    >
                      {h.day.slice(5)} {weekdayOf(h.day)}
                    </span>
                    <span
                      className="min-w-0 flex-1 truncate text-sm"
                      style={{ fontFamily: MONO }}
                    >
                      {h.topFullName ?? "—"}
                    </span>
                    {h.topStars != null && (
                      <span
                        className="shrink-0 text-sm text-[var(--star)]"
                        style={{ fontFamily: MONO }}
                      >
                        ★ {fmt(h.topStars)}
                      </span>
                    )}
                    <span className="shrink-0 text-xs text-[var(--dim)]">
                      {h.repoCount} 个候选
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </div>
  );
}

/** Stars per day of age, matching the server's pick ranking. */
function starsPerDay(repo: Repo): number {
  if (!repo.repoCreatedAt) return 0;
  const created = new Date(`${repo.repoCreatedAt}T00:00:00Z`).getTime();
  if (Number.isNaN(created)) return 0;
  const ageDays = Math.max(1, (Date.now() - created) / 86_400_000);
  return Math.round(repo.stars / ageDays);
}

function RepoMeta({ repo }: { repo: Repo }) {
  const perDay = starsPerDay(repo);
  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"
      style={{ fontFamily: MONO }}
    >
      <span className="text-[var(--star)]">★ {fmt(repo.stars)}</span>
      {perDay > 0 && <span className="text-[var(--dim)]">约 {fmt(perDay)} 星/天</span>}
      <span className="text-[var(--dim)]">⑂ {fmt(repo.forks)}</span>
      {repo.language && <span className="text-[var(--dim)]">{repo.language}</span>}
      {repo.repoCreatedAt && (
        <span className="text-[var(--dim)]">建于 {repo.repoCreatedAt}</span>
      )}
      {repo.isAgent && (
        <span className="border border-[var(--accent)] px-1.5 py-0.5 text-xs text-[var(--accent)]">
          智能体
        </span>
      )}
    </div>
  );
}

function HeroRepo({ repo }: { repo: Repo }) {
  return (
    <section
      aria-label="今日之星"
      className="mt-4 border border-[var(--border)] bg-[var(--surface)] px-5 py-5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="bg-[var(--accent)] px-2 py-0.5 text-xs font-semibold text-[var(--on-accent)]">
          最看好
        </span>
        <span className="bg-[var(--star)] px-2 py-0.5 text-xs font-semibold text-black">
          今日之星
        </span>
        <span className="text-xs text-[var(--dim)]">
          {repo.isAgent ? "智能体精选 · 今日升星最快" : "AI 精选 · 今日升星最快"}
        </span>
      </div>
      <a
        href={repo.url}
        target="_blank"
        rel="noreferrer"
        className="mt-3 block break-all text-2xl font-semibold leading-snug text-[var(--accent)] underline-offset-4 hover:underline"
        style={{ fontFamily: MONO }}
      >
        {repo.fullName}
      </a>
      <div className="mt-2">
        <RepoMeta repo={repo} />
      </div>
      {repo.blurb && <p className="mt-3 text-lg leading-relaxed">{repo.blurb}</p>}
      {repo.description && (
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{repo.description}</p>
      )}
      {repo.topics.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {repo.topics.slice(0, 6).map((t) => (
            <span
              key={t}
              className="border border-[var(--border)] px-1.5 py-0.5 text-xs text-[var(--dim)]"
              style={{ fontFamily: MONO }}
            >
              {t}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

function RepoRow({ repo, rank }: { repo: Repo; rank: number }) {
  return (
    <article className="px-1 py-4">
      <div className="flex items-start gap-3">
        <span
          className="mt-0.5 w-6 shrink-0 text-sm text-[var(--dim)]"
          style={{ fontFamily: MONO }}
        >
          {String(rank).padStart(2, "0")}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={repo.url}
              target="_blank"
              rel="noreferrer"
              className="break-all font-medium text-[var(--accent)] underline-offset-4 hover:underline"
              style={{ fontFamily: MONO }}
            >
              {repo.fullName}
            </a>
            {repo.topPick ? (
              <span className="bg-[var(--accent)] px-1.5 py-0.5 text-xs font-semibold text-[var(--on-accent)]">
                最看好
              </span>
            ) : (
              <span className="text-xs text-[var(--dim)]">备选</span>
            )}
          </div>
          <div className="mt-1">
            <RepoMeta repo={repo} />
          </div>
          <p className="mt-1.5 text-sm leading-relaxed">
            {repo.blurb ?? repo.description ?? ""}
          </p>
        </div>
      </div>
    </article>
  );
}
