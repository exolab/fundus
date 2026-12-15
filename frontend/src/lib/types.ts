// Mirrors docs/api.md — keep in sync with the backend contract.
export type Kind = "pdf" | "docx" | "xlsx" | "pptx" | "image" | "text";
export type Status = "queued" | "processing" | "ready" | "error";
export type ErrorCode = "encrypted" | "unreadable" | "empty" | "internal";
export type Provider = "anthropic" | "openai";
export type Language = "auto" | "de" | "en";

export interface Doc {
  id: number;
  filename: string;
  kind: Kind;
  size: number;
  pages: number | null;
  status: Status;
  progress: number;
  error: ErrorCode | null;
  chunks: number;
  added_at: string;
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
}

export type Source = Hit & { n: number };

export interface AppStatus {
  version: string;
  documents: number;
  chunks: number;
  busy: boolean;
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
}

export interface Model {
  id: string;
  name: string;
}

export interface Turn {
  role: "user" | "assistant";
  content: string;
}

export type AskErrorCode =
  | "no_provider"
  | "no_key"
  | "auth"
  | "model"
  | "rate_limit"
  | "network"
  | "refusal"
  | "provider";
