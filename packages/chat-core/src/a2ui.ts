import { A2UIClient, type ActionMessage, type ActionMetadata, type Surface } from "@personai/agent-ui-a2ui-core";
import type { ChatMessage, ChatAguiStreamEvent } from "./types";
export type ChatA2uiSurfacePlacement = "process" | "result";
export interface ChatA2uiSurface {
  surfaceId: string; surfaceInstanceId: string; revision: number; mode: "Display" | "SubmitOnce" | "Reusable";
  placement: ChatA2uiSurfacePlacement;
  ownerAgentId: string; runId: string; updatedRunId?: string; messageId: string; createdAtMs: number; snapshot: Surface;
}
export interface ChatA2uiState { sessionId: string; revision: number; surfaces: ChatA2uiSurface[] }
export interface ChatA2uiActionInput { actionId: string; surfaceInstanceId: string; expectedRevision: number; message: ActionMessage; metadata: ActionMetadata }
export interface ChatA2uiActionContext { sessionId: string; messageId: string; surface: ChatA2uiSurface }
export type ChatA2uiActionHandler = (message: ActionMessage, metadata: ActionMetadata, context?: ChatA2uiActionContext) => void;
export interface ChatA2uiResultView {
  session: ChatA2uiSession;
  surface: ChatA2uiSurface | undefined;
  title: string | undefined;
  dispatchAction: ChatA2uiActionHandler;
  busy: boolean;
}
export interface ChatA2uiMessagesOptions {
  /** Omit surfaces marked placement: "result" so a host can render them outside the transcript. */
  excludeResult?: boolean;
}

