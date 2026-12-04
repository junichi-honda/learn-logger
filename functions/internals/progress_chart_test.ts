import { assertEquals } from "@std/assert";
import {
  addDays,
  buildProgressChartBlock,
  buildSubjectBarBlock,
  buildWeeklySeries,
  ELAPSED_BAR_LABEL,
  elapsedRateAt,
  historyStartDate,
  jstDateOf,
  MAX_CHART_POINTS,
  type ProgressRecord,
  uniqueLabels,
  weightedProgressAt,
} from "./progress_chart.ts";

const subjects = [
  { subject_id: "a", credits: 2 },
  { subject_id: "b", credits: 1 },
];

// ----- 日付 -----

Deno.test("jstDateOf: UTC の日時を JST の日付にする", () => {
  assertEquals(jstDateOf("2026-09-18T14:59:59.000Z"), "2026-09-18");
  assertEquals(jstDateOf("2026-09-18T15:00:00.000Z"), "2026-09-19");
});

Deno.test("addDays: 月をまたぐ", () => {
  assertEquals(addDays("2026-09-26", 7), "2026-10-03");
});

// ----- 経過率 -----

Deno.test("elapsedRateAt: 開始〜終了の日数比", () => {
  assertEquals(elapsedRateAt("2026-09-12", "2026-09-22", "2026-09-12"), 0);
  assertEquals(elapsedRateAt("2026-09-12", "2026-09-22", "2026-09-17"), 50);
  assertEquals(elapsedRateAt("2026-09-12", "2026-09-22", "2026-10-01"), 100);
  assertEquals(elapsedRateAt("2026-09-12", "2026-09-12", "2026-09-12"), 100);
});

// ----- 全体進捗 -----

Deno.test("weightedProgressAt: その日までの最新の記録を単位数で重み付け", () => {
  const records: ProgressRecord[] = [
    { subject_id: "a", progress_pct: 30, recorded_at: "2026-09-13T00:00:00Z" },
    { subject_id: "a", progress_pct: 60, recorded_at: "2026-09-20T00:00:00Z" },
    { subject_id: "b", progress_pct: 90, recorded_at: "2026-09-14T00:00:00Z" },
  ];
  // 9/18 時点: a=30, b=90 → (2*30 + 90) / 3 = 50
  assertEquals(weightedProgressAt(subjects, records, "2026-09-18"), 50);
  // 9/20 時点: a=60, b=90 → (120 + 90) / 3 = 70
  assertEquals(weightedProgressAt(subjects, records, "2026-09-20"), 70);
  // 記録前の科目は 0%
  assertEquals(weightedProgressAt(subjects, records, "2026-09-13"), 20);
});

Deno.test("weightedProgressAt: 削除済みの科目の記録は数えない", () => {
  const records: ProgressRecord[] = [
    { subject_id: "x", progress_pct: 100, recorded_at: "2026-09-13T00:00:00Z" },
  ];
  assertEquals(weightedProgressAt(subjects, records, "2026-09-20"), 0);
});

Deno.test("historyStartDate: baseline の行は開始日に数えない", () => {
  assertEquals(
    historyStartDate([
      {
        subject_id: "a",
        progress_pct: 10,
        recorded_at: "2026-09-01T00:00:00Z",
        baseline: true,
      },
      {
        subject_id: "a",
        progress_pct: 20,
        recorded_at: "2026-09-25T00:00:00Z",
      },
    ]),
    "2026-09-25",
  );
  assertEquals(historyStartDate([]), null);
});

// ----- 週ごとの系列 -----

Deno.test("buildWeeklySeries: 履歴を取り始めた週から今週まで、記録のない週は前の値", () => {
  const records: ProgressRecord[] = [
    // 履歴より前の値（baseline）。履歴の開始週を決めないが、値としては使う
    {
      subject_id: "b",
      progress_pct: 30,
      recorded_at: "2026-09-13T00:00:00Z",
      baseline: true,
    },
    { subject_id: "a", progress_pct: 15, recorded_at: "2026-09-20T03:00:00Z" },
    { subject_id: "a", progress_pct: 45, recorded_at: "2026-10-05T03:00:00Z" },
  ];
  const series = buildWeeklySeries({
    semesterStart: "2026-09-12",
    semesterEnd: "2027-01-30",
    today: "2026-10-12",
    subjects,
    records,
    historyStart: historyStartDate(records),
  });
  // 週: 9/12(〜9/18) は履歴前なので外す。9/19, 9/26, 10/3, 10/10(今週)
  assertEquals(series?.categories, ["9/19", "9/26", "10/3", "10/10"]);
  // 全体進捗: (2*a + b) / 3
  assertEquals(series?.progress, [20, 20, 40, 40]);
  // 経過時間: 各週の終わり（今週は今日）。全140日
  assertEquals(series?.elapsed, [
    elapsedRateAt("2026-09-12", "2027-01-30", "2026-09-25"),
    elapsedRateAt("2026-09-12", "2027-01-30", "2026-10-02"),
    elapsedRateAt("2026-09-12", "2027-01-30", "2026-10-09"),
    elapsedRateAt("2026-09-12", "2027-01-30", "2026-10-12"),
  ]);
  assertEquals(series?.elapsed[3], 21.4);
});

