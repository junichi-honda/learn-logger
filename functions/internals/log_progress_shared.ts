import ProgressDatastore from "../../datastores/progress_datastore.ts";
import { ActionId, CallbackId } from "./constants.ts";
import { calcElapsedRate, getJstToday, renderBar, round1 } from "./datetime.ts";
import { buildSubjectBarBlock } from "./progress_chart.ts";
import {
  buildWeeklyChart,
  postWithChart,
  saveProgress,
} from "./progress_history.ts";

// ----- Types -----

export interface LogProgressMeta {
  channel: string;
  semester_id: string;
  semester_year: number;
  semester_season: string;
  semester_start: string;
  semester_end: string;
  logged_subjects: Array<{
    subject_id: string;
    subject_name: string;
    credits: number;
    progress_pct: number;
  }>;
  form_seq: number;
  finished?: boolean;
  all_subjects: Array<{
    subject_id: string;
    subject_name: string;
    credits: number;
  }>;
  current_prefill?: {
    subject_id: string;
    progress_pct: number;
    selected_value: string;
  };
}

// ----- View builders -----

function homeButtonBlock() {
  return {
    type: "actions",
    elements: [
      {
        type: "button",
        action_id: "back_to_home",
        text: {
          type: "plain_text",
          text: "\u2190 \u30DB\u30FC\u30E0\u306B\u623B\u308B",
        },
      },
    ],
  };
}

function subjectBlockId(metadata: LogProgressMeta): string {
  return `subject_block_${metadata.form_seq}`;
}

// views.update は同じ block_id + action_id の input の入力状態を引き継ぎ、
// 新しい initial_value を無視する。プリフィル時に確実に値を反映させるため、
// プリフィル対象の科目IDを block_id に含めて別ブロックとして描画させる。
function progressBlockId(metadata: LogProgressMeta): string {
  const suffix = metadata.current_prefill
    ? `_${metadata.current_prefill.subject_id}`
    : "";
  return `progress_block_${metadata.form_seq}${suffix}`;
}

function buildSubjectProgressBlocks(
  remaining: Array<
    { subject_id: string; subject_name: string; credits: number }
  >,
  metadata: LogProgressMeta,
  initialValues?: { selectedValue?: string; progressPct?: number },
): Record<string, unknown>[] {
  const options = remaining.map((s) => ({
    text: {
      type: "plain_text" as const,
      text: `${s.subject_name} (${s.credits}単位)`,
    },
    value: JSON.stringify({
      subject_id: s.subject_id,
      subject_name: s.subject_name,
      credits: s.credits,
    }),
  }));

  const selectElement: Record<string, unknown> = {
    type: "static_select",
    action_id: "subject_select",
    placeholder: {
      type: "plain_text",
      text: "科目を選択...",
    },
    options,
  };
  const initialOption = options.find(
    (o) => o.value === initialValues?.selectedValue,
  );
  if (initialOption) selectElement.initial_option = initialOption;

  const numberElement: Record<string, unknown> = {
    type: "number_input",
    action_id: "progress_input",
    is_decimal_allowed: false,
    min_value: "0",
    max_value: "100",
    placeholder: { type: "plain_text", text: "0〜100" },
  };
  if (initialValues?.progressPct !== undefined) {
    numberElement.initial_value = String(initialValues.progressPct);
  }

  return [
    {
      type: "input",
      block_id: subjectBlockId(metadata),
      dispatch_action: true,
      label: { type: "plain_text", text: "科目" },
      element: selectElement,
    },
    {
      type: "input",
      block_id: progressBlockId(metadata),
      label: { type: "plain_text", text: "進捗率 (%)" },
      element: numberElement,
    },
  ];
}

