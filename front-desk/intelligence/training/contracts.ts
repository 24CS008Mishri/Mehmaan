export const modelTasks = ['intent', 'recommendation', 'demand', 'anomaly'] as const;
export type ModelTask = typeof modelTasks[number];
export const modelNames: Record<ModelTask, string> = {
  intent: 'Multilingual intent', recommendation: 'Guest recommendation',
  demand: 'Inventory demand', anomaly: 'Operational anomaly',
};
export const scenarioNames = { normal: 'Normal operations', festival: 'Festival demand', shortage: 'Inventory shortages',
  congestion: 'Robot congestion', mixed: 'Mixed challenges' };
export const demoInputs: Record<ModelTask, object> = {
  intent: { text: 'Please bring two water bottles' },
  recommendation: { hour: 8, item: 'chai', persona: 'business', price: 25, stock: 15, preferred: true, recent_orders: 2 },
  demand: { item: 'water-bottle', weekday: 5, occupancy: .82, scenario: 'normal', recent_mean: 18, last_week: 20 },
  anomaly: { units: 16, wastage: 8, delay: 19, count_gap: 3, staff: 3, robot: true },
};
export type Group = { count: number; groups: number; splits: Record<string, number>;
  classes: Record<string, number>; languages: Record<string, number> };
export type Dataset = { dataset_id: string; version: number; synthetic_samples: number; checksum: string;
  parent_dataset_id?: string | null;
  splits: Partial<Record<ModelTask, Group>>; lineage: { source?: string; feedback_rows?: number;
    validation_failures?: number; safety_examples?: number;
    episodes?: { day: string; occupied: number; orders: number; scenario: string }[] }; created_at: string };
export type Report = { metric: string; baseline_name?: string; candidate: number; baseline: number; samples: number; source: string; split: string;
  passed: boolean; details: { confusion?: number[][]; classes?: string[]; series?: { actual: number; forecast: number; item: string; day: string }[];
    error_bins?: Record<string, number>; per_class?: Record<string, { precision: number; recall: number }>;
    [name: string]: unknown }; slices: Record<string, Record<string, number>> };
export type Candidate = { model_id: string; version: number; model_task: ModelTask; status: string; algorithm: string;
  training_run_id: string; created_at: string;
  artifact_ready?: boolean;
  dataset_id: string; previous_model_id: string | null; artifact_checksum: string;
  evaluation_metrics: Report; dependency_metadata: { bytes: number; scikit_learn: string; features: string[] };
  hyperparameters: { fit_seconds: number }; average_latency: number | null;
  history: { split: string; passed: boolean; results: Report; evaluated_at: string }[] };
export type Job = { job_id: string; kind: string; status: string; stage: string; units: number;
  attempts: number; cancel_requested: boolean; updated_at: string; result: { reason?: string;
    episode?: { day: string; occupied: number; orders: number; scenario: string } } };
export type Lab = { jobs: Job[]; datasets: Dataset[]; models: Candidate[];
  feedback?: { accepted: number; rejected: number; minimum_per_label: number; ready: boolean } };
export type JobAction = { kind: string; [key: string]: unknown };
