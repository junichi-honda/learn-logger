import { DefineDatastore, Schema } from "deno-slack-sdk/mod.ts";

// 進捗の記録履歴。記録するたびに1行追加する（Progress は科目ごとの最新値だけを持つ）。
// baseline = true の行は、履歴を取り始める前に Progress に入っていた値を、
// その科目を初めて記録し直したときに写したもの。グラフの開始週の判定には使わない。
const ProgressHistoryDatastore = DefineDatastore({
  name: "ProgressHistory",
  primary_key: "history_id",
  attributes: {
    history_id: {
      type: Schema.types.string,
    },
    subject_id: {
      type: Schema.types.string,
    },
    semester_id: {
      type: Schema.types.string,
    },
    user_id: {
      type: Schema.types.string,
    },
    progress_pct: {
      type: Schema.types.number,
    },
    recorded_at: {
      type: Schema.types.string,
    },
    baseline: {
      type: Schema.types.boolean,
    },
  },
});

export default ProgressHistoryDatastore;