export function buildLogProgressView(
  metadata: LogProgressMeta,
  options?: {
    includeHomeButton?: boolean;
    initialValues?: { selectedValue?: string; progressPct?: number };
  },
) {
  const includeHome = options?.includeHomeButton ?? true;
  const { logged_subjects, all_subjects } = metadata;
  const blocks: Record<string, unknown>[] = [];

  if (includeHome) {
    blocks.push(homeButtonBlock());
  }

  const loggedIds = new Set(logged_subjects.map((s) => s.subject_id));
  const remaining = all_subjects.filter((s) => !loggedIds.has(s.subject_id));

  if (logged_subjects.length > 0) {
    const list = logged_subjects
      .map(
        (s, i) =>
          `${i + 1}. ${s.subject_name}\uFF08${s.credits}\u5358\u4F4D\uFF09 ${
            renderBar(s.progress_pct)
          } ${s.progress_pct}%`,
      )
      .join("\n");
    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text:
          `*${metadata.semester_year}\u5E74 ${metadata.semester_season}\u5B66\u671F*\n\n` +
          `*\u8A18\u9332\u6E08\u307F\uFF08${logged_subjects.length}\u79D1\u76EE\uFF09:*\n${list}`,
      },
    });
    blocks.push({ type: "divider" });
  }

  if (remaining.length === 0) {
    if (logged_subjects.length === 0) {
      blocks.push({
        type: "section",
        text: {
          type: "mrkdwn",
          text:
            "\u26A0\uFE0F \u8A18\u9332\u3067\u304D\u308B\u79D1\u76EE\u304C\u3042\u308A\u307E\u305B\u3093\u3002",
        },
      });
    } else {
      blocks.push({
        type: "section",
        text: {
          type: "mrkdwn",
          text:
            "\u2705 \u3059\u3079\u3066\u306E\u79D1\u76EE\u306E\u9032\u6357\u3092\u8A18\u9332\u3057\u307E\u3057\u305F\u3002",
        },
      });
    }

    return {
      type: "modal" as const,
      callback_id: CallbackId.LogProgress,
      notify_on_close: true,
      private_metadata: JSON.stringify(metadata),
      title: {
        type: "plain_text" as const,
        text: "\u9032\u6357\u3092\u8A18\u9332\u3059\u308B",
      },
      close: { type: "plain_text" as const, text: "\u9589\u3058\u308B" },
      blocks,
    };
  }

  blocks.push(
    ...buildSubjectProgressBlocks(remaining, metadata, options?.initialValues),
  );

  blocks.push({
    type: "actions",
    block_id: "finish_action_block",
    elements: [
      {
        type: "button",
        action_id: ActionId.LogProgressAndFinish,
        text: {
          type: "plain_text",
          text: "\u8A18\u9332\u3057\u3066\u7D42\u4E86",
        },
      },
    ],
  });

  return {
    type: "modal" as const,
    callback_id: CallbackId.LogProgress,
    notify_on_close: true,
    private_metadata: JSON.stringify(metadata),
    title: {
      type: "plain_text" as const,
      text: "\u9032\u6357\u3092\u8A18\u9332\u3059\u308B",
    },
    submit: {
      type: "plain_text" as const,
      text: "\u8A18\u9332\u3057\u3066\u6B21\u3078",
    },
    close: {
      type: "plain_text" as const,
      text: "\u30AD\u30E3\u30F3\u30BB\u30EB",
    },
    blocks,
  };
}

// ----- Submission handler -----

export async function handleLogProgressSubmission(
  // deno-lint-ignore no-explicit-any
  client: any,
  userId: string,
  view: { private_metadata: string; state: Record<string, unknown> },
  viewOptions?: { includeHomeButton?: boolean },
): Promise<
  | { response_action: "update"; view: Record<string, unknown> }
  | { response_action: "errors"; errors: Record<string, string> }
