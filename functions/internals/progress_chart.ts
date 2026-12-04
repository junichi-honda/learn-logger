import { round1 } from "./datetime.ts";

// 週ごとの経過時間と全体進捗の折れ線グラフ（凡例は Elapsed(%) / Progress(%)）（Block Kit の data_visualization block）。
// Slack API に依存しない純粋関数だけを置く。
//
// data_visualization block の制約:
// - 1系列 1〜20点まで / 系列名は20文字まで / タイトルは50文字まで
// - 値は数値のみ（null を入れると invalid_blocks）。各系列はすべてのカテゴリの点を持つ必要がある
// - 線の色・線種は指定できない（色は Slack が自動で決める）
// - 系列名（凡例）はスマホアプリで一部の漢字が表示されない（例: 「全体進捗」→「体 捗」）ため英字にする

export const MAX_CHART_POINTS = 20;

export interface ProgressRecord {
  subject_id: string;
  progress_pct: number;
  /** ISO 8601 */
  recorded_at: string;
  /** 履歴を取り始める前の値を写した行 */
  baseline?: boolean;
}

export interface WeeklySeries {
  /** 週の開始日（M/D） */
  categories: string[];
  elapsed: number[];
  progress: number[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** ISO 8601 の日時を JST の日付（YYYY-MM-DD）にする */
export function jstDateOf(iso: string): string {
  const t = new Date(iso).getTime() + 9 * 60 * 60 * 1000;
  return new Date(t).toISOString().slice(0, 10);
}

function toUtcMs(date: string): number {
  return Date.UTC(
    Number(date.slice(0, 4)),
    Number(date.slice(5, 7)) - 1,
    Number(date.slice(8, 10)),
  );
}

export function addDays(date: string, days: number): string {
  return new Date(toUtcMs(date) + days * DAY_MS).toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / DAY_MS);
}

/** asOf（YYYY-MM-DD）時点の経過率。calcElapsedRate と同じ式 */
export function elapsedRateAt(
  semStart: string,
  semEnd: string,
  asOf: string,
): number {
  const total = daysBetween(semStart, semEnd);
  if (total <= 0) return 100;
  const elapsed = Math.max(0, daysBetween(semStart, asOf));
  return round1(Math.min(100, (elapsed / total) * 100));
}

/** asOf 時点の全体進捗（単位数で重み付け）。記録のない科目は 0% として数える */
export function weightedProgressAt(
  subjects: Array<{ subject_id: string; credits: number }>,
  records: ProgressRecord[],
  asOf: string,
): number {
  const totalCredits = subjects.reduce((sum, s) => sum + s.credits, 0);
  if (totalCredits <= 0) return 0;
  const latest = new Map<string, ProgressRecord>();
  for (const r of records) {
    if (jstDateOf(r.recorded_at) > asOf) continue;
    const cur = latest.get(r.subject_id);
    if (!cur || r.recorded_at >= cur.recorded_at) latest.set(r.subject_id, r);
  }
  const sum = subjects.reduce(
    (acc, s) => acc + s.credits * (latest.get(s.subject_id)?.progress_pct ?? 0),
    0,
  );
  return round1(sum / totalCredits);
}

/** 履歴を取り始めた日（JST）。baseline の行は数えない。履歴がなければ null */
export function historyStartDate(records: ProgressRecord[]): string | null {
  const dates = records.filter((r) => !r.baseline).map((r) =>
    jstDateOf(r.recorded_at)
  );
  return dates.length ? dates.sort()[0] : null;
}

function monthDay(date: string): string {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
}

/**
 * 学期開始日から7日ごとの週について、その週の終わり（今週は今日）時点の値を並べる。
 * - 履歴を取り始めた週より前は描かない
 * - 記録のない週は、直前までの最新の記録がそのまま使われる（前の週の値で埋まる）
 * - 20週を超えるときは、今週を残して等間隔に間引く
 * 描ける週がなければ null
 */
export function buildWeeklySeries(params: {
  semesterStart: string;
  semesterEnd: string;
  today: string;
  subjects: Array<{ subject_id: string; credits: number }>;
  records: ProgressRecord[];
  historyStart: string | null;
}): WeeklySeries | null {
  const { semesterStart, semesterEnd, today, subjects, records } = params;
  if (!params.historyStart || !semesterStart || !semesterEnd) return null;
  const lastDay = today < semesterEnd ? today : semesterEnd;
  if (lastDay < semesterStart) return null;

  const weeks: Array<{ start: string; asOf: string }> = [];
  for (
    let ws = semesterStart;
    ws <= lastDay;
    ws = addDays(ws, 7)
  ) {
    const weekEnd = addDays(ws, 6);
    if (weekEnd < params.historyStart) continue;
    weeks.push({ start: ws, asOf: weekEnd < lastDay ? weekEnd : lastDay });
  }
  if (weeks.length === 0) return null;

  const step = Math.ceil(weeks.length / MAX_CHART_POINTS);
  const picked = weeks.filter((_, i) => (weeks.length - 1 - i) % step === 0);

  return {
    categories: picked.map((w) => monthDay(w.start)),
    elapsed: picked.map((w) =>
      elapsedRateAt(semesterStart, semesterEnd, w.asOf)
    ),
    progress: picked.map((w) => weightedProgressAt(subjects, records, w.asOf)),
  };
}

export function buildProgressChartBlock(series: WeeklySeries) {
  const toData = (values: number[]) =>
    values.map((value, i) => ({ label: series.categories[i], value }));
  return {
    type: "data_visualization",
    title: "週ごとの進捗（%）",
    chart: {
      type: "line",
      series: [
        {
          name: "Elapsed(%)",
          data: toData(series.elapsed),
        },
        {
          name: "Progress(%)",
          data: toData(series.progress),
        },
      ],
      axis_config: {
        categories: series.categories,
        y_label: "%",
      },
    },
  };
}

// ----- 科目ごとの進捗（棒グラフ） -----
//
// data_visualization block の棒グラフは縦棒だけで、基準線・棒ごとの色は指定できない。
// そのため学期の経過時間は「経過時間」という棒を1本加えて示し、色はすべて同じ。

export const ELAPSED_BAR_LABEL = "経過時間";
const MAX_LABEL = 20;

/** カテゴリ名（20文字まで・重複なし・「経過時間」と衝突しない）にする */
export function uniqueLabels(names: string[]): string[] {
  const used = new Set<string>([ELAPSED_BAR_LABEL]);
  return names.map((raw) => {
    const base = (raw.trim() || "?").slice(0, MAX_LABEL);
    let label = base;
    for (let n = 2; used.has(label); n++) {
      const suffix = `(${n})`;
      label = base.slice(0, MAX_LABEL - suffix.length) + suffix;
    }
    used.add(label);
    return label;
  });
}

/**
 * 1科目1本の今の進捗(%)と、経過時間(%)の棒を並べる。
 * 1系列20点までなので、科目は先頭から19件まで。科目がなければ null
 */
export function buildSubjectBarBlock(
  subjects: Array<{ subject_name: string; progress_pct: number }>,
  elapsedRate: number,
) {
  if (subjects.length === 0) return null;
  const shown = subjects.slice(0, MAX_CHART_POINTS - 1);
  const labels = [
    ELAPSED_BAR_LABEL,
    ...uniqueLabels(shown.map((s) => s.subject_name)),
  ];
  const values = [elapsedRate, ...shown.map((s) => s.progress_pct)];
  return {
    type: "data_visualization",
    title: "科目ごとの進捗（%）",
    chart: {
      type: "bar",
      series: [
        {
          name: "Progress(%)",
          data: labels.map((label, i) => ({ label, value: values[i] })),
        },
      ],
      axis_config: {
        categories: labels,
        y_label: "%",
      },
    },
  };
}
