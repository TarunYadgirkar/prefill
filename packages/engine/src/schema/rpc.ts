import type { ModelBinding, VaultDocument } from "./vault";

export interface UnmappedQuestion {
  key: string;
  label: string;
  heading?: string;
  options: string[];
}

export interface SubmittedFieldAnswer {
  question: string;
  answer: string;
  slotKey?: string;
}

export interface SubmittedApplicationPayload {
  id: string;
  submittedAt: string;
  host: string;
  path: string;
  title: string;
  emailUsed?: string;
  resumeFileName?: string;
  answers: SubmittedFieldAnswer[];
}

export type VaultMutation =
  | { kind: "pinSiteItem"; host: string; slotCategory: string; itemId: string }
  | { kind: "recordQuestionPick"; questionKey: string; value: string; slotKey?: string }
  | { kind: "upsertFact"; label: string; value: string; matchWords?: string[]; scope?: string; source?: "manual" | "application" }
  | { kind: "queueInboxItem"; itemKind: "email" | "phone" | "link" | "fact"; label: string; value: string; question?: string; sourceHost: string }
  | { kind: "setHostMuted"; host: string; muted: boolean }
  | { kind: "recordSubmission"; application: SubmittedApplicationPayload }
  | { kind: "addResume"; fileName: string; base64: string };

export type BridgeRequest =
  | { type: "getSnapshot"; host: string }
  // Chrome drops a native reply over 1 MB, so large resumes come in parts. Older apps ignore offset and send it all.
  | { type: "getResumeData"; resumeId: string; offset?: number; length?: number }
  | { type: "resolveQuestions"; host: string; questions: UnmappedQuestion[] }
  | { type: "recordMutation"; mutation: VaultMutation };

export type BridgeResponse =
  | { type: "snapshot"; vault: VaultDocument; intelligenceAvailable: boolean; applicationCount: number }
  | { type: "resumeData"; resumeId: string; fileName: string; mimeType: string; base64: string; total?: number }
  | { type: "resolvedQuestions"; bindings: Record<string, ModelBinding> }
  | { type: "mutationOk"; vault: VaultDocument }
  | { type: "error"; code: string; message: string };