> {
  const metadata: LogProgressMeta = JSON.parse(view.private_metadata);
  const seq = metadata.form_seq;
  // deno-lint-ignore no-explicit-any
  const state = view.state as any;
  const subjectValue = JSON.parse(
    state.values[subjectBlockId(metadata)].subject_select.selected_option!
      .value,
  );
  const progressPct = Number(
    state.values[progressBlockId(metadata)].progress_input.value,
  );

  const putRes = await saveProgress(client, {
    subject_id: subjectValue.subject_id,
    semester_id: metadata.semester_id,
    user_id: userId,
    progress_pct: progressPct,
  });

  if (!putRes.ok) {
    return {
      response_action: "errors" as const,
      errors: {
        [subjectBlockId(metadata)]:
          `\u4FDD\u5B58\u306B\u5931\u6557\u3057\u307E\u3057\u305F: ${putRes.error}`,
      },
    };
  }

  metadata.logged_subjects.push({
    subject_id: subjectValue.subject_id,
    subject_name: subjectValue.subject_name,
    credits: subjectValue.credits,
    progress_pct: progressPct,
  });
  metadata.form_seq = seq + 1;
  metadata.current_prefill = undefined;

  return {
    response_action: "update" as const,
    view: buildLogProgressView(metadata, viewOptions),
  };
}

// ----- Record and finish handler -----

export async function handleLogProgressAndFinish(
  // deno-lint-ignore no-explicit-any
  client: any,
  userId: string,
  // deno-lint-ignore no-explicit-any
  body: any,
  viewOptions?: { includeHomeButton?: boolean },
): Promise<void> {
  const metadata: LogProgressMeta = JSON.parse(body.view.private_metadata);
  // deno-lint-ignore no-explicit-any
  const state = body.view.state as any;

  const subjectBlock = state.values[subjectBlockId(metadata)];
  const progressBlock = state.values[progressBlockId(metadata)];

  if (
    !subjectBlock?.subject_select?.selected_option?.value ||
    !progressBlock?.progress_input?.value
  ) {
    const includeHome = viewOptions?.includeHomeButton ?? true;
    const warningMeta = { ...metadata };
    const warningBlocks: Record<string, unknown>[] = [];
    if (includeHome) warningBlocks.push(homeButtonBlock());

    const loggedIds = new Set(
      warningMeta.logged_subjects.map((s) => s.subject_id),
    );
    const remaining = warningMeta.all_subjects.filter(
      (s) => !loggedIds.has(s.subject_id),
    );

    warningBlocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text:
          "\u26A0\uFE0F \u79D1\u76EE\u3068\u9032\u6357\u7387\u3092\u5165\u529B\u3057\u3066\u304B\u3089\u62BC\u3057\u3066\u304F\u3060\u3055\u3044\u3002",
      },
    });
    warningBlocks.push({ type: "divider" });
    const initialValues = warningMeta.current_prefill
      ? {
        selectedValue: warningMeta.current_prefill.selected_value,
        progressPct: warningMeta.current_prefill.progress_pct,
      }
      : undefined;
    warningBlocks.push(
      ...buildSubjectProgressBlocks(remaining, warningMeta, initialValues),
    );
    warningBlocks.push({
      type: "actions",
      block_id: "finish_action_block",
      elements: [
        {
          type: "button",
          action_id: ActionId.LogProgressAndFinish,
          text: {
            type: "plain_text",
            text: "\u8A18\u9332\u3057\u3066\u7D42\u4E86",
          },
        },
      ],
    });

    await client.views.update({
      view_id: body.view.id,
      view: {
        type: "modal" as const,
        callback_id: CallbackId.LogProgress,
        notify_on_close: true,
        private_metadata: JSON.stringify(warningMeta),
        title: {
          type: "plain_text" as const,
          text: "\u9032\u6357\u3092\u8A18\u9332\u3059\u308B",
        },
        submit: {
          type: "plain_text" as const,
          text: "\u8A18\u9332\u3057\u3066\u6B21\u3078",
        },
        close: {
          type: "plain_text" as const,
          text: "\u30AD\u30E3\u30F3\u30BB\u30EB",
        },
        blocks: warningBlocks,
      },
    });
    return;
  }

  const subjectValue = JSON.parse(
    subjectBlock.subject_select.selected_option.value,
  );
  const progressPct = Number(progressBlock.progress_input.value);

  const putRes = await saveProgress(client, {
    subject_id: subjectValue.subject_id,
    semester_id: metadata.semester_id,
    user_id: userId,
    progress_pct: progressPct,
  });

  if (!putRes.ok) return;

  metadata.logged_subjects.push({
    subject_id: subjectValue.subject_id,
    subject_name: subjectValue.subject_name,
    credits: subjectValue.credits,
    progress_pct: progressPct,
  });
  metadata.finished = true;

  await postLogProgressSummary(metadata, client, userId);

  const includeHome = viewOptions?.includeHomeButton ?? true;
  const doneBlocks: Record<string, unknown>[] = [];
  if (includeHome) doneBlocks.push(homeButtonBlock());
  doneBlocks.push({
    type: "section",
    text: {
      type: "mrkdwn",
      text:
        "\u2705 \u8A18\u9332\u3092\u5B8C\u4E86\u3057\u307E\u3057\u305F\u3002\u30C1\u30E3\u30F3\u30CD\u30EB\u306B\u30B5\u30DE\u30EA\u30FC\u3092\u6295\u7A3F\u3057\u307E\u3057\u305F\u3002",
    },
  });

  await client.views.update({
    view_id: body.view.id,
    view: {
      type: "modal" as const,
      callback_id: CallbackId.LogProgress,
      notify_on_close: true,
      private_metadata: JSON.stringify(metadata),
      title: {
        type: "plain_text" as const,
        text: "\u9032\u6357\u3092\u8A18\u9332\u3059\u308B",
      },
      close: { type: "plain_text" as const, text: "\u9589\u3058\u308B" },
      blocks: doneBlocks,
    },
  });
}

