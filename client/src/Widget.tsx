import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { widgetId } from "./spaceTarget";
import { Glance, List, WidgetFrame, useWidgetSize } from "./widget-kit";

function WidgetBody() {
  const size = useWidgetSize();
  const digest = useQuery({
    queryKey: ["digest", null],
    queryFn: () => api.getDigest({ day: null }),
  });
  const repos = digest.data?.repos ?? [];
  const top = repos[0];

  if (digest.isPending) {
    return <Glance label="GitHub Agent 今日之星" value="…" caption="正在加载" />;
  }
  if (!top) {
    return <Glance label="GitHub Agent 今日之星" value="—" caption="今天还没抓取，打开空间点一次抓取" />;
  }
  if (size === "small" || size === "watch" || size === "watch_round") {
    // Small box fits label + stars + repo name only; the one-line blurb is
    // dropped here (it overflowed the 168px box) and kept at larger sizes.
    // The caption shows just the repo name (no owner prefix), hard-capped so
    // it never needs truncation inside the small box.
    const shortName = top.fullName.split("/").pop() ?? top.fullName;
    const caption = shortName.length > 16 ? `${shortName.slice(0, 15)}…` : shortName;
    return (
      <Glance
        label="GitHub Agent 今日之星"
        value={`★ ${top.stars.toLocaleString("en-US")}`}
        caption={caption}
      />
    );
  }
  return (
    <List
      title="GitHub Agent 今日精选"
      empty="今天还没有榜单"
      items={repos.slice(0, 3).map((r) => ({
        id: String(r.id),
        title: r.fullName,
        detail: `★ ${r.stars.toLocaleString("en-US")}`,
      }))}
    />
  );
}

export function Widget() {
  return (
    <WidgetFrame>
      <div data-widget={widgetId ?? "default"} style={{ display: "contents" }}>
        <WidgetBody />
      </div>
    </WidgetFrame>
  );
}