Deno.test("buildWeeklySeries: 履歴がなければ null", () => {
  assertEquals(
    buildWeeklySeries({
      semesterStart: "2026-09-12",
      semesterEnd: "2027-01-30",
      today: "2026-10-12",
      subjects,
      records: [],
      historyStart: null,
    }),
    null,
  );
});

Deno.test("buildWeeklySeries: 学期終了後は終了日の週まで", () => {
  const records: ProgressRecord[] = [
    { subject_id: "a", progress_pct: 50, recorded_at: "2026-09-12T03:00:00Z" },
  ];
  const series = buildWeeklySeries({
    semesterStart: "2026-09-12",
    semesterEnd: "2026-09-30",
    today: "2026-12-01",
    subjects,
    records,
    historyStart: historyStartDate(records),
  });
  assertEquals(series?.categories, ["9/12", "9/19", "9/26"]);
  assertEquals(series?.elapsed.at(-1), 100);
});

Deno.test("buildWeeklySeries: 20週を超えたら今週を残して20点以内に間引く", () => {
  const records: ProgressRecord[] = [
    { subject_id: "a", progress_pct: 10, recorded_at: "2026-04-01T03:00:00Z" },
  ];
  const series = buildWeeklySeries({
    semesterStart: "2026-04-01",
    semesterEnd: "2027-03-31",
    today: "2026-12-05",
    subjects,
    records,
    historyStart: historyStartDate(records),
  })!;
  // 4/1〜12/5 は 36週 → 2週ごとに 18点
  assertEquals(series.categories.length <= MAX_CHART_POINTS, true);
  assertEquals(series.categories.length, 18);
  assertEquals(series.categories.at(-1), "12/2");
  assertEquals(series.elapsed.length, series.categories.length);
  assertEquals(series.progress.length, series.categories.length);
});

// ----- block -----

Deno.test("buildProgressChartBlock: 2本の線、すべての点に値がある", () => {
  const block = buildProgressChartBlock({
    categories: ["9/12", "9/19"],
    elapsed: [0, 5],
    progress: [10, 12.5],
  });
  assertEquals(block.type, "data_visualization");
  assertEquals(block.chart.type, "line");
  assertEquals(block.chart.series.map((s) => s.name), [
    "Elapsed(%)",
    "Progress(%)",
  ]);
  assertEquals(block.chart.series[1].data, [
    { label: "9/12", value: 10 },
    { label: "9/19", value: 12.5 },
  ]);
  assertEquals(block.chart.axis_config.categories, ["9/12", "9/19"]);
});

// ----- 科目ごとの棒グラフ -----

Deno.test("buildSubjectBarBlock: 経過時間の棒と1科目1本の棒", () => {
  const block = buildSubjectBarBlock([
    { subject_name: "統計学", progress_pct: 40 },
    { subject_name: "英語", progress_pct: 75.5 },
  ], 64.2)!;
  assertEquals(block.type, "data_visualization");
  assertEquals(block.chart.type, "bar");
  assertEquals(block.chart.series.length, 1);
  assertEquals(block.chart.axis_config.categories, [
    "経過時間",
    "統計学",
    "英語",
  ]);
  assertEquals(block.chart.series[0].data, [
    { label: "経過時間", value: 64.2 },
    { label: "統計学", value: 40 },
    { label: "英語", value: 75.5 },
  ]);
});

Deno.test("buildSubjectBarBlock: 科目がなければ null", () => {
  assertEquals(buildSubjectBarBlock([], 50), null);
});

Deno.test("buildSubjectBarBlock: 経過時間を含めて20本まで", () => {
  const subjects = Array.from({ length: 25 }, (_, i) => ({
    subject_name: `科目${i + 1}`,
    progress_pct: i,
  }));
  const block = buildSubjectBarBlock(subjects, 10)!;
  assertEquals(block.chart.axis_config.categories.length, MAX_CHART_POINTS);
  assertEquals(block.chart.series[0].data.length, MAX_CHART_POINTS);
  assertEquals(block.chart.axis_config.categories.at(-1), "科目19");
});

Deno.test("uniqueLabels: 20文字に切り、重複と「経過時間」には番号を付ける", () => {
  const long = "あ".repeat(25);
  assertEquals(uniqueLabels([long, long, ELAPSED_BAR_LABEL, "英語"]), [
    "あ".repeat(20),
    "あ".repeat(17) + "(2)",
    "経過時間(2)",
    "英語",
  ]);
});