// ----- Subject selection change handler -----

export async function handleSubjectSelectChange(
  // deno-lint-ignore no-explicit-any
  client: any,
  // deno-lint-ignore no-explicit-any
  body: any,
  viewOptions?: { includeHomeButton?: boolean },
): Promise<void> {
  const metadata: LogProgressMeta = JSON.parse(body.view.private_metadata);
  const selectedRaw = body.actions[0].selected_option.value as string;
  const selected = JSON.parse(selectedRaw);

  if (metadata.current_prefill?.subject_id === selected.subject_id) {
    return;
  }

  // 主キー(subject_id)による1件取得。未記録の場合は ok: true, item: {} が返る
  const progressRes = await client.apps.datastore.get({
    datastore: ProgressDatastore.definition.name,
    id: selected.subject_id,
  });
  const progressPct = progressRes.ok &&
      typeof progressRes.item?.progress_pct === "number"
    ? (progressRes.item.progress_pct as number)
    : 0;

  metadata.current_prefill = {
    subject_id: selected.subject_id,
    progress_pct: progressPct,
    selected_value: selectedRaw,
  };

  const updateRes = await client.views.update({
    view_id: body.view.id,
    view: buildLogProgressView(metadata, {
      ...viewOptions,
      initialValues: { selectedValue: selectedRaw, progressPct },
    }),
  });
  if (!updateRes.ok) {
    console.error(
      `views.update failed in handleSubjectSelectChange: ${updateRes.error}`,
      JSON.stringify(updateRes.response_metadata ?? {}),
    );
  }
}

// ----- Summary message -----

export async function buildLogProgressSummary(
  metadata: LogProgressMeta,
  // deno-lint-ignore no-explicit-any
  client: any,
): Promise<string | null> {
  return (await summarizeLogProgress(metadata, client))?.text ?? null;
}

/** サマリーの文字と、棒グラフ用の全科目の進捗・経過時間 */
async function summarizeLogProgress(
  metadata: LogProgressMeta,
  // deno-lint-ignore no-explicit-any
  client: any,
): Promise<
  {
    text: string;
    elapsedRate: number;
    subjects: Array<{ subject_name: string; progress_pct: number }>;
  } | null
