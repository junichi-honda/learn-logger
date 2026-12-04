import ProgressDatastore from "../../datastores/progress_datastore.ts";
import ProgressHistoryDatastore from "../../datastores/progress_history_datastore.ts";
import {
  buildProgressChartBlock,
  buildWeeklySeries,
  historyStartDate,
  jstDateOf,
  type ProgressRecord,
} from "./progress_chart.ts";

// deno-lint-ignore no-explicit-any
type Client = any;

/** apps.datastore.query をページ送りしながら全件取得する */
async function queryAll(
  client: Client,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>[]> {
  const items: Record<string, unknown>[] = [];
  let cursor: string | undefined;
  do {
    const res = await client.apps.datastore.query({
      ...args,
      ...(cursor ? { cursor } : {}),
    });
    if (!res.ok) {
      throw new Error(`datastore.query failed: ${res.error}`);
    }
    items.push(...(res.items ?? []));
    cursor = res.response_metadata?.next_cursor || undefined;
  } while (cursor);
  return items;
}

/**
 * 進捗を保存する。Progress（最新値）を上書きし、ProgressHistory に1行追加する。
 * その科目の履歴がまだなく、Progress に以前の値があれば、それも baseline として写しておく
 * （以前の値は上書きで消えるため）。
 * 戻り値は Progress への put の結果。履歴の保存に失敗しても記録自体は成功扱いにする。
 */
export async function saveProgress(
  client: Client,
  item: {
    subject_id: string;
    semester_id: string;
    user_id: string;
    progress_pct: number;
  },
): Promise<{ ok: boolean; error?: string }> {
  const now = new Date().toISOString();

  let previous: Record<string, unknown> | undefined;
  try {
    const prevRes = await client.apps.datastore.get({
      datastore: ProgressDatastore.definition.name,
      id: item.subject_id,
    });
    if (prevRes.ok && typeof prevRes.item?.progress_pct === "number") {
      previous = prevRes.item;
    }
  } catch (e) {
    console.error("Progress の読み取りに失敗", e);
  }

  const putRes = await client.apps.datastore.put({
    datastore: ProgressDatastore.definition.name,
    item: {
      subject_id: item.subject_id,
      user_id: item.user_id,
      progress_pct: item.progress_pct,
      updated_at: now,
    },
  });
  if (!putRes.ok) return putRes;

  try {
    if (previous) {
      const existing = await client.apps.datastore.query({
        datastore: ProgressHistoryDatastore.definition.name,
        expression: "subject_id = :sid",
        expression_values: { ":sid": item.subject_id },
      });
      if (existing.ok && (existing.items ?? []).length === 0) {
        await putHistory(client, {
          ...item,
          progress_pct: previous.progress_pct as number,
          recorded_at: (previous.updated_at as string) || now,
          baseline: true,
        });
      }
    }
    await putHistory(client, { ...item, recorded_at: now, baseline: false });
  } catch (e) {
    console.error("ProgressHistory の保存に失敗", e);
  }
  return putRes;
}

async function putHistory(
  client: Client,
  item: {
    subject_id: string;
    semester_id: string;
    user_id: string;
    progress_pct: number;
    recorded_at: string;
    baseline: boolean;
  },
) {
  const res = await client.apps.datastore.put({
    datastore: ProgressHistoryDatastore.definition.name,
    item: { history_id: crypto.randomUUID(), ...item },
  });
  if (!res.ok) throw new Error(`datastore.put failed: ${res.error}`);
}

/** 科目の履歴をすべて削除する（科目削除時） */
export async function deleteProgressHistory(
  client: Client,
  subjectId: string,
): Promise<void> {
  const items = await queryAll(client, {
    datastore: ProgressHistoryDatastore.definition.name,
    expression: "subject_id = :sid",
    expression_values: { ":sid": subjectId },
  });
  const ids = items.map((i) => i.history_id as string);
  for (let i = 0; i < ids.length; i += 25) {
    const res = await client.apps.datastore.bulkDelete({
      datastore: ProgressHistoryDatastore.definition.name,
      ids: ids.slice(i, i + 25),
    });
    if (!res.ok) {
      throw new Error(`datastore.bulkDelete failed: ${res.error}`);
    }
  }
}

/**
 * 進行中の学期の週ごとのグラフ（data_visualization block）。
 * 履歴がない・描ける週がない・読み取りに失敗したときは null（文字の表示だけにする）。
 */
export async function buildWeeklyChart(
  client: Client,
  params: {
    userId: string;
    semesterId: string;
    semesterStart: string;
    semesterEnd: string;
    subjects: Array<{ subject_id: string; credits: number }>;
  },
): Promise<Record<string, unknown> | null> {
  try {
    const history = await queryAll(client, {
      datastore: ProgressHistoryDatastore.definition.name,
      expression: "semester_id = :sid",
      expression_values: { ":sid": params.semesterId },
    });
    const records: ProgressRecord[] = history.map((h) => ({
      subject_id: h.subject_id as string,
      progress_pct: h.progress_pct as number,
      recorded_at: h.recorded_at as string,
      baseline: h.baseline === true,
    }));

    // 履歴を取り始めてからまだ記録し直していない科目は、Progress の値を
    // その更新日時の記録として使う
    const subjectIds = new Set(params.subjects.map((s) => s.subject_id));
    const latest = await queryAll(client, {
      datastore: ProgressDatastore.definition.name,
      expression: "user_id = :uid",
      expression_values: { ":uid": params.userId },
    });
    for (const p of latest) {
      if (
        subjectIds.has(p.subject_id as string) &&
        typeof p.progress_pct === "number" && p.updated_at
      ) {
        records.push({
          subject_id: p.subject_id as string,
          progress_pct: p.progress_pct as number,
          recorded_at: p.updated_at as string,
          baseline: true,
        });
      }
    }

    const series = buildWeeklySeries({
      semesterStart: params.semesterStart,
      semesterEnd: params.semesterEnd,
      today: jstDateOf(new Date().toISOString()),
      subjects: params.subjects,
      records,
      historyStart: historyStartDate(records),
    });
    return series ? buildProgressChartBlock(series) : null;
  } catch (e) {
    console.error("週ごとのグラフを作れませんでした", e);
    return null;
  }
}

/** section の mrkdwn は3000文字まで。行の途中で切らないように分ける */
export function textSections(text: string, max = 3000) {
  const chunks: string[] = [];
  let cur = "";
  for (const line of text.split("\n")) {
    const next = cur ? `${cur}\n${line}` : line;
    if (next.length > max && cur) {
      chunks.push(cur);
      cur = line.slice(0, max);
    } else {
      cur = next.slice(0, max);
    }
  }
  if (cur) chunks.push(cur);
  return chunks.map((t) => ({
    type: "section",
    text: { type: "mrkdwn", text: t },
  }));
}

/**
 * 文字の表示の下にグラフ（最大2つ）を添えて投稿する。グラフがなければ文字だけ。
 * グラフ付きの投稿が拒否されたときは、文字だけで送り直す。
 */
export async function postWithChart(
  client: Client,
  channel: string,
  text: string,
  charts: Array<Record<string, unknown> | null>,
): Promise<void> {
  // data_visualization block は1メッセージ2つまで
  const blocks = charts.filter((c): c is Record<string, unknown> => !!c)
    .slice(0, 2);
  if (blocks.length) {
    const res = await client.chat.postMessage({
      channel,
      text,
      blocks: [...textSections(text), ...blocks],
    });
    if (res.ok) return;
    console.error(
      `chat.postMessage with chart failed: ${res.error}`,
      JSON.stringify(res.response_metadata ?? {}),
    );
  }
  await client.chat.postMessage({ channel, text });
}
