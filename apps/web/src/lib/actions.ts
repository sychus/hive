import { REASON, type ActionResponse, type AttachmentUpload, type QuestionAnswers } from "@hive/contracts";

/**
 * Writes always go as JSON: the server requires it (plus our Origin) to block cross-site POSTs.
 * The browser sets Origin itself; nothing to add here.
 */
async function post(path: string, body: unknown): Promise<ActionResponse> {
  try {
    const res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => null)) as ActionResponse | null;
    if (res.ok && data?.ok) return { ok: true, deleted: data.deleted };
    return { ok: false, code: data?.code ?? REASON.UNREACHABLE };
  } catch {
    return { ok: false, code: REASON.UNREACHABLE };
  }
}

export const sendMessage = (sessionId: string, text: string, attachments: AttachmentUpload[] = []) =>
  post(`/api/sessions/${encodeURIComponent(sessionId)}/message`, attachments.length ? { text, attachments } : { text });

/** File → base64 without the `data:…;base64,` prefix. */
export function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export const decideApproval = (sessionId: string, approvalId: string, decision: "allow" | "deny", answers?: QuestionAnswers) =>
  post(`/api/sessions/${encodeURIComponent(sessionId)}/approvals/${encodeURIComponent(approvalId)}`, answers ? { decision, answers } : { decision });

export const deleteSession = (sessionId: string, confirmName: string) =>
  post(`/api/sessions/${encodeURIComponent(sessionId)}/delete`, { confirmName });

export const setNotify = (sessionId: string, enabled: boolean) =>
  post(`/api/sessions/${encodeURIComponent(sessionId)}/notify`, { enabled });

/** Pins a ticket to a session, or unpins it (null) to go back to the detected one. */
export const setTicket = (sessionId: string, ticket: string | null) =>
  post(`/api/sessions/${encodeURIComponent(sessionId)}/ticket`, { ticket });

export const markReviewed = (sessionId: string) =>
  post(`/api/sessions/${encodeURIComponent(sessionId)}/reviewed`, {});

/** Opens a new terminal tab (a tmux session in your home folder) and returns its id. */
export async function newTerminalTab(): Promise<string | null> {
  try {
    const res = await fetch("/api/terminal/tabs", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; id?: string } | null;
    return res.ok && data?.ok && data.id ? data.id : null;
  } catch {
    return null;
  }
}

/** Closes a terminal tab and ends everything running in it. */
export async function closeTerminalTab(id: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/terminal/tabs/${encodeURIComponent(id)}/close`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    return res.ok;
  } catch {
    return false;
  }
}

export const refreshLimits = () => post("/api/limits/refresh", {});
