import { encodeSharePayload, type SharePayload } from "@/debug/share";

export async function copyShareLink(payload: SharePayload, onError: (message: string) => void) {
  try {
    const encoded = encodeSharePayload(payload);
    const url = `${window.location.origin}${window.location.pathname}#state=${encoded}`;
    if (!await copyText(url)) onError("Unable to copy share link");
  } catch {
    onError("Unable to build share link");
  }
}

export async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Try the legacy clipboard path when the browser blocks writeText.
    }
  }
  const textarea = document.createElement("textarea");
  const focused = document.activeElement;
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.left = "-1000px";
  document.body.appendChild(textarea);
  try {
    textarea.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    textarea.remove();
    if (focused instanceof HTMLElement) focused.focus();
  }
}
