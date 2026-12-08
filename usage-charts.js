/* Charts consume the complete filtered billing snapshot, never the current page. */
(function (root) {
  const colors = { local: "#75d4b0", remote: "#8aaef7", unknown: "#d9b77a" },
    sources = { local: "本地", remote: "远程", unknown: "未确认" };
  const number = (n) => Number(n || 0).toLocaleString("zh-CN"),
    currency = (n) => "¥" + Number(n || 0).toFixed(4);
  function node(tag, attrs = {}, text) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function trend(host, rows, cost, grain) {
    host.replaceChildren();
    if (!rows.length) {
      const empty = document.createElement("p");
      empty.className = "billing-chart-empty";
      empty.textContent = "当前筛选下暂无记录";
      host.append(empty);
      return;
    }
    // Bucket dates continuously so days/months without calls do not disappear.
    const lookup = new Map(rows.map((r) => [r.period, r])),
      series = [],
      cursor = new Date(
        rows[0].period + (grain === "month" ? "-01T00:00:00Z" : "T00:00:00Z"),
      ),
      end = rows.at(-1).period;
    for (let i = 0; i < 4000; i++) {
      const key = cursor.toISOString().slice(0, grain === "month" ? 7 : 10);
      if (key > end) break;
      series.push(
        lookup.get(key) || {
          period: key,
          calls: 0,
          localCalls: 0,
          remoteCalls: 0,
          unknownCalls: 0,
          tokens: 0,
          estimatedCostCNY: 0,
          unpricedCalls: 0,
        },
      );
      if (grain === "month") cursor.setUTCMonth(cursor.getUTCMonth() + 1);
      else cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    const width = Math.max(
        300,
        Math.min(800, Math.round(host.clientWidth || 560)),
      ),
      height = 230,
      left = 54,
      right = 16,
      top = 20,
      bottom = 38,
      plotWidth = width - left - right,
      plotHeight = height - top - bottom;
    const rawMax = Math.max(
        ...series.map((r) => (cost ? r.estimatedCostCNY : r.calls)),
        cost ? 0.0001 : 1,
      ),
      max = cost ? rawMax : Math.max(4, Math.ceil(rawMax / 4) * 4),
      ticks = new Set(
        Array.from({ length: Math.min(5, series.length) }, (_, i) =>
          Math.round(
            (i * (series.length - 1)) /
              Math.max(1, Math.min(5, series.length) - 1),
          ),
        ),
      ),
      svg = node("svg", {
        viewBox: `0 0 ${width} ${height}`,
        role: "group",
        "aria-label": cost
          ? "当前筛选全部记录的已知费用趋势，金额为估算；待计价调用单独标注"
          : "当前筛选全部记录的本地、远程及来源未确认调用趋势",
      });
    svg.append(
      node("title", {}, cost ? "已知费用趋势 · CNY" : "模型调用趋势 · 次"),
    );
    for (let i = 0; i <= 4; i++) {
      const value = (max * i) / 4,
        y = top + plotHeight - (plotHeight * i) / 4;
      svg.append(
        node("line", {
          x1: left,
          y1: y,
          x2: width - right,
          y2: y,
          stroke: "currentColor",
          opacity: 0.1,
        }),
      );
      svg.append(
        node(
          "text",
          {
            x: left - 8,
            y: y + 4,
            "text-anchor": "end",
            fill: "currentColor",
            opacity: 0.6,
            "font-size": 14,
          },
          cost
            ? value < 1
              ? value.toFixed(3)
              : value.toFixed(1)
            : Number.isInteger(value)
              ? number(value)
              : value.toFixed(1),
        ),
      );
    }
    const tooltip = document.createElement("p");
    tooltip.className = "billing-chart-tooltip";
    tooltip.textContent = "点击或聚焦柱形可查看明细";
    tooltip.setAttribute("aria-live", "polite");
    const step = plotWidth / series.length,
      barWidth = Math.max(1, Math.min(36, step * 0.7));
    series.forEach((row, i) => {
      const x = left + step * i + (step - barWidth) / 2,
        g = node("g", { tabindex: 0, role: "button" }),
        description = cost
          ? `${row.period} · 已知估算 ${currency(row.estimatedCostCNY)} · ${row.unpricedCalls} 次待计价`
          : `${row.period} · ${number(row.calls)} 次 · 本地 ${number(row.localCalls)} / 远程 ${number(row.remoteCalls)} / 未确认 ${number(row.unknownCalls)} · ${number(row.tokens)} Token`;
      g.setAttribute("aria-label", description);
      g.append(node("title", {}, description));
      g.append(
        node("rect", {
          x: x - 2,
          y: top,
          width: barWidth + 4,
          height: plotHeight,
          fill: "transparent",
        }),
      );
      if (cost) {
        const h = (row.estimatedCostCNY / max) * plotHeight;
        g.append(
          node("rect", {
            x,
            y: top + plotHeight - h,
            width: barWidth,
            height: h,
            rx: 2,
            fill: colors.remote,
          }),
        );
        if (row.unpricedCalls)
          g.append(
            node("circle", {
              cx: x + barWidth / 2,
              cy: Math.max(top + 5, top + plotHeight - h - 6),
              r: 3,
              fill: colors.unknown,
            }),
          );
      } else {
        let cumulative = 0;
        for (const source of ["local", "remote", "unknown"]) {
          const value = row[source + "Calls"] || 0,
            h = (value / max) * plotHeight;
          g.append(
            node("rect", {
              x,
              y: top + plotHeight - ((cumulative + value) / max) * plotHeight,
              width: barWidth,
              height: h,
              fill: colors[source],
            }),
          );
          cumulative += value;
        }
      }
      const show = () => (tooltip.textContent = description);
      g.addEventListener("pointerenter", show);
      g.addEventListener("focus", show);
      g.addEventListener("click", show);
      g.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          show();
        }
      });
      svg.append(g);
      if (ticks.has(i))
        svg.append(
          node(
            "text",
            {
              x: x + barWidth / 2,
              y: height - 12,
              "text-anchor": "middle",
              fill: "currentColor",
              opacity: 0.6,
              "font-size": 14,
            },
            grain === "month" ? row.period : row.period.slice(5),
          ),
        );
    });
    host.append(svg, tooltip);
    const details = document.createElement("details");
    details.className = "billing-data-details";
    const summary = document.createElement("summary");
    summary.textContent = "查看趋势数据表（" + series.length + " 个时段）";
    details.append(summary);
    const wrap = document.createElement("div");
    wrap.className = "table-wrap";
    const table = document.createElement("table"),
      thead = document.createElement("thead"),
      tr = document.createElement("tr");
    for (const label of [
      "时间（UTC）",
      "调用次数",
      "已报告 Token",
      "已知估算",
      "待计价次数",
    ])
      tr.append(
        Object.assign(document.createElement("th"), { textContent: label }),
      );
    thead.append(tr);
    table.append(thead);
    const body = document.createElement("tbody");
    for (const row of series) {
      const tr = document.createElement("tr");
      for (const value of [
        row.period,
        number(row.calls),
        number(row.tokens),
        currency(row.estimatedCostCNY),
        number(row.unpricedCalls),
      ])
        tr.append(
          Object.assign(document.createElement("td"), { textContent: value }),
        );
      body.append(tr);
    }
    table.append(body);
    wrap.append(table);
    details.append(wrap);
    host.append(details);
  }
  let latestData, resizeTimer;
  function render(data) {
    latestData = data;
    const rows = data.trend || [],
      grain = data.trendGrain || "day";
    document.getElementById("trendScope").textContent =
      "当前筛选全部记录 · 按" + (grain === "month" ? "月" : "日") + " · UTC";
    trend(document.getElementById("callsChart"), rows, false, grain);
    trend(document.getElementById("costChart"), rows, true, grain);
    document.getElementById("costChartNote").textContent = data.unpricedCalls
      ? "橙色标记表示有待计价调用：共 " +
        number(data.unpricedCalls) +
        " 次；费用柱仅展示已知估算，不代表完整账单。"
      : "当前筛选记录已计价；金额为估算，非供应商实扣费用。";
    const host = document.getElementById("modelChart");
    host.replaceChildren();
    const top = data.byModel.slice(0, 8),
      max = Math.max(1, ...top.map((r) => r.calls));
    for (const row of top) {
      const item = document.createElement("div");
      item.className = "billing-distribution";
      const label = document.createElement("span");
      label.className = "billing-distribution-label";
      label.textContent = row.model + " · " + sources[row.deployment];
      label.title = label.textContent;
      const track = document.createElement("div");
      track.className = "billing-distribution-track";
      const fill = document.createElement("div");
      fill.className = "billing-distribution-fill";
      fill.style.width = (row.calls / max) * 100 + "%";
      fill.style.background = colors[row.deployment] || colors.unknown;
      track.append(fill);
      const value = document.createElement("span");
      value.textContent =
        number(row.calls) +
        " 次 · " +
        (data.totalCalls ? (row.calls / data.totalCalls) * 100 : 0).toFixed(1) +
        "%";
      item.append(label, track, value);
      host.append(item);
    }
    if (!top.length) {
      host.textContent = "当前筛选下暂无模型调用";
      host.classList.add("hint");
    }
  }
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (latestData) render(latestData);
    }, 120);
  });
  root.UsageCharts = { render };
})(globalThis);
