import { REASON, type ActionResponse, type QuestionAnswers } from "@hive/contracts";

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

export const sendMessage = (sessionId: string, text: string) =>
  post(`/api/sessions/${encodeURIComponent(sessionId)}/message`, { text });

export const decideApproval = (sessionId: string, approvalId: string, decision: "allow" | "deny", answers?: QuestionAnswers) =>
  post(`/api/sessions/${encodeURIComponent(sessionId)}/approvals/${encodeURIComponent(approvalId)}`, answers ? { decision, answers } : { decision });

export const deleteSession = (sessionId: string, confirmName: string) =>
  post(`/api/sessions/${encodeURIComponent(sessionId)}/delete`, { confirmName });

export const setNotify = (sessionId: string, enabled: boolean) =>
  post(`/api/sessions/${encodeURIComponent(sessionId)}/notify`, { enabled });

export const markReviewed = (sessionId: string) =>
  post(`/api/sessions/${encodeURIComponent(sessionId)}/reviewed`, {});