> {
  const { logged_subjects, all_subjects } = metadata;
  if (logged_subjects.length === 0) return null;

  const elapsedRate = calcElapsedRate(
    metadata.semester_start,
    metadata.semester_end,
  );
  const today = getJstToday().toLocaleDateString("ja-JP");

  const subjectLines = logged_subjects
    .map(
      (s) =>
        `  ${s.subject_name} (${s.credits}\u5358\u4F4D)  ${
          renderBar(s.progress_pct)
        }  ${s.progress_pct}%`,
    )
    .join("\n");

  // 全科目の進捗を DB から取得して全体の加重平均を計算
  const subjectIds = new Set(all_subjects.map((s) => s.subject_id));
  const progressRes = await client.apps.datastore.query({
    datastore: ProgressDatastore.definition.name,
  });
  const progressMap = new Map<string, number>();
  for (const p of progressRes.items ?? []) {
    if (subjectIds.has(p.subject_id as string)) {
      progressMap.set(p.subject_id as string, p.progress_pct as number);
    }
  }
  // 今回記録した分を上書き（DB 書き込み済みだが念のため）
  for (const s of logged_subjects) {
    progressMap.set(s.subject_id, s.progress_pct);
  }

  const totalCredits = all_subjects.reduce((sum, s) => sum + s.credits, 0);
  const weightedProgress = totalCredits > 0
    ? round1(
      all_subjects.reduce(
        (sum, s) => sum + s.credits * (progressMap.get(s.subject_id) ?? 0),
        0,
      ) / totalCredits,
    )
    : 0;

  const diff = round1(weightedProgress - elapsedRate);
  const diffStr = diff > 0
    ? `+${diff}% \u2705 \u9806\u8ABF\u3067\u3059\uFF01`
    : diff < 0
    ? `${diff}% \u26A0\uFE0F \u9045\u308C\u3066\u3044\u307E\u3059`
    : `\u00B10% \u2705 \u4E88\u5B9A\u901A\u308A\u3067\u3059`;

  const text =
    `\u2705 ${logged_subjects.length}\u79D1\u76EE\u306E\u9032\u6357\u3092\u8A18\u9332\u3057\u307E\u3057\u305F\uFF08${today}\uFF09\n` +
    `\uD83D\uDCC5 ${metadata.semester_year}\u5E74 ${metadata.semester_season}\u5B66\u671F\uFF08${metadata.semester_start} \u301C ${metadata.semester_end}\uFF09\n\n` +
    `${subjectLines}\n\n` +
    `\u5168\u4F53\u9032\u6357: ${weightedProgress}% ${
      renderBar(weightedProgress)
    }\n` +
    `\u7D4C\u904E\u6642\u9593: ${elapsedRate}% ${renderBar(elapsedRate)}\n` +
    `\u5DEE\u5206: ${diffStr}`;
  return {
    text,
    elapsedRate,
    subjects: all_subjects.map((s) => ({
      subject_name: s.subject_name,
      progress_pct: progressMap.get(s.subject_id) ?? 0,
    })),
  };
}

/** 記録のサマリー（文字）の下に、週ごとの折れ線と科目ごとの棒グラフを添えてチャンネルに投稿する */
export async function postLogProgressSummary(
  metadata: LogProgressMeta,
  // deno-lint-ignore no-explicit-any
  client: any,
  userId: string,
): Promise<void> {
  const summary = await summarizeLogProgress(metadata, client);
  if (!summary) return;
  const weekly = await buildWeeklyChart(client, {
    userId,
    semesterId: metadata.semester_id,
    semesterStart: metadata.semester_start,
    semesterEnd: metadata.semester_end,
    subjects: metadata.all_subjects,
  });
  const bars = buildSubjectBarBlock(summary.subjects, summary.elapsedRate);
  await postWithChart(client, metadata.channel, summary.text, [weekly, bars]);
}