function readModelValue(model: unknown, pointer: string): unknown {
  if (!pointer.startsWith("/")) return undefined;
  let current: unknown = model;
  for (const raw of pointer.slice(1).split("/")) {
    const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function resolveTextField(value: unknown, dataModel: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed || undefined;
  }
  if (value && typeof value === "object" && "path" in value && typeof (value as { path?: unknown }).path === "string") {
    const resolved = readModelValue(dataModel, (value as { path: string }).path);
    if (typeof resolved === "string") {
      const trimmed = resolved.trim();
      return trimmed || undefined;
    }
  }
  return undefined;
}

/** Best-effort title from the surface's first visible Text/Heading component. */
export function extractA2uiSurfaceTitle(surface: ChatA2uiSurface | undefined): string | undefined {
  if (!surface?.snapshot?.components) return undefined;
  const components = surface.snapshot.components as Record<string, Record<string, unknown>>;
  const dataModel = surface.snapshot.dataModel;
  const queue: string[] = ["root"];
  const visited = new Set<string>();
  while (queue.length > 0 && visited.size < 24) {
    const id = queue.shift()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = components[id];
    if (!node) continue;
    const type = typeof node.component === "string" ? node.component : "";
    if (type === "Text" || type === "Heading") {
      const text = resolveTextField(node.text, dataModel);
      if (text) return text.length > 60 ? `${text.slice(0, 60)}…` : text;
    }
    if (typeof node.child === "string") queue.push(node.child);
    if (Array.isArray(node.children)) {
      for (const child of node.children) if (typeof child === "string") queue.push(child);
    }
  }
  return undefined;
}
export class ChatA2uiSession {
  readonly client = new A2UIClient();
  private records = new Map<string, ChatA2uiSurface>();
  private stateRevision = -1;
  private actionAttempts = new Map<string, ChatA2uiActionInput>();
  prepareAction(message: ActionMessage, metadata: ActionMetadata, surface: ChatA2uiSurface): ChatA2uiActionInput {
    const key = JSON.stringify([surface.surfaceInstanceId, surface.revision, message.action.name, message.action.context, metadata]);
    const previous = this.actionAttempts.get(key); if(previous) return previous;
    const input = {actionId: crypto.randomUUID(), surfaceInstanceId: surface.surfaceInstanceId, expectedRevision:surface.revision, message, metadata}; this.actionAttempts.set(key,input); return input;
  }
  completeAction(id: string) {for(const [key,input] of this.actionAttempts) if(input.actionId === id) this.actionAttempts.delete(key);}

  constructor(readonly sessionId: string) {}
  hydrate(state: ChatA2uiState) {
    if (state.sessionId !== this.sessionId) throw new Error("A2UI session mismatch");
    if (state.revision <= this.stateRevision) return;
    const local = this.client.exportSnapshot();
    const previous = this.records;
    const snapshots = state.surfaces.map(s => {
      const old = previous.get(s.surfaceId); const draft = local.surfaces[s.surfaceId];
      return old?.surfaceInstanceId === s.surfaceInstanceId && draft ? {...s.snapshot, dataModel: reconcileDraft(old.snapshot.dataModel, draft.dataModel, s.snapshot.dataModel)} : s.snapshot;
    });
    this.client.importSnapshot({ version: "v0.9.1", surfaces: Object.fromEntries(snapshots.map(s => [s.surfaceId, s])) });
    this.records = new Map(state.surfaces.map(s => [s.surfaceId, structuredClone(s)]));
    this.stateRevision = state.revision;
  }
  /** Returns false on a gap so the owner can reload a canonical snapshot. */
  applyEvent(event: ChatAguiStreamEvent): boolean {
    if (event.type !== "CUSTOM" || event.name !== "agent.a2ui") return true;
    if (event.threadId && event.threadId !== this.sessionId) return true;
    const data = event.value as { revision: number; surface: ChatA2uiSurface; messages: unknown[]; deleted?: boolean };
    if (!data || !Number.isSafeInteger(data.revision) || !data.surface || !Array.isArray(data.messages)) return false;
    if (data.revision <= this.stateRevision) return true;
    if (this.stateRevision >= 0 && data.revision !== this.stateRevision + 1) return false;
    const existing = this.records.get(data.surface.surfaceId);
    if (existing && existing.surfaceInstanceId !== data.surface.surfaceInstanceId && !data.messages.some((m: any) => m.createSurface)) return false;
    for (const message of data.messages) this.client.apply(message);
    if (data.deleted) this.records.delete(data.surface.surfaceId);
    else this.records.set(data.surface.surfaceId, structuredClone(data.surface));
    this.stateRevision = data.revision;
    return true;
  }
  getSurface(id: string) { return this.records.get(id); }
  resultSurfaces(): ChatA2uiSurface[] {
    return [...this.records.values()]
      .filter(surface => surface.placement === "result")
      .sort((a, b) => (b.revision - a.revision) || (b.createdAtMs - a.createdAtMs));
  }
  latestResultSurface(): ChatA2uiSurface | undefined {
    return this.resultSurfaces()[0];
  }
  messages(options?: ChatA2uiMessagesOptions): ChatMessage[] {
    const grouped = new Map<string, ChatA2uiSurface[]>();
    for (const surface of this.records.values()) {
      if (options?.excludeResult && surface.placement === "result") continue;
      const items = grouped.get(surface.messageId) ?? [];
      items.push(surface);
      grouped.set(surface.messageId, items);
    }
    return [...grouped].map(([id, surfaces]) => ({ id, messageId: id, sessionId: this.sessionId, runId: surfaces[0].runId, role: "ASSISTANT", channel: "a2ui", actor: surfaces[0].ownerAgentId || "Assistant", content: "", createdAt: new Date(surfaces[0].createdAtMs).toISOString(), a2ui: { messages: [], surfaceIds: surfaces.map(s => s.surfaceId) } }));
  }
  metadata(ownerAgentId?: string): ActionMetadata {
    const surfaces = Object.fromEntries([...this.records.values()].filter(s => s.snapshot.sendDataModel && (!ownerAgentId || s.ownerAgentId === ownerAgentId)).map(s => [s.surfaceId, this.client.exportSnapshot().surfaces[s.surfaceId]?.dataModel]));
    return Object.keys(surfaces).length ? { a2uiClientDataModel: { surfaces } } : {};
  }
}

function reconcileDraft(base: any, draft: any, next: any): any {
  if (JSON.stringify(next) === JSON.stringify(base)) return draft;
  if (base && draft && next && [base,draft,next].every(v => typeof v === "object" && !Array.isArray(v))) {
    return Object.fromEntries(Object.keys(next).map(key => [key, reconcileDraft(base[key],draft[key],next[key])]));
  }
  return next;
}
