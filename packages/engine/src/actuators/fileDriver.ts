export interface ResumeBlob {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
}

export function attachFileToInput(
  input: HTMLInputElement,
  resume: ResumeBlob,
): { undo: () => void; shown: string } | undefined {
  if (typeof DataTransfer === "undefined" || typeof File === "undefined") return undefined;
  const copy = new Uint8Array(resume.bytes);
  const file = new File([copy], resume.fileName, { type: resume.mimeType });
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
  return {
    shown: resume.fileName,
    undo: () => {
      const empty = new DataTransfer();
      input.files = empty.files;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    },
  };
}
