export interface ResumeBlob {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
}

export function attachFileToInput(
  input: HTMLInputElement,
  resume: ResumeBlob,
): { undo: () => void; took: () => boolean; shown: string; isHandedOver?: boolean } | undefined {
  if (typeof DataTransfer === "undefined" || typeof File === "undefined") return undefined;
  const copy = new Uint8Array(resume.bytes);
  const file = new File([copy], resume.fileName, { type: resume.mimeType });
  const dt = new DataTransfer();
  dt.items.add(file);
  if (input.localName !== "input") return dropFile(input, dt, resume.fileName);
  const before = input.files;
  const setFiles = (files: FileList | null): void => {
    input.files = files;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  setFiles(dt.files);
  const took = (): boolean => input.files?.[0] === file;
  return {
    shown: resume.fileName,
    took,
    // Many pages upload the file at once and empty the box, so that the same file can be picked again.
    isHandedOver: input.files?.length === 0,
    undo: () => {
      if (took()) setFiles(before);
    },
  };
}

export const DROPPED_MARK = "prefillDropped";

// Airtable-style dropzones have no file input until clicked, but take a dropped file.
function dropFile(zone: HTMLElement, dt: DataTransfer, fileName: string): { undo: () => void; took: () => boolean; shown: string } {
  for (const type of ["dragenter", "dragover", "drop"]) {
    const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt });
    if (!event.dataTransfer) Object.defineProperty(event, "dataTransfer", { value: dt });
    zone.dispatchEvent(event);
  }
  zone.dataset[DROPPED_MARK] = "1";
  // The site uploads the file on drop; removing it is left to the site's own remove button.
  return { shown: fileName, took: () => true, undo: () => undefined };
}
