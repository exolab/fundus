// Mirrors docs/api.md — keep in sync with the backend contract.
export type Kind = "pdf" | "docx" | "xlsx" | "pptx" | "image" | "text" | "web" | "ebook" | "email";
export type PictureStatus = "none" | "pending" | "queued" | "processing" | "done" | "skipped" | "error";
export type Status = "queued" | "processing" | "ready" | "error";
export type ErrorCode = "encrypted" | "unreadable" | "empty" | "internal" | "link";
export type Provider = "anthropic" | "openai";
export type Language = "auto" | "de" | "en";

export interface Doc {
  id: number;
  filename: string;
  /** "" = top level; nested with "/", e.g. "Auto Unterlagen/Golf". */
  folder: string;
  kind: Kind;
  size: number;
  pages: number | null;
  status: Status;
  progress: number;
  error: ErrorCode | null;
  /** The address when error = "link", otherwise null. */
  error_detail: string | null;
  chunks: number;
  added_at: string;
  pictures: number;
  pictures_status: PictureStatus;
  pictures_done: number;
  pictures_error: AskErrorCode | null;
  pictures_cost_usd: number | null;
}

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cost_usd: number | null;
  estimated: boolean;
  model: string;
}

export interface Costs {
  currency: "USD";
  this_month_usd: number;
  total_usd: number;
  average_answer_usd: number | null;
  limit_usd: number | null;
  unknown_cost_calls: number;
  estimated: boolean;
  months: Array<{ month: string; answers_usd: number; pictures_usd: number; total_usd: number; calls: number }>;
}

export interface Hit {
  chunk_id: number;
  document_id: number;
  filename: string;
  kind: Kind;
  page: number | null;
  location: string;
  snippet: string;
  text: string;
  score: number;
  origin: "text" | "picture";
}

export type Source = Hit & { n: number };

/** One deletion: everything that was deleted together and can be restored together. */
export interface TrashItem {
  id: number;
  kind: "document" | "documents" | "folder" | "conversation" | "conversations";
  /** Empty for "documents" (an undone upload) and "conversations" (all of them at once). */
  name: string;
  /** Where it was; "" = top level. */
  folder: string;
  deleted_at: string;
  documents: number;
  conversations: number;
  size: number;
  file_kind: Kind | null;
}

export interface AppStatus {
  version: string;
  documents: number;
  chunks: number;
  /** Documents queued or being read (not pictures). */
  busy: boolean;
  /** Items in the trash. */
  trash: number;
  pictures?: PictureProgress;
}

/** Over all documents whose pictures are queued or being described. */
export interface PictureProgress {
  active: boolean;
  done: number;
  total: number;
  documents: number;
  current: string | null;
  cost_usd: number;
}

export type UploadError = "unsupported" | "encrypted" | "unreadable" | "too_large" | "empty_archive";

export interface UploadResult {
  filename: string;
  /** Set for files that came out of a zip: "Manuals.zip", nested "Manuals.zip › Old.zip". */
  archive?: string;
  document?: Doc;
  duplicate?: boolean;
  error?: UploadError;
}

export interface Settings {
  provider: Provider | null;
  model: string | null;
  language: Language;
  has_key: Record<Provider, boolean>;
  default_models: Record<Provider, string>;
  /** Small, cheap models used for picture descriptions when picture_model is null. */
  default_picture_models?: Record<Provider, string>;
  answer_depth: AnswerDepth;
  describe_pictures: DescribePictures;
  picture_model: string | null;
  monthly_limit_usd: number | null;
  /** px; null = default width. */
  sidebar_width?: number | null;
}

export type AnswerDepth = "normal" | "thorough";
export type DescribePictures = "off" | "ask" | "always";
export type SettingsPatch = Partial<
  Pick<
    Settings,
    | "provider"
    | "model"
    | "language"
    | "answer_depth"
    | "describe_pictures"
    | "picture_model"
    | "monthly_limit_usd"
    | "sidebar_width"
  >
>;

export interface PictureEstimate {
  pictures: number;
  cost_usd: number | null;
  model: string;
  provider: string | null;
}

export interface ConversationSummary {
  id: number;
  title: string;
  updated_at: string;
  messages: number;
  snippet: string;
}

export interface ConversationMessage {
  role: "user" | "assistant";
  content: string;
  sources: Source[] | null;
  usage: Usage | null;
  created_at: string;
}

export interface Conversation {
  id: number;
  title: string;
  created_at: string;
  updated_at: string;
  messages: ConversationMessage[];
}

export interface ChatTurn {
  id: number;
  question: string;
  answer: string;
  sources: Source[];
  /** stopped = the user halted the answer; what was written stays, nothing is saved. */
  status: "waiting" | "streaming" | "done" | "error" | "stopped";
  error?: AskErrorCode;
  usage?: Usage | null;
}

export interface Model {
  id: string;
  name: string;
}

export type AskErrorCode =
  | "no_provider"
  | "no_key"
  | "auth"
  | "model"
  | "rate_limit"
  | "network"
  | "refusal"
  | "budget"
  | "provider";
